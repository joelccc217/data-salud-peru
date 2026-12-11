import type {FastifyInstance,FastifyBaseLogger} from 'fastify';
import type pg from 'pg';
import {createHmac,randomBytes} from 'node:crypto';
import {dataAuth} from './data-center.js';

/**
 * Avisos a Hermes Agent: la app envía un POST firmado (Generic V2 de Hermes: X-Webhook-Timestamp en segundos Unix y
 * X-Webhook-Signature-V2 = HMAC-SHA256 hex de "<timestamp>.<cuerpo>") cuando hay cargas de datos, cambios de estado de
 * cortes o fallas de sincronización BCRP. Un sondeo cada 30 s lee la auditoría y registra cada entrega, así no se
 * pierden avisos por reinicios ni transacciones largas; los fallos se reintentan hasta 5 veces.
 */
type Payload={event_type:string;resumen:string;fuente:string;accion:string;resultado:string;actor:string|null;fecha:string;enlace:string;detalles:unknown};
const ACTIONS=['importar','importar_produccion','importar_mes','importar_catalogo_maestro','desactivar','restaurar','macro_sync'];
const RESULTS=['exitoso','error','ok','partial'];
const MAX_ATTEMPTS=5;
const origin=()=>(process.env.PUBLIC_ORIGIN??'').replace(/\/$/,'');
const trim=(v:unknown)=>{const s=JSON.stringify(v??{});return s.length<=2000?v:s.slice(0,2000)+'…';};

const label:Record<string,string>={importar:'Carga de acreditaciones',importar_produccion:'Carga de producción SUSALUD',importar_mes:'Carga mensual de subcobertura',
 importar_catalogo_maestro:'Carga de catálogo maestro',desactivar:'Corte desactivado',restaurar:'Corte restaurado',macro_sync:'Sincronización BCRP'};
const typeOf=(action:string)=>action==='macro_sync'?'bcrp.sincronizacion':action==='desactivar'||action==='restaurar'?'datos.estado':'datos.importacion';
const linkOf=(action:string)=>origin()+(action==='macro_sync'?'/centro-datos?pestana=bcrp':action==='importar_produccion'?'/centro-datos?pestana=produccion':'/centro-datos?pestana=importaciones');

function fromEvent(e:{action:string;result:string;source:string;actor:string|null;created_at:Date;details:any}):Payload{
 const d=e.details??{},bits:string[]=[];
 if(d.kind)bits.push(`tabla ${d.kind}`);if(d.period)bits.push(`periodo ${String(d.period).slice(0,7)}`);if(d.month)bits.push(`mes ${d.month}`);
 if(d.filename)bits.push(`archivo ${d.filename}`);if(d.reason)bits.push(`motivo: ${d.reason}`);if(d.message)bits.push(d.message);
 if(Array.isArray(d.results)){const bad=d.results.filter((r:any)=>!r.ok);bits.push(bad.length?`${bad.length} de ${d.results.length} series con error: ${bad.map((r:any)=>r.code).join(', ')}`:`${d.results.length} series actualizadas`);}
 return {event_type:typeOf(e.action),resumen:`${label[e.action]??e.action} (${e.result})${bits.length?': '+bits.join(', '):''}.`,
  fuente:e.source,accion:e.action,resultado:e.result,actor:e.actor,fecha:e.created_at.toISOString(),enlace:linkOf(e.action),detalles:trim(d)};
}

export async function sendHermes(url:string,secret:string,payload:Payload){
 const body=JSON.stringify(payload),ts=String(Math.floor(Date.now()/1000));
 const signature=createHmac('sha256',secret).update(`${ts}.${body}`).digest('hex');
 const r=await fetch(url,{method:'POST',body,signal:AbortSignal.timeout(15_000),
  headers:{'content-type':'application/json','x-webhook-timestamp':ts,'x-webhook-signature-v2':signature,'user-agent':'data-salud-peru'}});
 return {ok:r.ok,status:r.status,text:(await r.text().catch(()=>'')).slice(0,300)};
}

async function deliver(db:pg.Pool,cfg:{url:string;secret:string},key:string,payload:Payload,log:FastifyBaseLogger){
 let status:number|null=null,error:string|null=null;
 try{const r=await sendHermes(cfg.url,cfg.secret,payload);status=r.status;if(!r.ok)error=`HTTP ${r.status} ${r.text}`.trim();}
 catch(e:any){error=String(e?.message??e).slice(0,300);}
 await db.query(`INSERT INTO hermes_deliveries(event_key,event_type,status,http_status,last_error) VALUES($1,$2,$3,$4,$5)
  ON CONFLICT(event_key) DO UPDATE SET status=excluded.status,attempts=hermes_deliveries.attempts+1,http_status=excluded.http_status,last_error=excluded.last_error,updated_at=now()`,
  [key,payload.event_type,error?'error':'ok',status,error]);
 if(error)log.warn({key,error},'hermes webhook failed');
}

