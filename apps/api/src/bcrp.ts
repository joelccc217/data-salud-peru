import type {FastifyInstance,FastifyBaseLogger} from 'fastify';
import type pg from 'pg';
import {dataAuth,type Actor} from './data-center.js';

/**
 * Integración con la API pública del BCRP (BCRPData):
 * GET https://estadisticas.bcrp.gob.pe/estadisticas/series/api/{código}/json/{AAAA-M}/{AAAA-M}
 * Respuesta: {config:{series:[{name}]},periods:[{name:'Ene.2025',values:['1.23']}]}; 'n.d.' = sin dato (no se guarda).
 * Solo series mensuales (código terminado en M). Sin clave ni credenciales.
 */
const BASE=process.env.BCRP_API_URL??'https://estadisticas.bcrp.gob.pe/estadisticas/series/api';
const FIRST_YEAR=Number(process.env.BCRP_FIRST_YEAR??2015);
const STALE_DAYS=7;
export const seriesCode=/^[A-Z]{2}\d{5}[A-Z]M$/;
const months:Record<string,number>={ene:1,jan:1,feb:2,mar:3,abr:4,apr:4,may:5,jun:6,jul:7,ago:8,aug:8,sep:9,set:9,oct:10,nov:11,dic:12,dec:12};

/** 'Ene.2025' → '2025-01-01'; null si el nombre no es un mes reconocible. */
export function parsePeriod(name:string):string|null{
 const m=/^([A-Za-z]{3})\.?\s*(\d{4})$/.exec(name.trim());const mo=m&&months[m[1].toLowerCase()];
 return mo?`${m![2]}-${String(mo).padStart(2,'0')}-01`:null;
}
export type BcrpSeries={name:string;values:{period:string;value:number}[]};
/** Interpreta la respuesta JSON del BCRP para una sola serie. Lanza un error legible si no es una serie mensual válida. */
export function parseBcrp(text:string):BcrpSeries{
 let j:any;try{j=JSON.parse(text.replace(/^﻿/,'').trim());}catch{throw new Error('El BCRP no devolvió JSON: '+snippet(text));}
 const name=j?.config?.series?.[0]?.name;
 if(typeof name!=='string'||!Array.isArray(j.periods))throw new Error('Respuesta del BCRP sin serie (¿código inexistente?)');
 const values:BcrpSeries['values']=[];
 for(const p of j.periods){
  const period=parsePeriod(String(p?.name??''));const raw=String(p?.values?.[0]??'').trim();
  if(!period)throw new Error(`Periodo no mensual: ${p?.name}`);
  if(!raw||/^n\.?d\.?$/i.test(raw))continue;
  const value=Number(raw);if(Number.isFinite(value))values.push({period,value});
 }
 return {name:name.trim(),values};
}
/** Primeros caracteres legibles de una respuesta no JSON (página de error o de bloqueo) para diagnosticar. */
const snippet=(t:string)=>JSON.stringify(t.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,160)||'(vacía)');
// El BCRP puede rechazar o responder HTML a clientes sin cabeceras de navegador; se envían las de un navegador común.
const headers={'user-agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36','accept':'application/json,text/plain,*/*','accept-language':'es-PE,es;q=0.9'};
export async function fetchSeries(code:string):Promise<BcrpSeries>{
 if(!seriesCode.test(code))throw new Error('Código BCRP mensual inválido');
 // Hasta el mes actual (sin meses futuros); primero sin idioma (formato probado en producción) y luego con `/esp`.
 const now=new Date(),end=`${now.getFullYear()}-${now.getMonth()+1}`,range=`${BASE}/${code}/json/${FIRST_YEAR}-1/${end}`;
 const urls=[range,range+'/esp'];
 let last:Error|null=null;
 for(const url of urls){
  try{const res=await fetch(url,{signal:AbortSignal.timeout(30_000),headers,redirect:'follow'});const text=await res.text();
   if(!res.ok)throw new Error(`BCRP respondió ${res.status}: ${snippet(text)}`);
   return parseBcrp(text);}
  catch(e:any){const cause=e?.cause?.code??e?.cause?.message;last=new Error(String(e?.message??e)+(cause?` (${cause})`:''));if(/sin serie/.test(last.message))break;}
 }
 throw last??new Error('BCRP sin respuesta');
}
async function store(db:pg.Pool,code:string,s:BcrpSeries){
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  if(s.values.length)await c.query(`INSERT INTO macro_values(code,period,value) SELECT $1,p::date,v FROM unnest($2::text[],$3::numeric[]) AS t(p,v)
   ON CONFLICT(code,period) DO UPDATE SET value=EXCLUDED.value`,[code,s.values.map(v=>v.period),s.values.map(v=>v.value)]);
  await c.query('UPDATE macro_series SET bcrp_name=$2,last_fetch_at=now(),last_error=NULL WHERE code=$1',[code,s.name]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
/** Descarga todas las series activas; un error en una no detiene las demás. Un solo proceso a la vez (advisory lock). */
export async function syncMacro(db:pg.Pool,log:FastifyBaseLogger,onlyStale=false){
 const lock=await db.connect();const out:{code:string;ok:boolean;values?:number;error?:string}[]=[];
 try{
  if(!(await lock.query('SELECT pg_try_advisory_lock(21012610) AS ok')).rows[0].ok)return {running:true,results:out};
  try{
   const {rows}=await db.query(`SELECT code FROM macro_series WHERE active ${onlyStale?`AND (last_fetch_at IS NULL OR last_fetch_at<now()-interval '${STALE_DAYS} days')`:''} ORDER BY sort,code`);
   for(const {code} of rows){
    try{const s=await fetchSeries(code);await store(db,code,s);out.push({code,ok:true,values:s.values.length});}
    catch(e:any){const error=String(e?.message??e).slice(0,300);out.push({code,ok:false,error});
     await db.query('UPDATE macro_series SET last_error=$2,last_fetch_at=now() WHERE code=$1',[code,error]);log.warn({code,error},'bcrp sync failed');}
   }
  }finally{await lock.query('SELECT pg_advisory_unlock(21012610)');}
 }finally{lock.release();}
 if(out.length)log.info({results:out},'bcrp sync');
 return {running:false,results:out};
}
/** Sincroniza al iniciar y revisa cada 12 h; solo descarga series con más de 7 días sin actualizar. BCRP_SYNC=off lo desactiva. */
export function scheduleMacro(db:pg.Pool,log:FastifyBaseLogger){
 if(process.env.BCRP_SYNC==='off')return;
 const run=()=>{syncMacro(db,log,true).catch(e=>log.error({err:e},'bcrp sync error'));};
 setTimeout(run,30_000).unref();setInterval(run,12*3600_000).unref();
}

const event=(db:pg.Pool,u:Actor,action:string,result:string,details:unknown)=>db.query("INSERT INTO data_events(user_id,actor,source,action,result,details) VALUES($1,$2,'BCRP',$3,$4,$5)",[u.id,u.email,action,result,JSON.stringify(details)]);
const month=/^20\d{2}-(0[1-9]|1[0-2])$/;
export function macroRoutes(app:FastifyInstance,db:pg.Pool){
 // Series activas con sus valores entre 12 meses antes de `from` y `to` (para variaciones anuales).
 app.get<{Querystring:{from?:string;to?:string}}>('/api/macro',async(req,reply)=>{
  const u=await dataAuth(db,req,reply);if(!u)return;
  const {from='',to=''}=req.query;
  if(!month.test(from)||!month.test(to)||from>to)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  const {rows}=await db.query(`SELECT s.code,s.label,s.unit,s.topic,s.bcrp_name,s.last_fetch_at,s.last_error,
    (SELECT to_char(max(period),'YYYY-MM') FROM macro_values v WHERE v.code=s.code) AS last_period,
    coalesce((SELECT json_agg(json_build_object('period',to_char(v.period,'YYYY-MM'),'value',v.value::float8) ORDER BY v.period) FROM macro_values v
     WHERE v.code=s.code AND v.period BETWEEN ($1||'-01')::date-interval '12 months' AND ($2||'-01')::date),'[]') AS values
   FROM macro_series s WHERE s.active ORDER BY s.sort,s.code`,[from,to]);
  return {admin:u.role==='admin',series:rows};
 });
 app.post('/api/macro/sync',{config:{rateLimit:{max:4,timeWindow:'1 minute'}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const r=await syncMacro(db,req.log);if(r.running)return reply.code(409).send({message:'Ya hay una actualización en curso'});
  await event(db,u,'macro_sync',r.results.every(x=>x.ok)?'ok':'partial',{results:r.results});
  return r;
 });
 app.post<{Body:{code:string;label:string;unit:string;topic?:string}}>('/api/macro/series',{config:{rateLimit:{max:10,timeWindow:'1 minute'}},
  schema:{body:{type:'object',required:['code','label','unit'],additionalProperties:false,properties:{code:{type:'string',maxLength:12},label:{type:'string',minLength:2,maxLength:80},unit:{type:'string',minLength:1,maxLength:40},topic:{type:'string',maxLength:40}}}}
 },async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const code=req.body.code.trim().toUpperCase();
  if(!seriesCode.test(code))return reply.code(400).send({message:'Código BCRP mensual inválido (ej. PN01270PM)'});
  let s:BcrpSeries;try{s=await fetchSeries(code);}catch(e:any){return reply.code(422).send({message:`No se pudo leer ${code} en el BCRP: ${e?.message??e}`});}
  await db.query(`INSERT INTO macro_series(code,label,unit,topic,sort) VALUES($1,$2,$3,$4,(SELECT coalesce(max(sort),0)+10 FROM macro_series))
   ON CONFLICT(code) DO UPDATE SET label=EXCLUDED.label,unit=EXCLUDED.unit,topic=EXCLUDED.topic,active=true`,[code,req.body.label.trim(),req.body.unit.trim(),req.body.topic?.trim()||'general']);
  await store(db,code,s);
  await event(db,u,'macro_series_add','ok',{code,bcrp_name:s.name,values:s.values.length});
  return {code,bcrp_name:s.name,values:s.values.length};
 });
 app.post<{Params:{code:string}}>('/api/macro/series/:code/desactivar',async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const r=await db.query('UPDATE macro_series SET active=false WHERE code=$1',[req.params.code]);
  if(!r.rowCount)return reply.code(404).send({message:'Serie no encontrada'});
  await event(db,u,'macro_series_off','ok',{code:req.params.code});
  return {ok:true};
 });
}
