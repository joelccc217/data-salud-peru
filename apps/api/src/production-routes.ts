import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,dataEvent,validId} from './data-center.js';
import {parseProduction,parseRegions,summarize,departments,kindLabels,totalLabels,productionKinds,analysisKinds,PRODUCTION_MAX_BYTES,PRODUCTION_PARSER_VERSION} from './production-parser.js';
import {storeProduction} from './production-store.js';

type UploadQuery={filename?:string;kind?:string;regions?:string;fingerprint?:string};
const month=/^20\d{2}-(0[1-9]|1[0-2])$/;
const SOURCE='susalud_produccion';

export function productionRoutes(app:FastifyInstance,db:pg.Pool){
 // El archivo viaja como bytes (sin base64) para no triplicar memoria con el .csv.gz nacional.
 app.addContentTypeParser(['application/gzip','application/octet-stream','text/csv'],{parseAs:'buffer',bodyLimit:PRODUCTION_MAX_BYTES},(_req,body,done)=>done(null,body));
 const options={bodyLimit:PRODUCTION_MAX_BYTES,config:{rateLimit:{max:6,timeWindow:'1 minute'}}};
 const meta=(q:UploadQuery,body:unknown)=>({filename:String(q.filename??'').slice(0,240),kind:String(q.kind??'').slice(0,4),regions:String(q.regions??'').slice(0,200),bytes:Buffer.isBuffer(body)?body.length:0});
 const parse=async(q:UploadQuery,body:unknown)=>{
  if(!Buffer.isBuffer(body))throw new Error('Envía el archivo como application/octet-stream');
  return parseProduction(body,String(q.filename??'').slice(0,240)||'archivo.csv',parseRegions(q.regions),q.kind||undefined);
 };

 app.get('/api/produccion/config',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  return {departments:Object.entries(departments).sort(([a],[b])=>a.localeCompare(b)).map(([code,name])=>({code,name})),defaultRegions:parseRegions(undefined),kinds:productionKinds.map(k=>({kind:k,label:kindLabels[k],totalLabel:totalLabels[k]})),maxBytes:PRODUCTION_MAX_BYTES};
 });

 app.post<{Querystring:UploadQuery}>('/api/produccion/preview',options,async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  try{
   const b=await parse(req.query,req.body);
   const active=await db.query('SELECT region_code,file_sha256=$3 AND parser_version=$4 AS same FROM production_imports WHERE kind=$1 AND period=$2 AND active',[b.kind,b.period+'-01',b.sha256,PRODUCTION_PARSER_VERSION]);
   const s=summarize(b);
   await dataEvent(db,u,'previsualizar_produccion','exitoso',null,{...meta(req.query,req.body),kind:b.kind,period:b.period,regions:s.regions.map(r=>r.code),warnings:b.warnings});
   const mine=active.rows.filter(r=>b.regions.has(r.region_code));
   return {...s,replaces:mine.filter(r=>!r.same).map(r=>r.region_code),alreadyLoaded:mine.filter(r=>r.same).map(r=>r.region_code)};
  }catch(e){
   const message=e instanceof Error?e.message:'Archivo inválido';
   await dataEvent(db,u,'previsualizar_produccion','rechazado',null,{...meta(req.query,req.body),message});
   return reply.code(400).send({message});
  }
 });

 app.post<{Querystring:UploadQuery}>('/api/produccion/import',options,async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  let b:Awaited<ReturnType<typeof parseProduction>>;
  try{b=await parse(req.query,req.body);}catch(e){const message=e instanceof Error?e.message:'Archivo inválido';await dataEvent(db,u,'importar_produccion','rechazado',null,{...meta(req.query,req.body),message});return reply.code(400).send({message});}
  if(req.query.fingerprint!==b.fingerprint)return reply.code(400).send({message:'Primero previsualiza el archivo con la misma región'});
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   const r=await storeProduction(c,b,u.id);
   await c.query("INSERT INTO audit_logs(user_id,action) VALUES($1,'import_produccion')",[u.id]);
   await c.query('INSERT INTO data_events(user_id,actor,source,action,result,details) VALUES($1,$2,$3,$4,$5,$6)',[u.id,u.email,SOURCE,'importar_produccion',r.imports.length?'exitoso':'duplicado',JSON.stringify({...meta(req.query,req.body),kind:b.kind,period:b.period,...r,warnings:b.warnings})]);
   await c.query('COMMIT');
   if(!r.imports.length)return reply.code(409).send({message:'Este archivo ya está cargado para las regiones elegidas',...r});
   return r;
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });

 app.get('/api/produccion/imports',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const {rows}=await db.query(`SELECT i.id,i.kind,to_char(i.period,'YYYY-MM') AS period,i.region_code,i.region,i.rows_read,i.facts,i.total::text,i.ipress_reported,i.ipress_not_reported,i.warnings,i.active,i.created_at,
   f.filename,octet_length(f.original) AS bytes,u.email AS actor
   FROM production_imports i JOIN production_files f ON f.sha256=i.file_sha256 LEFT JOIN users u ON u.id=i.created_by ORDER BY i.period DESC,i.kind,i.region_code,i.created_at DESC LIMIT 1000`);
  return rows;
 });

 app.post<{Params:{id:string};Body:{active:boolean;reason:string}}>('/api/produccion/imports/:id/status',{schema:{body:{type:'object',required:['active','reason'],additionalProperties:false,properties:{active:{type:'boolean'},reason:{type:'string',minLength:3,maxLength:500}}}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  if(!validId(req.params.id))return reply.code(400).send({message:'ID inválido'});
  const c=await db.connect();try{
   await c.query('BEGIN');
   const cur=await c.query('SELECT kind,period,region_code,active FROM production_imports WHERE id=$1 FOR UPDATE',[req.params.id]);
   const i=cur.rows[0];if(!i||i.active===req.body.active){await c.query('ROLLBACK');return reply.code(409).send({message:'Corte inexistente o sin cambios'});}
   // Restaurar desactiva el corte activo del mismo tipo, mes y región: nunca hay dos.
   if(req.body.active)await c.query('UPDATE production_imports SET active=false WHERE kind=$1 AND period=$2 AND region_code=$3 AND active',[i.kind,i.period,i.region_code]);
   await c.query('UPDATE production_imports SET active=$2 WHERE id=$1',[req.params.id,req.body.active]);
   await c.query('INSERT INTO data_events(user_id,actor,source,action,result,details) VALUES($1,$2,$3,$4,$5,$6)',[u.id,u.email,SOURCE,req.body.active?'restaurar_produccion':'desactivar_produccion','exitoso',JSON.stringify({id:req.params.id,reason:req.body.reason})]);
   await c.query('COMMIT');return {ok:true};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });

 // Resumen de una tabla para un rango de meses: totales, ranking de IPRESS, diagnósticos, sexo/edad y cobertura de reporte.
 app.get<{Querystring:{kind?:string;from?:string;to?:string;region?:string;sector?:string;ipress?:string}}>('/api/produccion/resumen',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=req.query,kind=(q.kind??'B2').toUpperCase();
  if(!analysisKinds.some(k=>k===kind))return reply.code(400).send({message:'Tipo inválido'});
  const from=q.from??'',to=q.to??'';
  if(!month.test(from)||!month.test(to)||from>to)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  let region='';try{region=q.region?parseRegions(q.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const params=[kind,from+'-01',to+'-01',region,(q.sector??'').slice(0,80),(q.ipress??'').slice(0,8)];
  const imp="SELECT id FROM production_imports WHERE active AND kind=$1 AND period BETWEEN $2::date AND $3::date AND ($4='' OR region_code=$4)";
  const ip=`SELECT p.import_id,p.ipress_code FROM production_ipress p WHERE p.import_id IN (${imp}) AND ($5='' OR p.sector=$5) AND ($6='' OR p.ipress_code=$6)`;
  const coverage=db.query(`SELECT to_char(i.period,'YYYY-MM') AS period,p.status,count(*)::int AS ipress FROM production_ipress p JOIN production_imports i ON i.id=p.import_id
   WHERE p.import_id IN (${imp}) AND ($5='' OR p.sector=$5) AND ($6='' OR p.ipress_code=$6) GROUP BY 1,2 ORDER BY 1,2`,params);
  const names="(SELECT DISTINCT ON (ipress_code) ipress_code,name,sector,categoria,distrito FROM production_ipress WHERE import_id IN ("+imp+") ORDER BY ipress_code,import_id)";
  if(kind==='E'){
   const base=`FROM production_births b JOIN (${ip}) s ON s.import_id=b.import_id AND s.ipress_code=b.ipress_code`;
   const [tot,rank,period,cov]=await Promise.all([
    db.query(`SELECT b.tipo_parto,sum(partos)::int AS partos,sum(vivos)::int AS vivos,sum(muertos)::int AS muertos ${base} GROUP BY 1 ORDER BY 1`,params),
    db.query(`SELECT b.ipress_code AS code,n.name,n.sector,n.categoria,n.distrito,sum(partos)::int AS total,sum(partos) FILTER(WHERE tipo_parto=2)::int AS cesareas,coalesce(sum(partos) FILTER(WHERE tipo_parto>0),0)::int AS typed ${base} JOIN ${names} n ON n.ipress_code=b.ipress_code GROUP BY 1,2,3,4,5 ORDER BY total DESC LIMIT 500`,params),
    db.query(`SELECT to_char(i.period,'YYYY-MM') AS period,sum(partos)::int AS total ${base} JOIN production_imports i ON i.id=b.import_id GROUP BY 1 ORDER BY 1`,params),
    coverage]);
   return {kind,label:kindLabels.E,from,to,byType:tot.rows,rank:rank.rows,evolution:period.rows,coverage:cov.rows};
  }
  const base=`FROM production_morbidity m JOIN (${ip}) s ON s.import_id=m.import_id AND s.ipress_code=m.ipress_code`;
  const [tot,rank,dx,demo,period,cov]=await Promise.all([
   db.query(`SELECT coalesce(sum(atendidos),0)::text AS total,count(DISTINCT m.ipress_code)::int AS ipress ${base}`,params),
   db.query(`SELECT m.ipress_code AS code,n.name,n.sector,n.categoria,n.distrito,sum(atendidos)::int AS total ${base} JOIN ${names} n ON n.ipress_code=m.ipress_code GROUP BY 1,2,3,4,5 ORDER BY total DESC LIMIT 500`,params),
   db.query(`SELECT m.cie10 AS code,coalesce(mc.name,c.name) AS name,sum(atendidos)::int AS total ${base} LEFT JOIN cie10 c ON c.code=m.cie10 LEFT JOIN master_catalog_rows mc ON mc.kind='cie10' AND mc.match_code=replace(upper(m.cie10),'.','') GROUP BY 1,2 ORDER BY total DESC LIMIT 100`,params),
   db.query(`SELECT sexo,grupo_edad,sum(atendidos)::int AS total ${base} GROUP BY 1,2 ORDER BY 1,2`,params),
   db.query(`SELECT to_char(i.period,'YYYY-MM') AS period,sum(atendidos)::int AS total ${base} JOIN production_imports i ON i.id=m.import_id GROUP BY 1 ORDER BY 1`,params),
   coverage]);
  return {kind,label:kindLabels[kind as 'B2'],from,to,total:tot.rows[0].total,ipress:tot.rows[0].ipress,rank:rank.rows,diagnoses:dx.rows,demography:demo.rows,evolution:period.rows,coverage:cov.rows};
 });

 // Panorama del rango: por tabla y sector, total y estado de reporte. Base para participación de privados en cada servicio.
 app.get<{Querystring:{from?:string;to?:string;region?:string}}>('/api/produccion/panorama',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const {from='',to=''}=req.query;
  if(!month.test(from)||!month.test(to)||from>to)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  let region='';try{region=req.query.region?parseRegions(req.query.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const params=[from+'-01',to+'-01',region];
  const imp="SELECT id,kind,period FROM production_imports WHERE active AND kind IN ('B2','C2','D2','E') AND period BETWEEN $1::date AND $2::date AND ($3='' OR region_code=$3)";
  const [totals,status,periods]=await Promise.all([
   db.query(`WITH imp AS (${imp}),
    t AS (SELECT m.import_id,m.ipress_code,sum(atendidos) AS total FROM production_morbidity m WHERE m.import_id IN (SELECT id FROM imp) GROUP BY 1,2
          UNION ALL SELECT b.import_id,b.ipress_code,sum(partos) FROM production_births b WHERE b.import_id IN (SELECT id FROM imp) GROUP BY 1,2)
    SELECT imp.kind,p.sector,sum(t.total)::bigint::text AS total,count(DISTINCT t.ipress_code)::int AS ipress
    FROM t JOIN imp ON imp.id=t.import_id JOIN production_ipress p ON p.import_id=t.import_id AND p.ipress_code=t.ipress_code GROUP BY 1,2 ORDER BY 1,3 DESC`,params),
   db.query(`WITH imp AS (${imp}) SELECT imp.kind,p.sector,p.status,count(*)::int AS ipress FROM production_ipress p JOIN imp ON imp.id=p.import_id GROUP BY 1,2,3 ORDER BY 1,2,3`,params),
   db.query(`WITH imp AS (${imp}) SELECT kind,array_agg(DISTINCT to_char(period,'YYYY-MM') ORDER BY to_char(period,'YYYY-MM')) AS periods FROM imp GROUP BY 1`,params)]);
  return {from,to,region,totals:totals.rows,status:status.rows,periods:periods.rows};
 });

 // Cruce por IPRESS: producción de las cuatro tablas frente a acreditaciones del mismo rango (corte consolidado sin filtros).
 app.get<{Querystring:{from?:string;to?:string;region?:string;sector?:string}}>('/api/produccion/cruce',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const {from='',to=''}=req.query;
  if(!month.test(from)||!month.test(to)||from>to)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  let region='';try{region=req.query.region?parseRegions(req.query.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const {rows}=await db.query(`WITH imp AS (SELECT id,kind FROM production_imports WHERE active AND kind IN ('B2','C2','D2','E') AND period BETWEEN $1::date AND $2::date AND ($3='' OR region_code=$3)),
   ip AS (SELECT DISTINCT ON (p.ipress_code) p.ipress_code,p.name,p.sector,p.categoria,p.distrito FROM production_ipress p JOIN imp ON imp.id=p.import_id WHERE ($4='' OR p.sector=$4) ORDER BY p.ipress_code,p.import_id),
   st AS (SELECT p.ipress_code,jsonb_object_agg(imp.kind,p.status) AS status FROM production_ipress p JOIN imp ON imp.id=p.import_id GROUP BY 1),
   mo AS (SELECT m.ipress_code,sum(atendidos) FILTER(WHERE imp.kind='B2') AS consultas,sum(atendidos) FILTER(WHERE imp.kind='C2') AS emergencias,sum(atendidos) FILTER(WHERE imp.kind='D2') AS egresos
          FROM production_morbidity m JOIN imp ON imp.id=m.import_id GROUP BY 1),
   bi AS (SELECT b.ipress_code,sum(partos) AS partos,sum(partos) FILTER(WHERE tipo_parto=2) AS cesareas,sum(partos) FILTER(WHERE tipo_parto>0) AS typed FROM production_births b JOIN imp ON imp.id=b.import_id GROUP BY 1),
   ac AS (SELECT ipress_code,sum(acreditaciones) AS acreditaciones FROM accreditation_facts_consolidated
          WHERE kind='mensual' AND filters_key=md5('{}'::jsonb::text) AND periodo BETWEEN $5 AND $6 GROUP BY 1)
   SELECT ip.ipress_code AS code,ip.name,ip.sector,ip.categoria,ip.distrito,st.status,
    mo.consultas::int,mo.emergencias::int,mo.egresos::int,bi.partos::int,bi.cesareas::int,bi.typed::int AS partos_tipados,ac.acreditaciones::text
   FROM ip LEFT JOIN st USING(ipress_code) LEFT JOIN mo USING(ipress_code) LEFT JOIN bi USING(ipress_code) LEFT JOIN ac USING(ipress_code)
   ORDER BY coalesce(mo.consultas,0)+coalesce(mo.emergencias,0) DESC,ip.name LIMIT 2000`,[from+'-01',to+'-01',region,(req.query.sector??'').slice(0,80),from,to]);
  const ac=await db.query("SELECT count(DISTINCT periodo)::int AS months FROM accreditation_facts_consolidated WHERE kind='mensual' AND filters_key=md5('{}'::jsonb::text) AND periodo BETWEEN $1 AND $2",[from,to]);
  return {from,to,region,accreditationMonths:ac.rows[0].months,rows};
 });
}