let running=false;
export async function pumpHermes(db:pg.Pool,log:FastifyBaseLogger){
 if(running)return;running=true;
 try{
  const cfg=(await db.query('SELECT url,secret,enabled_at FROM hermes_webhook WHERE enabled')).rows[0];if(!cfg)return;
  const pending=`NOT EXISTS(SELECT 1 FROM hermes_deliveries h WHERE h.event_key=k AND (h.status='ok' OR h.attempts>=${MAX_ATTEMPTS}))`;
  const events=(await db.query(`SELECT * FROM (SELECT 'evento:'||id AS k,action,result,source,actor,created_at,details FROM data_events
    WHERE created_at>=$1 AND created_at>now()-interval '2 days' AND action=ANY($2) AND result=ANY($3)) x WHERE ${pending} ORDER BY created_at LIMIT 50`,[cfg.enabled_at,ACTIONS,RESULTS])).rows;
  for(const e of events)await deliver(db,cfg,e.k,fromEvent(e),log);
  // Fallas de la sincronización automática BCRP (no pasan por la auditoría porque no las inicia un usuario).
  const failed=(await db.query(`SELECT * FROM (SELECT 'bcrp:'||code||':'||extract(epoch FROM last_fetch_at)::bigint AS k,code,label,last_error,last_fetch_at FROM macro_series
    WHERE active AND last_error IS NOT NULL AND last_fetch_at>=$1 AND last_fetch_at>now()-interval '2 days') x WHERE ${pending}`,[cfg.enabled_at])).rows;
  for(const s of failed)await deliver(db,cfg,s.k,{event_type:'bcrp.error',resumen:`La serie BCRP ${s.code} (${s.label}) no se pudo actualizar: ${s.last_error}`,fuente:'BCRP',accion:'macro_sync',
   resultado:'error',actor:null,fecha:new Date(s.last_fetch_at).toISOString(),enlace:origin()+'/centro-datos?pestana=bcrp',detalles:{code:s.code,error:s.last_error}},log);
 }catch(e){log.error({err:e},'hermes webhook pump error');}
 finally{running=false;}
}
export function scheduleHermes(db:pg.Pool,log:FastifyBaseLogger){setInterval(()=>void pumpHermes(db,log),30_000).unref();}

export function hermesWebhookRoutes(app:FastifyInstance,db:pg.Pool){
 const view=async()=>{
  const [c,d]=await Promise.all([
   db.query('SELECT url,enabled,enabled_at,updated_at FROM hermes_webhook'),
   db.query('SELECT event_key,event_type,status,attempts,http_status,last_error,updated_at FROM hermes_deliveries ORDER BY updated_at DESC LIMIT 20')]);
  return {config:c.rows[0]??null,deliveries:d.rows};
 };
 app.get('/api/admin/hermes-webhook',async(req,reply)=>{if(!await dataAuth(db,req,reply,true))return;return view();});
 // Guarda URL y estado. Si no se envía secreto y ya existía, se conserva; si no existía, se genera uno y se muestra una vez.
 app.post<{Body:{url:string;secret?:string;enabled:boolean}}>('/api/admin/hermes-webhook',{config:{rateLimit:{max:10,timeWindow:'1 minute'}},
  schema:{body:{type:'object',required:['url','enabled'],additionalProperties:false,properties:{url:{type:'string',minLength:8,maxLength:500},secret:{type:'string',maxLength:200},enabled:{type:'boolean'}}}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  let url:URL;try{url=new URL(req.body.url.trim());}catch{return reply.code(400).send({message:'URL no válida'});}
  if(!/^https?:$/.test(url.protocol)||!/\/webhooks\/[\w.-]+\/?$/.test(url.pathname))return reply.code(400).send({message:'Usa la URL de una ruta de Hermes: https://<servidor>:8644/webhooks/<nombre>'});
  const given=req.body.secret?.trim()??'';if(given&&given.length<16)return reply.code(400).send({message:'El secreto debe tener al menos 16 caracteres'});
  const prev=(await db.query('SELECT secret,enabled FROM hermes_webhook')).rows[0];
  const secret=given||prev?.secret||randomBytes(24).toString('hex');
  await db.query(`INSERT INTO hermes_webhook(url,secret,enabled,updated_by) VALUES($1,$2,$3,$4)
   ON CONFLICT(id) DO UPDATE SET url=excluded.url,secret=excluded.secret,enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=now(),
    enabled_at=CASE WHEN excluded.enabled AND NOT hermes_webhook.enabled THEN now() ELSE hermes_webhook.enabled_at END`,[url.toString(),secret,req.body.enabled,u.id]);
  await db.query("INSERT INTO audit_logs(user_id,action,details) VALUES($1,'hermes_webhook_update',$2)",[u.id,JSON.stringify({url:url.toString(),enabled:req.body.enabled,newSecret:secret!==prev?.secret})]);
  return {...await view(),secret:secret!==prev?.secret&&!given?secret:undefined};
 });
 app.post('/api/admin/hermes-webhook/test',{config:{rateLimit:{max:6,timeWindow:'1 minute'}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const cfg=(await db.query('SELECT url,secret FROM hermes_webhook')).rows[0];if(!cfg)return reply.code(400).send({message:'Primero guarda la URL del webhook'});
  try{const r=await sendHermes(cfg.url,cfg.secret,{event_type:'prueba',resumen:'Prueba de conexión desde Data Salud Perú.',fuente:'app',accion:'prueba',resultado:'ok',
    actor:u.email,fecha:new Date().toISOString(),enlace:origin()+'/centro-datos?pestana=integraciones',detalles:{}});
   return r.ok?{ok:true,message:`Hermes respondió ${r.status}.`}:{ok:false,message:r.status===404?'Hermes respondió 404: la ruta no existe o el secreto no coincide.':`Hermes respondió ${r.status}. ${r.text}`};}
  catch(e:any){return {ok:false,message:`No se pudo conectar con Hermes: ${String(e?.cause?.code??e?.message??e)}. Revisa que la URL sea accesible desde el servidor de la app.`};}
 });
}
