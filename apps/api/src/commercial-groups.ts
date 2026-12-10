import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,dataEvent,validId} from './data-center.js';
import {suggest,isoDate} from './business-market.js';
import {parseSource,sha} from './accreditation-parser.js';
type Group={id:string;name:string;included:boolean};
type Mapping={label:string;unit:string};
const pending='Por clasificar';
const labelSql="coalesce(nullif(trim(dimensions->>'subcobertura'),''),'Sin clasificación reportada')";
export async function getGroups(db:pg.Pool|pg.PoolClient):Promise<Group[]>{
 return (await db.query('SELECT id,name,included FROM commercial_groups WHERE active ORDER BY name')).rows;
}
export function resolveGroup(label:string,explicit:string|null,groups:Group[]){
 const id=explicit??suggest(label);
 return groups.find(g=>g.id===id)??groups.find(g=>g.id===pending)!;
}
const fileSchema={type:'object',required:['month','filename','content','confirmed'],additionalProperties:false,properties:{month:{type:'string',pattern:'^20[0-9]{2}-(0[1-9]|1[0-2])$'},filename:{type:'string',minLength:1,maxLength:240},content:{type:'string',maxLength:2800000},confirmed:{type:'boolean'},replace:{type:'boolean'},fingerprint:{type:'string',maxLength:64}}};
type Upload={month:string;filename:string;content:string;confirmed:boolean;replace?:boolean;fingerprint?:string};
async function inspect(db:pg.Pool|pg.PoolClient,id:string,b:Upload){
 const cut=await db.query('SELECT year,region,province,district FROM accreditation_imports WHERE id=$1 AND active',[id]);
 if(!cut.rowCount)throw new Error('Corte no disponible');
 if(!b.month.startsWith(String(cut.rows[0].year)+'-')||!b.filename.toLowerCase().endsWith('.xlsx'))throw new Error('Mes o archivo inválido');
 const bytes=Buffer.from(b.content,'base64');
 if(bytes.length>2097152)throw new Error('Máximo 2 MB por archivo');
 const s=await parseSource(b.filename,bytes);
 if(s.kind!=='subcobertura')throw new Error('Selecciona el reporte de subcoberturas');
 if(s.declared!==null&&s.declared!==s.total)throw new Error('Total general no coincide con el detalle');
 const existing=await db.query('SELECT month,active,sha256 FROM commercial_monthly_imports WHERE cut_id=$1 AND (month=$2 OR sha256=$3)',[id,b.month,s.sha256]);
 const annual=await db.query("SELECT 1 FROM accreditation_files WHERE import_id=$1 AND kind='subcobertura' AND sha256=$2",[id,s.sha256]);
 if(annual.rowCount)throw new Error('El archivo coincide con el acumulado anual; no puede registrarse como mes');
 if(existing.rows.some(x=>x.month!==b.month&&x.sha256===s.sha256))throw new Error('El mismo archivo ya fue asociado a otro mes');
 const duplicate=existing.rows.some(x=>x.month===b.month&&x.sha256===s.sha256);
 const replaces=existing.rows.some(x=>x.month===b.month&&x.active);
 const reference=await db.query("SELECT coalesce(sum(acreditaciones),0)::text AS total FROM accreditation_facts WHERE import_id=$1 AND kind='mensual' AND dimensions->>'periodo'=$2",[id,b.month]);
 const expected=Number(reference.rows[0].total);
 return {s,bytes,duplicate,replaces,expected,scope:cut.rows[0],fingerprint:sha(id+':'+b.month+':'+s.sha256)};
}
export function commercialRoutes(app:FastifyInstance,db:pg.Pool){
 app.get<{Querystring:{cut?:string}}>('/api/commercial-groups',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  const cut=req.query.cut??'';if(cut&&!validId(cut))return reply.code(400).send({message:'Corte inválido'});
  const c=await db.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const groups=await getGroups(c),rev=await c.query('SELECT version FROM commercial_group_revision WHERE id');
   const {rows}=await c.query(`WITH labels AS (
   SELECT ${labelSql} AS label FROM accreditation_facts WHERE kind='subcobertura'
   UNION SELECT coalesce(nullif(trim(x->'dimensions'->>'subcobertura'),''),'Sin clasificación reportada') FROM commercial_monthly_imports i CROSS JOIN LATERAL jsonb_array_elements(i.facts) x WHERE i.active
   ), volumes AS (
   SELECT ${labelSql} AS label,sum(acreditaciones)::text AS total FROM accreditation_facts WHERE kind='subcobertura' AND import_id=nullif($1,'')::uuid GROUP BY 1)
   SELECT l.label,m.unit,coalesce(v.total,'0') AS total FROM labels l LEFT JOIN business_unit_mapping m ON m.label=l.label LEFT JOIN volumes v ON v.label=l.label ORDER BY l.label`,[cut]);
   await c.query('COMMIT');return {groups,revision:rev.rows[0].version,rows:rows.map(x=>({label:x.label,total:x.total,group:resolveGroup(x.label,x.unit,groups).id,reviewed:x.unit!==null}))};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });
 app.post<{Body:{revision:number;groups:Group[];changes:Mapping[]}}>('/api/commercial-groups',{bodyLimit:2000000,schema:{body:{type:'object',required:['revision','groups','changes'],additionalProperties:false,properties:{revision:{type:'integer',minimum:0},groups:{type:'array',maxItems:200,items:{type:'object',required:['id','name','included'],additionalProperties:false,properties:{id:{type:'string',minLength:1,maxLength:100},name:{type:'string',minLength:1,maxLength:100},included:{type:'boolean'}}}},changes:{type:'array',maxItems:15000,items:{type:'object',required:['label','unit'],additionalProperties:false,properties:{label:{type:'string',minLength:1,maxLength:1000},unit:{type:'string',minLength:1,maxLength:100}}}}}}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const {revision,groups,changes}=req.body;const ids=new Set(groups.map(g=>g.id)),names=new Set(groups.map(g=>g.name.trim().toLowerCase()));
  if(ids.size!==groups.length||names.size!==groups.length||groups.some(g=>!g.name.trim())||!groups.some(g=>g.id===pending&&g.name===pending&&!g.included)||changes.some(x=>!ids.has(x.unit))||new Set(changes.map(x=>x.label)).size!==changes.length)return reply.code(400).send({message:'Grupos o asignaciones inválidos'});
  const c=await db.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(21012604)');
   const rev=await c.query('SELECT version FROM commercial_group_revision WHERE id FOR UPDATE');
   if(rev.rows[0].version!==revision){await c.query('ROLLBACK');return reply.code(409).send({message:'Otro usuario modificó los grupos. Recarga antes de guardar.'});}
   const before=await getGroups(c),oldIds=new Set(before.map(g=>g.id));
   if(groups.some(g=>!oldIds.has(g.id)&&!validId(g.id))){await c.query('ROLLBACK');return reply.code(400).send({message:'ID de grupo inválido'});}
   const valid=await c.query(`SELECT ${labelSql} AS label FROM accreditation_facts WHERE kind='subcobertura' UNION SELECT coalesce(nullif(trim(x->'dimensions'->>'subcobertura'),''),'Sin clasificación reportada') FROM commercial_monthly_imports i CROSS JOIN LATERAL jsonb_array_elements(i.facts) x WHERE i.active`);
   const labels=new Set(valid.rows.map(x=>x.label));if(changes.some(x=>!labels.has(x.label))){await c.query('ROLLBACK');return reply.code(400).send({message:'Etiqueta desconocida'});}
   const old=await c.query('SELECT label,unit FROM business_unit_mapping');const previous=new Map(old.rows.map(x=>[x.label,x.unit]));
   // Deactivate first so renames and name swaps are atomic.
   await c.query('UPDATE commercial_groups SET active=false WHERE active');
   for(const g of groups)await c.query('INSERT INTO commercial_groups(id,name,included,active) VALUES($1,$2,$3,true) ON CONFLICT(id) DO UPDATE SET name=excluded.name,included=excluded.included,active=true',[g.id,g.name.trim(),g.included]);
   await c.query("UPDATE business_unit_mapping SET unit=$1,updated_by=$2,updated_at=now() WHERE NOT(unit=ANY($3::text[]))",[pending,u.id,[...ids]]);
   const audit=changes.map(x=>({label:x.label,previous:resolveGroup(x.label,previous.get(x.label)??null,before).id,unit:x.unit}));
   if(changes.length)await c.query('INSERT INTO business_unit_mapping(label,unit,updated_by) SELECT x.label,x.unit,$2 FROM jsonb_to_recordset($1::jsonb) x(label text,unit text) ON CONFLICT(label) DO UPDATE SET unit=excluded.unit,updated_by=excluded.updated_by,updated_at=now()',[JSON.stringify(changes),u.id]);
   await c.query('UPDATE commercial_group_revision SET version=version+1 WHERE id');
   await dataEvent(c,u,'guardar_grupos_comerciales','exitoso',null,{before,after:groups,changes:audit});
   await c.query('COMMIT');return {ok:true};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });
 app.post<{Params:{id:string};Body:Upload}>('/api/commercial-months/:id/preview',{bodyLimit:3000000,schema:{body:fileSchema}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;const id=req.params.id;if(!validId(id))return reply.code(400).send({message:'Corte inválido'});
  try{const x=await inspect(db,id,req.body);await dataEvent(db,u,'previsualizar_mes','exitoso',id,{month:req.body.month,filename:req.body.filename,total:x.s.total,expected:x.expected});return {total:x.s.total,rows:x.s.facts.length,expected:x.expected,duplicate:x.duplicate,replaces:x.replaces,fingerprint:x.fingerprint,scope:x.scope};}
  catch(e){const message=e instanceof Error?e.message:'Archivo inválido';await dataEvent(db,u,'previsualizar_mes','rechazado',null,{cutId:id,month:req.body.month,filename:req.body.filename,message});return reply.code(400).send({message});}
 });
 app.post<{Params:{id:string};Body:Upload}>('/api/commercial-months/:id/import',{bodyLimit:3000000,schema:{body:fileSchema}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;const id=req.params.id,b=req.body;if(!validId(id))return reply.code(400).send({message:'Corte inválido'});
  const c=await db.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(21012605)');
   const x=await inspect(c,id,b);
   if(!b.confirmed||x.fingerprint!==b.fingerprint||x.duplicate||(x.replaces&&!b.replace))throw new Error('Confirma la previsualización, el periodo y el reemplazo; el archivo no debe estar duplicado');
   await c.query('UPDATE commercial_monthly_imports SET active=false WHERE cut_id=$1 AND month=$2 AND active',[id,b.month]);
   const ins=await c.query('INSERT INTO commercial_monthly_imports(cut_id,month,filename,sha256,original,facts,total,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',[id,b.month,b.filename,x.s.sha256,x.bytes,JSON.stringify(x.s.facts),x.s.total,u.id]);
   await dataEvent(c,u,'importar_mes','exitoso',id,{id:ins.rows[0].id,month:b.month,filename:b.filename,total:x.s.total,expected:x.expected,sha256:x.s.sha256,replaced:x.replaces,scopeConfirmed:true});
   await c.query('COMMIT');return {ok:true};
  }catch(e){await c.query('ROLLBACK');const message=e instanceof Error&&!(e as {code?:string}).code?e.message:'No se pudo guardar el reporte';await dataEvent(c,u,'importar_mes','rechazado',null,{cutId:id,month:b.month,filename:b.filename,message});return reply.code(400).send({message});}finally{c.release();}
 });
 app.get<{Params:{id:string}}>('/api/commercial-months/:id/history',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;const id=req.params.id;if(!validId(id))return reply.code(400).send({message:'Corte inválido'});
  return (await db.query('SELECT m.id,m.month,m.filename,m.total::text,m.active,m.created_at,u.email AS actor,octet_length(m.original) AS bytes FROM commercial_monthly_imports m LEFT JOIN users u ON u.id=m.created_by WHERE cut_id=$1 ORDER BY month DESC,created_at DESC',[id])).rows;
 });
 app.get<{Params:{id:string}}>('/api/commercial-month-files/:id',async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;const id=req.params.id;if(!validId(id))return reply.code(400).send({message:'Archivo inválido'});
  const {rows}=await db.query('SELECT cut_id,filename,original FROM commercial_monthly_imports WHERE id=$1',[id]);if(!rows[0])return reply.code(404).send({message:'No encontrado'});
  await dataEvent(db,u,'descargar_mes','exitoso',rows[0].cut_id,{id,filename:rows[0].filename});
  return reply.header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(rows[0].filename)).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(rows[0].original);
 });
 app.post<{Params:{id:string};Body:{reason:string}}>('/api/commercial-month-files/:id/deactivate',{schema:{body:{type:'object',required:['reason'],properties:{reason:{type:'string',minLength:3,maxLength:500}},additionalProperties:false}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;const id=req.params.id;if(!validId(id))return reply.code(400).send({message:'Archivo inválido'});
  const c=await db.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(21012605)');const q=await c.query('UPDATE commercial_monthly_imports SET active=false WHERE id=$1 AND active RETURNING cut_id,month',[id]);if(!q.rowCount){await c.query('ROLLBACK');return reply.code(409).send({message:'Sin cambios'});}await dataEvent(c,u,'desactivar_mes','exitoso',q.rows[0].cut_id,{id,month:q.rows[0].month,reason:req.body.reason});await c.query('COMMIT');return {ok:true};}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });
 app.get<{Params:{id:string};Querystring:{from?:string;to?:string}}>('/api/commercial-months/:id/series',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;const id=req.params.id;if(!validId(id))return reply.code(400).send({message:'Corte inválido'});
  const cut=await db.query('SELECT year FROM accreditation_imports WHERE id=$1 AND active',[id]);if(!cut.rowCount)return reply.code(404).send({message:'Corte no disponible'});
  const y=String(cut.rows[0].year),from=req.query.from??y+'-01-01',to=req.query.to??y+'-12-31';
  if(!isoDate(from)||!isoDate(to)||from>to||!from.startsWith(y+'-')||!to.startsWith(y+'-')||!from.endsWith('-01')||new Date(to+'T00:00:00Z').getUTCDate()!==new Date(Date.UTC(Number(y),Number(to.slice(5,7)),0)).getUTCDate())return reply.code(400).send({message:'Selecciona meses completos dentro del año'});
  const groups=await getGroups(db);
  const {rows}=await db.query(`SELECT i.month,coalesce(nullif(trim(x->'dimensions'->>'iafas'),''),'Sin nombre') AS iafas,
   coalesce(nullif(trim(x->'dimensions'->>'subcobertura'),''),'Sin clasificación reportada') AS label,
   sum((x->>'acreditaciones')::bigint)::text AS total,m.unit
   FROM commercial_monthly_imports i CROSS JOIN LATERAL jsonb_array_elements(i.facts) x
   LEFT JOIN business_unit_mapping m ON m.label=coalesce(nullif(trim(x->'dimensions'->>'subcobertura'),''),'Sin clasificación reportada')
   WHERE i.cut_id=$1 AND i.active AND i.month BETWEEN $2 AND $3 GROUP BY 1,2,3,5 ORDER BY 1`,[id,from.slice(0,7),to.slice(0,7)]);
  const months=await db.query('SELECT month,total::text FROM commercial_monthly_imports WHERE cut_id=$1 AND active AND month BETWEEN $2 AND $3 ORDER BY month',[id,from.slice(0,7),to.slice(0,7)]);
  return {groups,months:months.rows,rows:rows.map(x=>{const g=resolveGroup(x.label,x.unit,groups);return {month:x.month,iafas:x.iafas,label:x.label,unit:g.name,included:g.included,reviewed:x.unit!==null,total:x.total};})};
 });
}
