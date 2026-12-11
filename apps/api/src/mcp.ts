import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {randomBytes} from 'node:crypto';
import {apiKeyActor,dataAuth,validId} from './data-center.js';
import {sha} from './accreditation-parser.js';
import {departments,kindLabels,productionKinds} from './production-parser.js';

/**
 * Servidor MCP (Streamable HTTP, sin estado, respuestas JSON) en POST /api/mcp para agentes como Hermes Agent.
 * Autenticación: Authorization: Bearer <clave de API>. Todas las herramientas son de solo lectura y reutilizan
 * los mismos endpoints GET de la app (mismas validaciones y cifras que ve el usuario).
 */
const versions=['2025-06-18','2025-03-26','2024-11-05'];
const month={type:'string',pattern:'^20\\d{2}-(0[1-9]|1[0-2])$',description:'Mes AAAA-MM'};
const region={type:'string',pattern:'^\\d{2}$',description:'Código de departamento de 2 dígitos (16 = Loreto). Ver catalogo_datos.'};
const sector={type:'string',maxLength:80,description:'Sector tal como aparece en los datos (por ejemplo PRIVADO, MINSA, ESSALUD). Vacío = todos.'};
type Tool={name:string;description:string;inputSchema:object;path:(a:Record<string,string>)=>string};
const qs=(o:Record<string,string|undefined>)=>new URLSearchParams(Object.entries(o).filter((e):e is [string,string]=>!!e[1])).toString();
const tools:Tool[]=[
 {name:'catalogo_datos',description:'Departamentos, tablas de producción SUSALUD y meses cargados por región y tabla, meses de acreditaciones y series BCRP disponibles. Llamar primero para saber qué rangos consultar.',
  inputSchema:{type:'object',properties:{},additionalProperties:false},path:()=>''},
 {name:'indicadores',description:'Indicadores cruzados por sector para una región y rango de meses: camas y ocupación (D1), consultas (B1) frente a acreditaciones de las mismas IPRESS, y total de acreditaciones.',
  inputSchema:{type:'object',required:['region','desde','hasta'],properties:{region,desde:month,hasta:month},additionalProperties:false},
  path:a=>'/api/indicadores?'+qs({region:a.region,from:a.desde,to:a.hasta})},
 {name:'buscar_ipress',description:'Busca establecimientos de salud (IPRESS) por nombre o código. Devuelve hasta 20, primero los de la región indicada.',
  inputSchema:{type:'object',required:['texto'],properties:{texto:{type:'string',minLength:2,maxLength:80},region},additionalProperties:false},
  path:a=>'/api/ipress/buscar?'+qs({q:a.texto,region:a.region})},
 {name:'ficha_ipress',description:'Ficha de una IPRESS: datos de catálogo, producción en cada tabla SUSALUD con ranking regional y en su sector, competidores del mismo sector, evolución mensual, hospitalización, partos y acreditaciones. Sin rango usa el último mes cargado.',
  inputSchema:{type:'object',required:['codigo'],properties:{codigo:{type:'string',pattern:'^[0-9]{8}$',description:'Código IPRESS de 8 dígitos'},desde:month,hasta:month},additionalProperties:false},
  path:a=>`/api/ipress/${encodeURIComponent(a.codigo)}?`+qs({from:a.desde,to:a.hasta})},
 {name:'produccion_panorama',description:'Producción asistencial SUSALUD por tabla y sector en un rango: totales, IPRESS que reportan y estado de reporte. Útil para la participación de privados en cada servicio.',
  inputSchema:{type:'object',required:['desde','hasta'],properties:{desde:month,hasta:month,region},additionalProperties:false},
  path:a=>'/api/produccion/panorama?'+qs({from:a.desde,to:a.hasta,region:a.region})},
 {name:'produccion_detalle',description:'Detalle de una tabla de producción SUSALUD: total, ranking de IPRESS, desglose propio de la tabla (diagnósticos, servicios, procedimientos), sexo/edad, evolución y cobertura de reporte.',
  inputSchema:{type:'object',required:['tabla','desde','hasta'],properties:{tabla:{type:'string',enum:[...productionKinds],description:productionKinds.map(k=>`${k}: ${kindLabels[k]}`).join('; ')},desde:month,hasta:month,region,sector,
   ipress:{type:'string',pattern:'^[0-9]{8}$',description:'Opcional: limitar a una IPRESS'}},additionalProperties:false},
  path:a=>'/api/produccion/resumen?'+qs({kind:a.tabla,from:a.desde,to:a.hasta,region:a.region,sector:a.sector,ipress:a.ipress})},
 {name:'morbilidad',description:'Morbilidad de consulta ambulatoria (B2, CIE-10) agrupada por una dimensión, con total y serie mensual. Máximo 36 meses. Para profundizar, pasar dimension_padre y clave_padre de una fila anterior.',
  inputSchema:{type:'object',required:['region','desde','hasta'],properties:{region,desde:month,hasta:month,sector,
   dimension:{type:'string',enum:['chapter','diagnosis','ipress','district','sector','sex','age'],description:'chapter = capítulo CIE-10 (por defecto)'},
   dimension_padre:{type:'string',enum:['chapter','diagnosis','ipress','district','sector','sex','age']},clave_padre:{type:'string',maxLength:240},
   pagina:{type:'integer',minimum:0,maximum:5000,description:'Páginas de 50 filas'}},additionalProperties:false},
  path:a=>'/api/morbilidad/explore?'+qs({region:a.region,from:a.desde,to:a.hasta,sector:a.sector,dimension:a.dimension,parentDimension:a.dimension_padre,parentKey:a.clave_padre,page:a.pagina})},
 {name:'series_bcrp',description:'Series macroeconómicas del BCRP activas en la app, con valores mensuales desde 12 meses antes de "desde" (para variaciones anuales) hasta "hasta".',
  inputSchema:{type:'object',required:['desde','hasta'],properties:{desde:month,hasta:month},additionalProperties:false},
  path:a=>'/api/macro?'+qs({from:a.desde,to:a.hasta})}
];
const ok=(id:unknown,result:unknown)=>({jsonrpc:'2.0',id,result});
const fail=(id:unknown,code:number,message:string)=>({jsonrpc:'2.0',id:id??null,error:{code,message}});
const text=(data:unknown,isError=false)=>({content:[{type:'text',text:typeof data==='string'?data:JSON.stringify(data)}],isError});

