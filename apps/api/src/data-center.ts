import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type pg from 'pg';
import {sha,kinds} from './accreditation-parser.js';
export type Actor={id:string;email:string;role:string};
/**
 * Clave de API de solo lectura (Authorization: Bearer dsp_...). Actúa como usuario de consulta en nombre de quien la creó,
 * solo en lecturas GET; deja de valer si se revoca o si su creador se desactiva o deja de ser administrador.
 */
export async function apiKeyActor(db:pg.Pool,req:FastifyRequest):Promise<Actor|undefined>{
 const m=/^Bearer (dsp_[A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization??'');if(!m)return;
 const {rows}=await db.query(`UPDATE api_keys k SET last_used_at=CASE WHEN k.last_used_at IS NULL OR k.last_used_at<now()-interval '1 minute' THEN now() ELSE k.last_used_at END
  FROM users u WHERE k.key_hash=$1 AND k.revoked_at IS NULL AND u.id=k.created_by AND u.active AND u.role='admin'
  RETURNING u.id,'api:'||k.name AS email`,[sha(m[1])]);
 return rows[0]?{...rows[0],role:'user'}:undefined;
}
export async function dataAuth(db:pg.Pool,req:FastifyRequest,reply:FastifyReply,admin=false):Promise<Actor|undefined>{
 const token=req.cookies.dsp_session;
 if(!token&&req.headers.authorization&&req.method==='GET'&&!admin){
  const k=await apiKeyActor(db,req);if(!k)reply.code(401).send({message:'Clave de API no válida'});return k;
 }
 if(!token){reply.code(401).send({message:'Sesión requerida'});return;}
 const {rows}=await db.query('SELECT u.id,coalesce(u.email,u.dni) AS email,u.role,u.must_change_password FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active',[sha(token)]);
 const u=rows[0];if(!u){reply.code(401).send({message:'Sesión requerida'});return;}
 if(u.must_change_password){reply.code(403).send({message:'Debes cambiar tu contraseña temporal antes de continuar'});return;}
 if(admin&&u.role!=='admin'){reply.code(403).send({message:'Solo administradores'});return;}return u;
}
export const validId=(s:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
export async function dataEvent(db:pg.Pool|pg.PoolClient,u:Actor,action:string,result:string,id:string|null,details:unknown={}){
 await db.query('INSERT INTO data_events(user_id,actor,action,result,import_id,details) VALUES($1,$2,$3,$4,$5,$6)',[u.id,u.email,action,result,id,JSON.stringify(details)]);
}
// Recalcula la vista consolidada multi-corte sin bloquear lecturas. Se ejecuta tras confirmar el cambio.
let pending:Promise<void>|null=null,again=false;
export function refreshConsolidated(db:pg.Pool,log:{error:(o:unknown,m:string)=>void}){
 if(pending){again=true;return;}
 pending=(async()=>{
  do{again=false;try{await db.query('REFRESH MATERIALIZED VIEW CONCURRENTLY accreditation_facts_consolidated');}catch(e){log.error({err:e},'refresh consolidated failed');}}while(again);
 })().finally(()=>{pending=null;});
}
export async function storage(db:pg.Pool){
 const {rows}=await db.query(`SELECT pg_database_size(current_database())::text AS database_bytes,
 ((SELECT coalesce(sum(octet_length(original)),0) FROM accreditation_files)+(SELECT coalesce(sum(octet_length(original)),0) FROM commercial_monthly_imports))::text AS original_bytes,
 pg_total_relation_size('accreditation_facts')::text AS facts_bytes,
 pg_total_relation_size('accreditation_files')::text AS files_relation_bytes,
 ((SELECT count(*) FROM accreditation_files)+(SELECT count(*) FROM commercial_monthly_imports))::int AS files,
 (SELECT count(*)::int FROM accreditation_imports) AS imports,
 (SELECT count(*)::int FROM accreditation_imports WHERE active) AS active_imports,
 (SELECT count(*)::text FROM accreditation_facts) AS facts`);
 return rows[0];
}
export async function sampleStorage(db:pg.Pool){
 const s=await storage(db);
 await db.query("INSERT INTO storage_samples(day,database_bytes,original_bytes,facts_bytes) VALUES((now() AT TIME ZONE 'America/Lima')::date,$1,$2,$3) ON CONFLICT(day) DO UPDATE SET database_bytes=excluded.database_bytes,original_bytes=excluded.original_bytes,facts_bytes=excluded.facts_bytes,sampled_at=now()",[s.database_bytes,s.original_bytes,s.facts_bytes]);
 return s;
}
export function dataCenterRoutes(app:FastifyInstance,db:pg.Pool){
 app.get('/api/data-center/overview',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  const s=await sampleStorage(db);
  const [tables,history]=await Promise.all([
   db.query("SELECT relname AS name,pg_table_size(relid)::text AS table_bytes,pg_indexes_size(relid)::text AS index_bytes,pg_total_relation_size(relid)::text AS total_bytes FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC"),
   db.query('SELECT day::text,database_bytes::text,original_bytes::text,facts_bytes::text FROM storage_samples ORDER BY day DESC LIMIT 90')]);
  return {storage:s,tables:tables.rows,history:history.rows};
 });
 app.get('/api/data-center/imports',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  const {rows}=await db.query(`SELECT i.id,i.region,i.province,i.district,i.year,i.scope_level,i.filters,i.data_as_of::text,i.created_at,i.active,i.summaries,i.warnings,i.fingerprint,u.email AS actor,
  (SELECT count(*)::int FROM accreditation_files f WHERE f.import_id=i.id) AS files,
  (SELECT coalesce(sum(octet_length(original)),0)::text FROM accreditation_files f WHERE f.import_id=i.id) AS bytes,
  (SELECT count(*)::text FROM accreditation_facts f WHERE f.import_id=i.id) AS facts
  FROM accreditation_imports i LEFT JOIN users u ON u.id=i.created_by ORDER BY i.created_at DESC LIMIT 500`);return rows;
 });
 app.get<{Params:{id:string}}>('/api/data-center/imports/:id/files',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  if(!validId(req.params.id))return reply.code(400).send({message:'ID inválido'});
  const {rows}=await db.query('SELECT kind,filename,sha256,octet_length(original) AS bytes FROM accreditation_files WHERE import_id=$1 ORDER BY kind',[req.params.id]);return rows;
 });
 app.get<{Params:{id:string;kind:string}}>('/api/data-center/imports/:id/files/:kind/download',async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const {id,kind}=req.params;if(!validId(id)||!kinds.some(k=>k===kind))return reply.code(400).send({message:'Archivo inválido'});
  const {rows}=await db.query('SELECT filename,original FROM accreditation_files WHERE import_id=$1 AND kind=$2',[id,kind]);if(!rows[0])return reply.code(404).send({message:'Archivo no encontrado'});
  await dataEvent(db,u,'descargar','exitoso',id,{kind,filename:rows[0].filename});
  return reply.header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(rows[0].filename)).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(rows[0].original);
 });
 app.post<{Params:{id:string};Body:{active:boolean;reason:string}}>('/api/data-center/imports/:id/status',{schema:{body:{type:'object',required:['active','reason'],additionalProperties:false,properties:{active:{type:'boolean'},reason:{type:'string',minLength:3,maxLength:500}}}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const id=req.params.id;if(!validId(id))return reply.code(400).send({message:'ID inválido'});
  const c=await db.connect();try{
   await c.query('BEGIN');
   const q=await c.query('UPDATE accreditation_imports SET active=$2 WHERE id=$1 AND active<>$2 RETURNING id',[id,req.body.active]);
   if(!q.rowCount){await c.query('ROLLBACK');return reply.code(409).send({message:'Corte inexistente o sin cambios'});}
   await dataEvent(c,u,req.body.active?'restaurar':'desactivar','exitoso',id,{reason:req.body.reason});
   await c.query('COMMIT');refreshConsolidated(db,req.log);return {ok:true};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });
 // Cobertura cargada: qué años, filtros y regiones existen en la vista consolidada y tamaño de los catálogos.
 app.get('/api/data-center/coverage',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const [regions,catalogs,sources]=await Promise.all([
   db.query(`SELECT c.year,c.filters,coalesce(i.region,c.region) AS region,count(DISTINCT c.ipress_code)::int AS ipress,min(c.periodo) AS first_period,max(c.periodo) AS last_period,
    count(DISTINCT c.import_id)::int AS cuts,max(a.data_as_of)::text AS data_as_of
    FROM accreditation_facts_consolidated c LEFT JOIN ipress i ON i.code=c.ipress_code JOIN accreditation_imports a ON a.id=c.import_id
    WHERE c.kind='mensual' GROUP BY 1,2,3 ORDER BY 1 DESC,3`),
   db.query('SELECT (SELECT count(*)::int FROM ipress) AS ipress,(SELECT count(*)::int FROM iafas) AS iafas,(SELECT count(*)::int FROM geo_areas) AS geo_areas'),
   db.query('SELECT id,name,publisher,url FROM data_sources ORDER BY id')]);
  return {regions:regions.rows,catalogs:catalogs.rows[0],sources:sources.rows};
 });
 app.get<{Querystring:{page?:string;size?:string;search?:string;from?:string;to?:string}}>('/api/data-center/audit',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  const page=Math.min(10000,Math.max(0,Math.floor(Number(req.query.page)||0))),size=Math.min(100,Math.max(10,Math.floor(Number(req.query.size)||25))),search=(req.query.search??'').slice(0,200);
  const from=req.query.from??'',to=req.query.to??'';
  const valid=(v:string)=>{if(!v)return true;if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;};
  if(!valid(from)||!valid(to)||(from&&to&&from>to))return reply.code(400).send({message:'Rango de fechas inválido'});
  const where=" WHERE ($1='' OR strpos(lower(concat_ws(' ',actor,action,result,source,details::text)),lower($1))>0) AND ($2='' OR (created_at AT TIME ZONE 'America/Lima')::date>=nullif($2,'')::date) AND ($3='' OR (created_at AT TIME ZONE 'America/Lima')::date<=nullif($3,'')::date)";
  const [count,data]=await Promise.all([db.query('SELECT count(*)::int AS count FROM data_events'+where,[search,from,to]),db.query('SELECT id,created_at,actor,source,action,result,import_id,details FROM data_events'+where+' ORDER BY created_at DESC,id DESC LIMIT $4 OFFSET $5',[search,from,to,size,page*size])]);return {count:count.rows[0].count,rows:data.rows};
 });
}
