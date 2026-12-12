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
 (SELECT count(*)::text FROM accreditation_facts) AS facts,
 (SELECT coalesce(sum(octet_length(original)),0)::text FROM production_files) AS production_original_bytes,
 (SELECT count(*)::int FROM production_files) AS production_files`);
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
 // Exportación detallada del almacenamiento para análisis externo (JSON). Solo lectura; no registra muestra.
 app.get('/api/data-center/storage-export',async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const [s,meta,tables,accFiles,monthly,prodFiles,cuts,prodCuts,prodRanges,history]=await Promise.all([
   storage(db),
   db.query("SELECT current_database() AS database,current_setting('server_version') AS server_version,now() AS measured_at"),
   db.query(`SELECT n.nspname AS schema,c.relname AS name,CASE c.relkind WHEN 'm' THEN 'vista materializada' WHEN 'p' THEN 'particionada' ELSE 'tabla' END AS type,
    CASE WHEN c.reltuples<0 THEN NULL ELSE c.reltuples::bigint END AS estimated_rows,
    pg_relation_size(c.oid)::bigint AS heap_bytes,
    (CASE WHEN c.reltoastrelid<>0 THEN pg_total_relation_size(c.reltoastrelid) ELSE 0 END)::bigint AS toast_bytes,
    pg_table_size(c.oid)::bigint AS table_bytes,pg_indexes_size(c.oid)::bigint AS index_bytes,pg_total_relation_size(c.oid)::bigint AS total_bytes,
    s.last_analyze,s.last_autoanalyze,s.n_dead_tup::bigint AS dead_rows
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_stat_user_tables s ON s.relid=c.oid
    WHERE c.relkind IN ('r','m','p') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
    ORDER BY pg_total_relation_size(c.oid) DESC`),
   db.query(`SELECT f.import_id AS cut_id,i.region,i.province,i.district,i.year,f.kind,f.filename,f.sha256,octet_length(f.original)::bigint AS bytes,pg_column_size(f.original)::bigint AS stored_bytes
    FROM accreditation_files f JOIN accreditation_imports i ON i.id=f.import_id ORDER BY i.created_at,f.kind`),
   db.query(`SELECT cut_id,month,filename,sha256,active,octet_length(original)::bigint AS bytes,pg_column_size(original)::bigint AS stored_bytes FROM commercial_monthly_imports ORDER BY month,created_at`),
   db.query(`SELECT kind,to_char(period,'YYYY-MM') AS month,count(*)::int AS files,sum(octet_length(original))::bigint AS bytes,sum(pg_column_size(original))::bigint AS stored_bytes,
    array_agg(filename ORDER BY filename) AS filenames FROM production_files GROUP BY kind,period ORDER BY kind,period`),
   db.query(`SELECT i.id,i.region,i.province,i.district,i.year,i.scope_level,i.filters,i.data_as_of::text,i.created_at,i.active,coalesce(f.facts,0)::bigint AS facts
    FROM accreditation_imports i LEFT JOIN (SELECT import_id,count(*) AS facts FROM accreditation_facts GROUP BY 1) f ON f.import_id=i.id ORDER BY i.created_at`),
   db.query(`SELECT id,kind,to_char(period,'YYYY-MM') AS month,region_code,region,active,rows_read,facts,total::bigint AS total,ipress_reported,ipress_not_reported,created_at
    FROM production_imports ORDER BY kind,period,region_code`),
   db.query(`SELECT kind,to_char(min(period),'YYYY-MM') AS first_month,to_char(max(period),'YYYY-MM') AS last_month,count(DISTINCT period)::int AS months,
    array_agg(DISTINCT region ORDER BY region) AS regions,sum(facts)::bigint AS facts
    FROM production_imports WHERE active GROUP BY kind ORDER BY kind`),
   db.query('SELECT day::text,database_bytes::bigint,original_bytes::bigint,facts_bytes::bigint FROM storage_samples ORDER BY day')]);
  const n=(v:unknown)=>v==null?null:Number(v);
  const num=(rows:any[],keys:string[])=>rows.map(r=>{const o={...r};for(const k of keys)if(k in o)o[k]=n(o[k]);return o;});
  // Tabla física de cada tipo SUSALUD (mismo mapa que production-routes; sin importarlo para evitar dependencia circular).
  const prodTable:Record<string,string>={B1:'production_outpatient',B2:'production_morbidity',C2:'production_morbidity',D2:'production_morbidity',C1:'production_emergency',D1:'production_hospital_services',E:'production_births',G:'production_procedures'};
  const sizes=new Map(tables.rows.map((t:any)=>[t.name,Number(t.total_bytes)]));
  const m=meta.rows[0];
  await dataEvent(db,u,'exportar almacenamiento','exitoso',null,{tables:tables.rowCount});
  const body={
   format:'data-salud-peru/storage-export@1',measured_at:m.measured_at,timezone_note:'measured_at en UTC; los días de historial son fechas de Lima.',
   database:{name:m.database,server_version:m.server_version,bytes:n(s.database_bytes)},
   summary:{database_bytes:n(s.database_bytes),accreditation_original_bytes:n(s.original_bytes),production_original_bytes:n(s.production_original_bytes),
    accreditation_facts_bytes:n(s.facts_bytes),accreditation_files:s.files,production_files:s.production_files,cuts:s.imports,active_cuts:s.active_imports,accreditation_facts:n(s.facts)},
   tables:num(tables.rows,['estimated_rows','heap_bytes','toast_bytes','table_bytes','index_bytes','total_bytes','dead_rows']),
   originals:{
    accreditation:num(accFiles.rows,['bytes','stored_bytes']),
    commercial_monthly:num(monthly.rows,['bytes','stored_bytes']),
    production_by_kind_month:num(prodFiles.rows,['bytes','stored_bytes'])},
   cuts:{accreditation:num(cuts.rows,['facts']),production:num(prodCuts.rows,['total'])},
   production_periods:prodRanges.rows.map((r:any)=>({...r,facts:n(r.facts),table:prodTable[r.kind]??null,table_total_bytes:sizes.get(prodTable[r.kind])??null})),
   history:num(history.rows,['database_bytes','original_bytes','facts_bytes']),
   notes:['Tamaños en bytes. total_bytes = table_bytes (heap + TOAST + mapas) + index_bytes.',
    'estimated_rows viene de pg_class.reltuples (estadística de ANALYZE): es aproximado y null si la tabla nunca se analizó.',
    'bytes de originales = tamaño lógico del archivo; stored_bytes = tamaño guardado en PostgreSQL (puede estar comprimido en TOAST).',
    'production_periods solo cuenta cortes activos; facts = filas normalizadas por tipo. production_morbidity comparte B2, C2 y D2.',
    'history.original_bytes solo incluye originales de acreditaciones y subcoberturas, no los de producción.']};
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Lima'}).format(new Date());
  return reply.header('Content-Disposition',`attachment; filename="almacenamiento-${day}.json"`).type('application/json; charset=utf-8').send(JSON.stringify(body,null,1));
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