export function mcpRoutes(app:FastifyInstance,db:pg.Pool){
 const catalog=async()=>{
  const [prod,acc,macro]=await Promise.all([
   db.query("SELECT region_code AS region,kind AS tabla,to_char(min(period),'YYYY-MM') AS desde,to_char(max(period),'YYYY-MM') AS hasta,count(*)::int AS meses FROM production_imports WHERE active GROUP BY 1,2 ORDER BY 1,2"),
   db.query("SELECT min(periodo) AS desde,max(periodo) AS hasta,count(DISTINCT periodo)::int AS meses FROM accreditation_facts_consolidated WHERE kind='mensual' AND filters_key=md5('{}'::jsonb::text)"),
   db.query("SELECT code,label,unit,topic FROM macro_series WHERE active ORDER BY sort,code")]);
  return {departamentos:departments,tablas_produccion:kindLabels,produccion_cargada:prod.rows,acreditaciones:acc.rows[0],series_bcrp:macro.rows,
   notas:['Un mes sin reporte es un hueco, no cero.','NE_0001/NE_0002 en SUSALUD significan sin dato.','Las acreditaciones provienen del tablero SUSALUD (corte consolidado sin filtros).']};
 };

 app.get('/api/mcp',async(_req,reply)=>reply.code(405).header('Allow','POST').send({message:'Usa POST (MCP Streamable HTTP sin flujo SSE)'}));
 app.post<{Body:any}>('/api/mcp',{config:{rateLimit:{max:120,timeWindow:'1 minute'}}},async(req,reply)=>{
  const actor=await apiKeyActor(db,req);
  if(!actor)return reply.code(401).header('WWW-Authenticate','Bearer').send(fail(null,-32001,'Clave de API no válida o revocada'));
  const m:any=req.body;
  if(!m||typeof m!=='object'||Array.isArray(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string')return reply.code(400).send(fail(m?.id,-32600,'Solicitud JSON-RPC inválida'));
  if(m.id===undefined)return reply.code(202).send(); // notificaciones (notifications/initialized, cancelled...)
  switch(m.method){
   case 'initialize':{
    const v=m.params?.protocolVersion;
    return ok(m.id,{protocolVersion:versions.includes(v)?v:versions[0],capabilities:{tools:{listChanged:false}},
     serverInfo:{name:'data-salud-peru',title:'Data Salud Perú',version:'1.0.0'},
     instructions:'Datos de gestión de salud en Perú: producción asistencial SUSALUD, acreditaciones, fichas IPRESS, morbilidad CIE-10 y series BCRP. Usa catalogo_datos primero para conocer regiones y meses cargados. Meses en formato AAAA-MM.'});
   }
   case 'ping':return ok(m.id,{});
   case 'tools/list':return ok(m.id,{tools:tools.map(({name,description,inputSchema})=>({name,description,inputSchema,annotations:{readOnlyHint:true,openWorldHint:false}}))});
   case 'tools/call':{
    const t=tools.find(x=>x.name===m.params?.name);if(!t)return ok(m.id,text(`Herramienta desconocida: ${m.params?.name}`,true));
    const raw=m.params?.arguments??{};if(typeof raw!=='object'||Array.isArray(raw))return ok(m.id,text('Los argumentos deben ser un objeto',true));
    const args=Object.fromEntries(Object.entries(raw).filter(([,v])=>v!==null&&v!=='').map(([k,v])=>[k,String(v)]));
    if(t.name==='catalogo_datos')return ok(m.id,text(await catalog()));
    const r=await app.inject({method:'GET',url:t.path(args),headers:{authorization:req.headers.authorization!}});
    let body:unknown=r.body;try{body=JSON.parse(r.body);}catch{}
    if(r.statusCode>=400)return ok(m.id,text((body as {message?:string})?.message??`Error ${r.statusCode}`,true));
    return ok(m.id,text(body));
   }
   default:return fail(m.id,-32601,`Método no soportado: ${m.method}`);
  }
 });

 // Administración de claves (solo admin). La clave completa se muestra una única vez al crearla.
 app.get('/api/admin/api-keys',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  return (await db.query(`SELECT k.id,k.name,k.prefix,k.created_at,k.last_used_at,k.revoked_at,coalesce(u.full_name,u.email,u.dni) AS created_by
   FROM api_keys k JOIN users u ON u.id=k.created_by ORDER BY k.revoked_at IS NOT NULL,k.created_at DESC`)).rows;
 });
 app.post<{Body:{name:string}}>('/api/admin/api-keys',{config:{rateLimit:{max:10,timeWindow:'1 minute'}},
  schema:{body:{type:'object',required:['name'],additionalProperties:false,properties:{name:{type:'string',minLength:2,maxLength:80}}}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const name=req.body.name.trim().replace(/\s+/g,' ');if(name.length<2)return reply.code(400).send({message:'Ponle un nombre a la clave (por ejemplo, Hermes Agent)'});
  const key='dsp_'+randomBytes(32).toString('base64url');
  const {rows}=await db.query('INSERT INTO api_keys(name,key_hash,prefix,created_by) VALUES($1,$2,$3,$4) RETURNING id,name,prefix,created_at,last_used_at,revoked_at',[name,sha(key),key.slice(0,10),u.id]);
  await db.query("INSERT INTO audit_logs(user_id,action,details) VALUES($1,'api_key_create',$2)",[u.id,JSON.stringify({id:rows[0].id,name})]);
  return {key:{...rows[0],created_by:u.email},secret:key};
 });
 app.post<{Params:{id:string}}>('/api/admin/api-keys/:id/revoke',async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  if(!validId(req.params.id))return reply.code(400).send({message:'Clave inválida'});
  const {rows}=await db.query('UPDATE api_keys SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id,name',[req.params.id]);
  if(!rows[0])return reply.code(404).send({message:'La clave no existe o ya estaba revocada'});
  await db.query("INSERT INTO audit_logs(user_id,action,details) VALUES($1,'api_key_revoke',$2)",[u.id,JSON.stringify(rows[0])]);
  return {ok:true};
 });
}
