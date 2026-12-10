import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type pg from 'pg';
import {kinds,parseBundle,sha} from './accreditation-parser.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function accreditationRoutes(app:FastifyInstance,db:pg.Pool){
 async function auth(req:FastifyRequest,reply:FastifyReply,admin=false){
  const token=req.cookies.dsp_session;if(!token){reply.code(401).send({message:'Sesión requerida'});return;}
  const {rows}=await db.query('SELECT u.id,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active',[sha(token)]);
  const u=rows[0];if(!u){reply.code(401).send({message:'Sesión requerida'});return;}if(admin&&u.role!=='admin'){reply.code(403).send({message:'Solo administradores'});return;}return u as {id:string;role:string};
 }
 const options={bodyLimit:26000000,config:{rateLimit:{max:8,timeWindow:'1 minute'}}};
 app.post('/api/acreditaciones/preview',options,async(req,reply)=>{
  if(!await auth(req,reply,true))return;
  try{const b=await parseBundle(req.body);const existing=await db.query('SELECT id FROM accreditation_imports WHERE fingerprint=$1',[b.fingerprint]);return {scope:b.scope,summaries:b.summaries,warnings:b.warnings,fingerprint:b.fingerprint,duplicate:existing.rowCount?true:false};}
  catch(e){return reply.code(400).send({message:e instanceof Error?e.message:'Archivo inválido'});}
 });
 app.post('/api/acreditaciones/import',options,async(req,reply)=>{
  const u=await auth(req,reply,true);if(!u)return;
  let b:Awaited<ReturnType<typeof parseBundle>>;
  try{b=await parseBundle(req.body);}catch(e){return reply.code(400).send({message:e instanceof Error?e.message:'Archivo inválido'});}
  if((req.body as {fingerprint?:string}).fingerprint!==b.fingerprint)return reply.code(400).send({message:'Primero previsualiza los archivos'});
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   const ins=await c.query('INSERT INTO accreditation_imports(region,province,district,year,fingerprint,summaries,warnings,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(fingerprint) DO NOTHING RETURNING id',[b.scope.region,b.scope.province,b.scope.district,b.scope.year,b.fingerprint,JSON.stringify(b.summaries),JSON.stringify(b.warnings),u.id]);
   if(!ins.rowCount){await c.query('ROLLBACK');return reply.code(409).send({message:'Esta carga exacta ya existe'});}
   const id=ins.rows[0].id;
   for(const s of b.sources){
    await c.query('INSERT INTO accreditation_files(import_id,kind,filename,sha256,original) VALUES($1,$2,$3,$4,$5)',[id,s.kind,s.filename,s.sha256,s.original]);
    for(let i=0;i<s.facts.length;i+=2000)await c.query('INSERT INTO accreditation_facts(import_id,kind,dimensions,acreditaciones,acreditados) SELECT $1,$2,r.dimensions,r.acreditaciones,r.acreditados FROM jsonb_to_recordset($3::jsonb) AS r(dimensions jsonb,acreditaciones bigint,acreditados bigint)',[id,s.kind,JSON.stringify(s.facts.slice(i,i+2000))]);
   }
   await c.query("INSERT INTO audit_logs(user_id,action) VALUES($1,'import_acreditaciones')",[u.id]);
   await c.query('COMMIT');return {id};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });
 app.get('/api/acreditaciones/imports',async(req,reply)=>{
  if(!await auth(req,reply))return;
  const {rows}=await db.query('SELECT id,region,province,district,year,summaries,warnings,created_at FROM accreditation_imports ORDER BY created_at DESC LIMIT 200');return rows;
 });
 app.get<{Params:{id:string};Querystring:{kind?:string;search?:string;private?:string;period?:string;page?:string;size?:string;sort?:string;direction?:string}}>('/api/acreditaciones/imports/:id/facts',async(req,reply)=>{
  if(!await auth(req,reply))return;
  const q=req.query,id=req.params.id,kind=q.kind??'mensual';
  if(!uuid.test(id)||!kinds.some(k=>k===kind))return reply.code(400).send({message:'Consulta inválida'});
  const page=Math.min(100000,Math.max(0,Math.floor(Number(q.page)||0))),size=Math.min(100,Math.max(10,Math.floor(Number(q.size)||25)));
  const params=[id,kind,(q.search??'').slice(0,200),q.private==='true'?'PRIVADOS':'',(q.period??'').slice(0,7)];
  const where="import_id=$1 AND kind=$2 AND ($3='' OR strpos(lower(dimensions::text),lower($3))>0) AND ($4='' OR dimensions->>'ambito'=$4) AND ($5='' OR dimensions->>'periodo'=$5)";
  const allowed=['codigo','ipress','ambito','periodo','fecha','categoria','region','provincia','distrito','transaccion','nivel','autoridad','ejecutora','codigo_iafas','iafas','producto','subcobertura'];
  const order=q.sort==='acreditaciones'||q.sort==='acreditados'?q.sort:allowed.includes(q.sort??'')?"dimensions->>'"+q.sort+"'":'acreditaciones';
  const direction=q.direction==='asc'?'ASC':'DESC';
  const [summary,data]=await Promise.all([db.query('SELECT count(*)::int AS count,coalesce(sum(acreditaciones),0)::text AS total FROM accreditation_facts WHERE '+where,params),db.query('SELECT dimensions,acreditaciones,acreditados FROM accreditation_facts WHERE '+where+' ORDER BY '+order+' '+direction+' NULLS LAST,id LIMIT $6 OFFSET $7',[...params,size,page*size])]);
  return {count:summary.rows[0].count,total:summary.rows[0].total,rows:data.rows.map(f=>({...f.dimensions,acreditaciones:f.acreditaciones,acreditados:f.acreditados}))};
 });
}
