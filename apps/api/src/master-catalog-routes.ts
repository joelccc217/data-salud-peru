import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,dataEvent} from './data-center.js';
import {catalogs,isCatalog,parseCatalog,MAX_CATALOG_BYTES} from './master-catalog-parser.js';
type Q={kind?:string;filename?:string;fingerprint?:string;previous?:string;q?:string;page?:string};
export function masterCatalogRoutes(app:FastifyInstance,db:pg.Pool){
 app.get('/api/catalogos',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  const {rows}=await db.query('SELECT * FROM master_catalog_imports ORDER BY kind');
  const size=await db.query("SELECT (pg_total_relation_size('master_catalog_rows')+pg_total_relation_size('master_catalog_imports'))::text AS bytes");
  return {catalogs:Object.entries(catalogs).map(([kind,c])=>({kind,label:c.label,loaded:rows.find(r=>r.kind===kind)??null})),bytes:size.rows[0].bytes};
 });
 app.get<{Querystring:Q}>('/api/catalogos/rows',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  const kind=req.query.kind??'';if(!isCatalog(kind))return reply.code(400).send({message:'Catálogo inválido'});
  const page=Number(req.query.page??0);if(!Number.isSafeInteger(page)||page<0||page>4000)return reply.code(400).send({message:'Página inválida'});
  const q=(req.query.q??'').trim().slice(0,150);
  const match=kind==='cie10'?q.toUpperCase().replace(/\./g,''):q;
  const {rows}=await db.query("SELECT code,scope,name,attributes FROM master_catalog_rows WHERE kind=$1 AND ($2='' OR strpos(lower(name),lower($2))>0 OR strpos(lower(code),lower($2))>0 OR match_code=$3 OR EXISTS (SELECT 1 FROM unnest(attributes) a(value) WHERE strpos(lower(a.value),lower($2))>0)) ORDER BY row_no LIMIT 51 OFFSET $4",[kind,q,match,page*50]);
  const meta=await db.query('SELECT fields FROM master_catalog_imports WHERE kind=$1',[kind]);
  return {rows:rows.slice(0,50),more:rows.length>50,fields:meta.rows[0]?.fields??[]};
 });
 const options={bodyLimit:MAX_CATALOG_BYTES,config:{rateLimit:{max:10,timeWindow:'1 minute'}}};
 for(const action of ['preview','import'] as const){
  app.post<{Querystring:Q}>('/api/catalogos/'+action,options,async(req,reply)=>{
   const u=await dataAuth(db,req,reply,true);if(!u)return;
   const kind=req.query.kind??'',filename=(req.query.filename??'').slice(0,240);
   if(!isCatalog(kind)||!Buffer.isBuffer(req.body))return reply.code(400).send({message:'Catálogo o archivo inválido'});
   let b:Awaited<ReturnType<typeof parseCatalog>>;
   try{b=await parseCatalog(kind,filename,req.body);}catch(e){return reply.code(400).send({message:e instanceof Error?e.message:'Archivo inválido'});}
   if(action==='preview'){
    const r=await db.query('SELECT sha256,records FROM master_catalog_imports WHERE kind=$1',[kind]);
    return {kind,fields:b.fields,count:b.rows.length,duplicates:b.duplicates,repeatedCodes:b.repeatedCodes,fingerprint:b.sha256,previous:r.rows[0]?.sha256??'',previousCount:r.rows[0]?.records??0,sample:b.rows.slice(0,5)};
   }
   if(req.query.fingerprint!==b.sha256||req.query.previous===undefined)return reply.code(400).send({message:'Previsualiza y confirma el mismo archivo'});
   const c=await db.connect();
   try{
    await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(21012690)');
    const current=(await c.query('SELECT sha256 FROM master_catalog_imports WHERE kind=$1',[kind])).rows[0]?.sha256??'';
    if(current===b.sha256){await c.query('ROLLBACK');return reply.code(409).send({message:'Este archivo ya está cargado'});}
    if(current!==req.query.previous){await c.query('ROLLBACK');return reply.code(409).send({message:'El catálogo cambió; vuelve a previsualizar'});}
    await c.query('DELETE FROM master_catalog_rows WHERE kind=$1',[kind]);
    await c.query(`INSERT INTO master_catalog_imports(kind,filename,sha256,fields,records,original_bytes,loaded_by) VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT(kind) DO UPDATE SET filename=excluded.filename,sha256=excluded.sha256,fields=excluded.fields,records=excluded.records,original_bytes=excluded.original_bytes,loaded_by=excluded.loaded_by,loaded_at=now()`,
     [kind,filename,b.sha256,b.fields,b.rows.length,req.body.length,u.email]);
    for(let offset=0;offset<b.rows.length;offset+=2000){
     const batch=b.rows.slice(offset,offset+2000).map((r,i)=>({row_no:offset+i+1,code:r.code,scope:r.scope,match_code:r.match,name:r.name,attributes:r.attributes}));
     await c.query(`INSERT INTO master_catalog_rows(kind,row_no,code,scope,match_code,name,attributes)
      SELECT $1,x.row_no,x.code,x.scope,x.match_code,x.name,x.attributes FROM jsonb_to_recordset($2::jsonb) x(row_no int,code text,scope text,match_code text,name text,attributes text[])`,[kind,JSON.stringify(batch)]);
    }
    await dataEvent(c,u,'importar_catalogo_maestro','exitoso',null,{kind,filename,sha256:b.sha256,records:b.rows.length,duplicates:b.duplicates,repeatedCodes:b.repeatedCodes,replaced:!!current});
    await c.query('COMMIT');return {count:b.rows.length};
   }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  });
 }
}
