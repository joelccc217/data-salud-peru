import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,dataEvent,validId,type Actor} from './data-center.js';
import {allowedUrl,download,susaludLinks} from './susalud-download.js';
import {parseProduction,parseRegions,summarize,departments,kindLabels,totalLabels,productionKinds,type ProductionKind,PRODUCTION_MAX_BYTES,PRODUCTION_PARSER_VERSION} from './production-parser.js';
import {storeProduction} from './production-store.js';
import {chapters,chapterSql} from './morbidity-routes.js';
import {enqueue,getJob,stage,readStaged,dropStaged,validSha} from './production-jobs.js';
import {createHash} from 'node:crypto';

type UploadQuery={filename?:string;kind?:string;regions?:string;fingerprint?:string};
const month=/^20\d{2}-(0[1-9]|1[0-2])$/;
const SOURCE='susalud_produccion';

// Hechos de cada tabla y la cifra que la representa por IPRESS (la misma que usa el total del corte).
// Las cifras NE_000x son NULL: sum() las ignora y una IPRESS sin ninguna cifra queda fuera, nunca en cero.
export const facts:Record<ProductionKind,{table:string;value:string}>={
 B1:{table:'production_outpatient',value:'CASE WHEN atenciones_medicas IS NULL AND atenciones_no_medicas IS NULL THEN NULL ELSE coalesce(atenciones_medicas,0)+coalesce(atenciones_no_medicas,0) END'},
 B2:{table:'production_morbidity',value:'atendidos'},C2:{table:'production_morbidity',value:'atendidos'},D2:{table:'production_morbidity',value:'atendidos'},
 C1:{table:'production_emergency',value:'atenciones'},D1:{table:'production_hospital_services',value:'egresos'},
 E:{table:'production_births',value:'partos'},G:{table:'production_procedures',value:'total'}};
export const factTables=[...new Map(Object.values(facts).map(f=>[f.table,f])).values()];
// Total por import e IPRESS de todas las tablas, para los cortes de la subconsulta "imp".
export const allTotals=factTables.map(f=>`SELECT t.import_id,t.ipress_code,sum(${f.value}) AS total FROM ${f.table} t WHERE t.import_id IN (SELECT id FROM imp) GROUP BY 1,2 HAVING sum(${f.value}) IS NOT NULL`).join(' UNION ALL ');
// Indicadores hospitalarios (D1). Cada cociente usa solo filas con numerador y denominador informados.
export const d1=`sum(h.ingresos)::int AS ingresos,sum(h.egresos)::int AS egresos,sum(h.estancias)::int AS estancias,sum(h.fallecidos)::int AS fallecidos,
 round(sum(h.camas)::numeric/nullif(count(DISTINCT i.period) FILTER(WHERE h.camas IS NOT NULL),0),1)::float AS camas,
 round(100*sum(h.pacientes_cama) FILTER(WHERE h.pacientes_cama IS NOT NULL AND h.dias_cama_disponible>0)::numeric/nullif(sum(h.dias_cama_disponible) FILTER(WHERE h.pacientes_cama IS NOT NULL AND h.dias_cama_disponible>0),0),1)::float AS ocupacion,
 round(sum(h.estancias) FILTER(WHERE h.estancias IS NOT NULL AND h.egresos>0)::numeric/nullif(sum(h.egresos) FILTER(WHERE h.estancias IS NOT NULL AND h.egresos>0),0),1)::float AS permanencia,
 round(100*sum(h.fallecidos) FILTER(WHERE h.fallecidos IS NOT NULL AND h.egresos>0)::numeric/nullif(sum(h.egresos) FILTER(WHERE h.fallecidos IS NOT NULL AND h.egresos>0),0),2)::float AS mortalidad`;
export function productionRoutes(app:FastifyInstance,db:pg.Pool){
 // El archivo viaja como bytes (sin base64) para no triplicar memoria con el .csv.gz nacional.
 app.addContentTypeParser(['application/gzip','application/octet-stream','text/csv'],{parseAs:'buffer',bodyLimit:PRODUCTION_MAX_BYTES},(_req,body,done)=>done(null,body));
 // La cola procesa de a uno: el límite solo frena abusos, no las cargas de varios archivos.
 const options={bodyLimit:PRODUCTION_MAX_BYTES,config:{rateLimit:{max:40,timeWindow:'1 minute'}}};
 const meta=(q:UploadQuery,body:unknown)=>({filename:String(q.filename??'').slice(0,240),kind:String(q.kind??'').slice(0,4),regions:String(q.regions??'').slice(0,200),bytes:Buffer.isBuffer(body)?body.length:0});
 const parse=async(q:UploadQuery,body:unknown)=>{
  if(!Buffer.isBuffer(body))throw new Error('Envía el archivo como application/octet-stream');
  return parseProduction(body,String(q.filename??'').slice(0,240)||'archivo.csv',parseRegions(q.regions),q.kind||undefined);
 };

 // Previsualiza un archivo ya guardado en disco (subido o descargado de SUSALUD). Si falla, se descarta.
 const previewStaged=async(u:Actor,q:UploadQuery,sha:string,bytes:number,source?:string)=>{
  const m={filename:String(q.filename??'').slice(0,240),kind:String(q.kind??'').slice(0,4),regions:String(q.regions??'').slice(0,200),bytes,...(source?{source}:{})};
  try{
   const b=await parse(q,await readStaged(sha));
   const active=await db.query('SELECT region_code,file_sha256=$3 AND parser_version=$4 AS same FROM production_imports WHERE kind=$1 AND period=$2 AND active',[b.kind,b.period+'-01',b.sha256,PRODUCTION_PARSER_VERSION]);
   const s=summarize(b);
   await dataEvent(db,u,'previsualizar_produccion','exitoso',null,{...m,kind:b.kind,period:b.period,regions:s.regions.map(r=>r.code),warnings:b.warnings});
   const mine=active.rows.filter(r=>b.regions.has(r.region_code));
   return {...s,staged:sha,replaces:mine.filter(r=>!r.same).map(r=>r.region_code),alreadyLoaded:mine.filter(r=>r.same).map(r=>r.region_code)};
  }catch(e){
   await dropStaged(sha);
   await dataEvent(db,u,'previsualizar_produccion','rechazado',null,{...m,message:e instanceof Error?e.message:'Archivo inválido'});
   throw e;
  }
 };

 // Enlaces de SUSALUD para las tablas y meses que faltan (los arma con el prefijo de nombre de cada tabla).
 app.post<{Body:{items:{kind:string;period:string}[]}}>('/api/produccion/susalud/enlaces',{schema:{body:{type:'object',required:['items'],additionalProperties:false,properties:{items:{type:'array',maxItems:200,items:{type:'object',required:['kind','period'],additionalProperties:false,properties:{kind:{type:'string',maxLength:2},period:{type:'string',maxLength:7}}}}}}}},async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  return susaludLinks(db,req.body.items);
 });

 // Descarga de SUSALUD en el servidor y previsualiza: mismo trabajo en cola que un archivo subido.
 app.post<{Querystring:UploadQuery&{url?:string}}>('/api/produccion/preview-url',{config:{rateLimit:{max:60,timeWindow:'1 minute'}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const q={...req.query};
  try{allowedUrl(String(q.url??''));parseRegions(q.regions);}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const job=enqueue(u.id,'preview',String(q.url),async()=>{
   const d=await download(String(q.url));
   const sha=createHash('sha256').update(d.buf).digest('hex');
   await stage(sha,d.buf);
   return {...await previewStaged(u,{...q,filename:d.filename},sha,d.buf.length,d.source),filename:d.filename};
  });
  return reply.code(202).send({job:job.id});
 });

 app.get('/api/produccion/config',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  return {departments:Object.entries(departments).sort(([a],[b])=>a.localeCompare(b)).map(([code,name])=>({code,name})),defaultRegions:parseRegions(undefined),kinds:productionKinds.map(k=>({kind:k,label:kindLabels[k],totalLabel:totalLabels[k]})),maxBytes:PRODUCTION_MAX_BYTES};
 });

 // Previsualizar e importar se encolan (de a uno, en segundo plano) y responden 202 con el trabajo; el navegador lo consulta
 // en /api/produccion/jobs/:id. El archivo previsualizado queda en disco: importar no lo vuelve a subir.
 app.post<{Querystring:UploadQuery}>('/api/produccion/preview',options,async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  if(!Buffer.isBuffer(req.body)||!req.body.length)return reply.code(400).send({message:'Envía el archivo como application/octet-stream'});
  try{parseRegions(req.query.regions);}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const q={...req.query},body=req.body,sha=createHash('sha256').update(body).digest('hex');
  await stage(sha,body);
  const job=enqueue(u.id,'preview',String(q.filename??''),()=>previewStaged(u,q,sha,body.length));
  return reply.code(202).send({job:job.id});
 });

 app.post<{Querystring:UploadQuery&{staged?:string}}>('/api/produccion/import',options,async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const q={...req.query};
  if(!validSha(q.staged))return reply.code(400).send({message:'Primero previsualiza el archivo'});
  const job=enqueue(u.id,'import',String(q.filename??''),async()=>{
   const original=await readStaged(q.staged!);
   let b:Awaited<ReturnType<typeof parseProduction>>;
   try{b=await parse(q,original);}catch(e){await dataEvent(db,u,'importar_produccion','rechazado',null,{...meta(q,original),message:e instanceof Error?e.message:'Archivo inválido'});throw e;}
   if(q.fingerprint!==b.fingerprint)throw new Error('Primero previsualiza el archivo con la misma región');
   const c=await db.connect();let r:Awaited<ReturnType<typeof storeProduction>>;
   try{
    await c.query('BEGIN');
    r=await storeProduction(c,b,u.id);
    await c.query("INSERT INTO audit_logs(user_id,action) VALUES($1,'import_produccion')",[u.id]);
    await c.query('INSERT INTO data_events(user_id,actor,source,action,result,details) VALUES($1,$2,$3,$4,$5,$6)',[u.id,u.email,SOURCE,'importar_produccion',r.imports.length?'exitoso':'duplicado',JSON.stringify({...meta(q,original),kind:b.kind,period:b.period,...r,warnings:b.warnings})]);
    await c.query('COMMIT');
   }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
   await dropStaged(q.staged!);
   return {kind:b.kind,period:b.period,...r};
  });
  return reply.code(202).send({job:job.id});
 });

 app.get<{Params:{id:string}}>('/api/produccion/jobs/:id',async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const j=getJob(req.params.id,u.id);
  return j??reply.code(404).send({message:'El trabajo ya no existe (el servidor se reinició o expiró). Vuelve a elegir el archivo.'});
 });

 // Mi IPRESS (organización): la marca la vista estratégica. El nombre oficial sale de la producción cargada.
 const mine=async()=>{
  const {rows}=await db.query(`SELECT m.ipress_code AS code,m.label,(SELECT p.name FROM production_ipress p JOIN production_imports i ON i.id=p.import_id WHERE p.ipress_code=m.ipress_code ORDER BY i.period DESC LIMIT 1) AS name,m.updated_at FROM my_ipress m`);
  return rows[0]??null;
 };
 app.get('/api/produccion/mi-ipress',async(req,reply)=>{if(!await dataAuth(db,req,reply))return;return {ipress:await mine()};});
 app.put<{Body:{code:string;label:string}}>('/api/produccion/mi-ipress',{schema:{body:{type:'object',required:['code','label'],additionalProperties:false,properties:{code:{type:'string',pattern:'^[0-9]{8}$'},label:{type:'string',minLength:1,maxLength:80}}}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  await db.query(`INSERT INTO my_ipress(id,ipress_code,label,updated_by) VALUES(true,$1,$2,$3) ON CONFLICT(id) DO UPDATE SET ipress_code=$1,label=$2,updated_by=$3,updated_at=now()`,[req.body.code,req.body.label.trim(),u.id]);
  await dataEvent(db,u,'mi_ipress','exitoso',null,{code:req.body.code,label:req.body.label.trim()});
  return {ipress:await mine()};
 });

 app.get('/api/produccion/imports',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const {rows}=await db.query(`SELECT i.id,i.kind,to_char(i.period,'YYYY-MM') AS period,i.region_code,i.region,i.rows_read,i.facts,i.total::text,i.ipress_reported,i.ipress_not_reported,i.warnings,i.active,i.created_at,
   f.filename,octet_length(f.original) AS bytes,u.email AS actor
   FROM production_imports i JOIN production_files f ON f.sha256=i.file_sha256 LEFT JOIN users u ON u.id=i.created_by ORDER BY i.period DESC,i.kind,i.region_code,i.created_at DESC LIMIT 1000`);
  return rows;
 });

 // Cortes activos de un año (todas las regiones) para la matriz de avance tabla × mes, y el último mes cargado en cualquier año.
 app.get<{Querystring:{year?:string}}>('/api/produccion/cobertura',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const year=Number(req.query.year);if(!Number.isInteger(year)||year<2000||year>2099)return reply.code(400).send({message:'Año inválido'});
  const [cells,latest]=await Promise.all([
   db.query(`SELECT kind,to_char(period,'YYYY-MM') AS period,region_code,total::text,ipress_reported,ipress_not_reported FROM production_imports WHERE active AND period>=make_date($1,1,1) AND period<make_date($1+1,1,1) ORDER BY period,kind,region_code`,[year]),
   db.query(`SELECT to_char(max(period),'YYYY-MM') AS latest,array_agg(DISTINCT extract(year FROM period)::int) AS years FROM production_imports WHERE active`)]);
  return {year,latest:latest.rows[0]?.latest??null,years:latest.rows[0]?.years??[],cells:cells.rows};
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

 const range=(q:{from?:string;to?:string})=>{const from=q.from??'',to=q.to??'';return month.test(from)&&month.test(to)&&from<=to?{from,to}:null;};

 // Resumen de una tabla para un rango de meses: totales, ranking de IPRESS, detalle propio de la tabla, sexo/edad y cobertura de reporte.
 app.get<{Querystring:{kind?:string;from?:string;to?:string;region?:string;sector?:string;ipress?:string}}>('/api/produccion/resumen',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=req.query,kind=(q.kind??'B2').toUpperCase() as ProductionKind;
  if(!productionKinds.some(k=>k===kind))return reply.code(400).send({message:'Tipo inválido'});
  const r=range(q);if(!r)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  const {from,to}=r;
  let region='';try{region=q.region?parseRegions(q.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const params=[kind,from+'-01',to+'-01',region,(q.sector??'').slice(0,80),(q.ipress??'').slice(0,8)];
  const imp="SELECT id FROM production_imports WHERE active AND kind=$1 AND period BETWEEN $2::date AND $3::date AND ($4='' OR region_code=$4)";
  const ip=`SELECT p.import_id,p.ipress_code FROM production_ipress p WHERE p.import_id IN (${imp}) AND ($5='' OR p.sector=$5) AND ($6='' OR p.ipress_code=$6)`;
  const coverage=db.query(`SELECT to_char(i.period,'YYYY-MM') AS period,p.status,count(*)::int AS ipress FROM production_ipress p JOIN production_imports i ON i.id=p.import_id
   WHERE p.import_id IN (${imp}) AND ($5='' OR p.sector=$5) AND ($6='' OR p.ipress_code=$6) GROUP BY 1,2 ORDER BY 1,2`,params);
  const names="(SELECT DISTINCT ON (ipress_code) ipress_code,name,sector,categoria,distrito FROM production_ipress WHERE import_id IN ("+imp+") ORDER BY ipress_code,import_id)";
  const f=facts[kind];
  const base=(alias:string)=>`FROM ${f.table} ${alias} JOIN (${ip}) s ON s.import_id=${alias}.import_id AND s.ipress_code=${alias}.ipress_code JOIN production_imports i ON i.id=${alias}.import_id`;
  const value=(alias:string)=>f.value.replace(/\b(atenciones_medicas|atenciones_no_medicas|atenciones|atendidos|egresos|partos|total)\b/g,alias+'.$1');
  const evolution=db.query(`SELECT to_char(i.period,'YYYY-MM') AS period,sum(${value('t')})::int AS total ${base('t')} GROUP BY 1 HAVING sum(${value('t')}) IS NOT NULL ORDER BY 1`,params);
  const label=kindLabels[kind];
  if(kind==='E'){
   const b=`FROM production_births b JOIN (${ip}) s ON s.import_id=b.import_id AND s.ipress_code=b.ipress_code`;
   const [tot,rank,period,cov]=await Promise.all([
    db.query(`SELECT b.tipo_parto,sum(partos)::int AS partos,sum(vivos)::int AS vivos,sum(muertos)::int AS muertos ${b} GROUP BY 1 ORDER BY 1`,params),
    db.query(`SELECT b.ipress_code AS code,n.name,n.sector,n.categoria,n.distrito,sum(partos)::int AS total,sum(partos) FILTER(WHERE tipo_parto=2)::int AS cesareas,coalesce(sum(partos) FILTER(WHERE tipo_parto>0),0)::int AS typed ${b} JOIN ${names} n ON n.ipress_code=b.ipress_code GROUP BY 1,2,3,4,5 ORDER BY total DESC LIMIT 500`,params),
    evolution,coverage]);
   return {kind,label,from,to,byType:tot.rows,rank:rank.rows,evolution:period.rows,coverage:cov.rows};
  }
  const totalQ=db.query(`SELECT sum(${value('t')})::text AS total,count(DISTINCT t.ipress_code) FILTER(WHERE ${value('t')} IS NOT NULL)::int AS ipress ${base('t')}`,params);
  if(kind==='B1'||kind==='C1'){
   const extra=kind==='B1'?'sum(t.atenciones_medicas)::int AS medicas,sum(t.atenciones_no_medicas)::int AS no_medicas,sum(t.personas)::int AS personas'
    :'sum(t.atenciones)::int AS atenciones,sum(t.atendidos)::int AS personas';
   const [tot,metrics,rank,demo,period,cov]=await Promise.all([totalQ,
    db.query(`SELECT ${extra} ${base('t')}`,params),
    db.query(`SELECT t.ipress_code AS code,n.name,n.sector,n.categoria,n.distrito,sum(${value('t')})::int AS total,sum(t.${kind==='B1'?'personas':'atendidos'})::int AS personas ${base('t')} JOIN ${names} n ON n.ipress_code=t.ipress_code GROUP BY 1,2,3,4,5 HAVING sum(${value('t')}) IS NOT NULL ORDER BY total DESC LIMIT 500`,params),
    db.query(`SELECT t.sexo,t.grupo_edad,sum(${value('t')})::int AS total,sum(t.${kind==='B1'?'personas':'atendidos'})::int AS personas ${base('t')} GROUP BY 1,2 ORDER BY 1,2`,params),
    evolution,coverage]);
   return {kind,label,from,to,total:tot.rows[0].total,ipress:tot.rows[0].ipress,metrics:metrics.rows[0],rank:rank.rows,demography:demo.rows,evolution:period.rows,coverage:cov.rows};
  }
  if(kind==='D1'){
   const [tot,all,rank,svc,period,cov]=await Promise.all([totalQ,
    db.query(`SELECT ${d1} ${base('h')}`,params),
    db.query(`SELECT h.ipress_code AS code,n.name,n.sector,n.categoria,n.distrito,sum(h.egresos)::int AS total,${d1} ${base('h')} JOIN ${names} n ON n.ipress_code=h.ipress_code GROUP BY 1,2,3,4,5 ORDER BY total DESC NULLS LAST LIMIT 500`,params),
    db.query(`SELECT h.servicio AS code,coalesce(hs.name,h.servicio) AS name,count(DISTINCT h.ipress_code)::int AS ipress,${d1} ${base('h')} LEFT JOIN health_services hs ON hs.code=h.servicio GROUP BY 1,2 ORDER BY egresos DESC NULLS LAST LIMIT 100`,params),
    evolution,coverage]);
   return {kind,label,from,to,total:tot.rows[0].total,ipress:tot.rows[0].ipress,hospital:all.rows[0],rank:rank.rows,services:svc.rows,evolution:period.rows,coverage:cov.rows};
  }
  if(kind==='G'){
   const [tot,rank,proc,svc,period,cov]=await Promise.all([totalQ,
    db.query(`SELECT t.ipress_code AS code,n.name,n.sector,n.categoria,n.distrito,sum(t.total)::int AS total,count(DISTINCT t.procedimiento)::int AS procedimientos ${base('t')} JOIN ${names} n ON n.ipress_code=t.ipress_code GROUP BY 1,2,3,4,5 HAVING sum(t.total) IS NOT NULL ORDER BY total DESC LIMIT 500`,params),
    db.query(`SELECT t.procedimiento AS code,pr.name,sum(t.total)::int AS total,count(DISTINCT t.ipress_code)::int AS ipress ${base('t')} LEFT JOIN procedures pr ON pr.code=t.procedimiento GROUP BY 1,2 HAVING sum(t.total) IS NOT NULL ORDER BY total DESC LIMIT 100`,params),
    db.query(`SELECT t.servicio AS code,coalesce(hs.name,t.servicio) AS name,sum(t.total)::int AS total,count(DISTINCT t.procedimiento)::int AS procedimientos ${base('t')} LEFT JOIN health_services hs ON hs.code=t.servicio GROUP BY 1,2 HAVING sum(t.total) IS NOT NULL ORDER BY total DESC LIMIT 100`,params),
    evolution,coverage]);
   return {kind,label,from,to,total:tot.rows[0].total,ipress:tot.rows[0].ipress,rank:rank.rows,procedures:proc.rows,services:svc.rows,evolution:period.rows,coverage:cov.rows};
  }
  const [tot,rank,dx,demo,period,cov,chap]=await Promise.all([totalQ,
   db.query(`SELECT m.ipress_code AS code,n.name,n.sector,n.categoria,n.distrito,sum(atendidos)::int AS total ${base('m')} JOIN ${names} n ON n.ipress_code=m.ipress_code GROUP BY 1,2,3,4,5 ORDER BY total DESC LIMIT 500`,params),
   db.query(`SELECT m.cie10 AS code,coalesce(mc.name,c.name) AS name,sum(atendidos)::int AS total ${base('m')} LEFT JOIN cie10 c ON c.code=m.cie10 LEFT JOIN master_catalog_rows mc ON mc.kind='cie10' AND mc.match_code=replace(upper(m.cie10),'.','') GROUP BY 1,2 ORDER BY total DESC LIMIT 100`,params),
   db.query(`SELECT sexo,grupo_edad,sum(atendidos)::int AS total ${base('m')} GROUP BY 1,2 ORDER BY 1,2`,params),
   evolution,coverage,
   // Capítulos sobre todos los códigos (no solo los 100 principales) y cuántos códigos distintos hay.
   db.query(`SELECT ${chapterSql('m.cie10')} AS code,sum(atendidos)::int AS total,count(DISTINCT m.cie10)::int AS codes ${base('m')} GROUP BY 1 ORDER BY total DESC`,params)]);
  const chapterNames=new Map(chapters.map(([a,b,l])=>[a===b?a:a+'-'+b,l]));
  return {kind,label,from,to,total:tot.rows[0].total,ipress:tot.rows[0].ipress,rank:rank.rows,diagnoses:dx.rows,diagnosisCodes:chap.rows.reduce((a,r)=>a+r.codes,0),
   chapters:chap.rows.map(r=>({...r,name:chapterNames.get(r.code)??'Código fuera de CIE-10'})),demography:demo.rows,evolution:period.rows,coverage:cov.rows};
 });

 // Panorama del rango: por tabla y sector, total y estado de reporte. Base para participación de privados en cada servicio.
 app.get<{Querystring:{from?:string;to?:string;region?:string}}>('/api/produccion/panorama',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const r=range(req.query);if(!r)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  const {from,to}=r;
  let region='';try{region=req.query.region?parseRegions(req.query.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const params=[from+'-01',to+'-01',region];
  const imp="SELECT id,kind,period FROM production_imports WHERE active AND period BETWEEN $1::date AND $2::date AND ($3='' OR region_code=$3)";
  const [totals,status,periods]=await Promise.all([
   db.query(`WITH imp AS (${imp}),t AS (${allTotals})
    SELECT imp.kind,p.sector,sum(t.total)::bigint::text AS total,count(DISTINCT t.ipress_code)::int AS ipress
    FROM t JOIN imp ON imp.id=t.import_id JOIN production_ipress p ON p.import_id=t.import_id AND p.ipress_code=t.ipress_code GROUP BY 1,2 ORDER BY 1,3 DESC`,params),
   // IPRESS distintas (no IPRESS × mes): listadas en algún archivo del rango y con reporte en al menos un mes. sector NULL = todos.
   db.query(`WITH imp AS (${imp}) SELECT imp.kind,p.sector,count(DISTINCT p.ipress_code)::int AS listed,count(DISTINCT p.ipress_code) FILTER(WHERE p.status='reporto')::int AS reported
    FROM production_ipress p JOIN imp ON imp.id=p.import_id GROUP BY GROUPING SETS((1,2),(1)) ORDER BY 1,2`,params),
   db.query(`WITH imp AS (${imp}) SELECT kind,array_agg(DISTINCT to_char(period,'YYYY-MM') ORDER BY to_char(period,'YYYY-MM')) AS periods FROM imp GROUP BY 1`,params)]);
  return {from,to,region,totals:totals.rows,status:status.rows,periods:periods.rows};
 });

 // Cruce por IPRESS: producción de todas las tablas frente a acreditaciones del mismo rango (corte consolidado sin filtros).
 // values: total por tabla (misma cifra que el panorama); camas: promedio mensual D1.
 app.get<{Querystring:{from?:string;to?:string;region?:string;sector?:string}}>('/api/produccion/cruce',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const r=range(req.query);if(!r)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  const {from,to}=r;
  let region='';try{region=req.query.region?parseRegions(req.query.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const {rows}=await db.query(`WITH imp AS (SELECT id,kind,period FROM production_imports WHERE active AND period BETWEEN $1::date AND $2::date AND ($3='' OR region_code=$3)),
   ip AS (SELECT DISTINCT ON (p.ipress_code) p.ipress_code,p.name,p.sector,p.categoria,p.distrito FROM production_ipress p JOIN imp ON imp.id=p.import_id WHERE ($4='' OR p.sector=$4) ORDER BY p.ipress_code,p.import_id),
   -- Estado por tabla en el rango: "reporto" si reportó algún mes; months = [meses con reporte, meses listada].
   sk AS (SELECT p.ipress_code,imp.kind,CASE WHEN bool_or(p.status='reporto') THEN 'reporto' ELSE max(p.status) END AS status,
     count(*) FILTER(WHERE p.status='reporto')::int AS reported,count(*)::int AS listed FROM production_ipress p JOIN imp ON imp.id=p.import_id GROUP BY 1,2),
   st AS (SELECT ipress_code,jsonb_object_agg(kind,status) AS status,jsonb_object_agg(kind,jsonb_build_array(reported,listed)) AS months FROM sk GROUP BY 1),
   t AS (${allTotals}),
   va AS (SELECT ipress_code,jsonb_object_agg(kind,total) AS vals FROM (SELECT t.ipress_code,imp.kind,sum(t.total)::bigint AS total FROM t JOIN imp ON imp.id=t.import_id GROUP BY 1,2) x GROUP BY 1),
   bi AS (SELECT b.ipress_code,sum(partos) FILTER(WHERE tipo_parto=2) AS cesareas,sum(partos) FILTER(WHERE tipo_parto>0) AS typed FROM production_births b JOIN imp ON imp.id=b.import_id GROUP BY 1),
   ca AS (SELECT h.ipress_code,round(sum(h.camas)::numeric/nullif(count(DISTINCT imp.period) FILTER(WHERE h.camas IS NOT NULL),0),1)::float AS camas FROM production_hospital_services h JOIN imp ON imp.id=h.import_id GROUP BY 1),
   ac AS (SELECT ipress_code,sum(acreditaciones) AS acreditaciones FROM accreditation_facts_consolidated
          WHERE kind='mensual' AND filters_key=md5('{}'::jsonb::text) AND periodo BETWEEN $5 AND $6 GROUP BY 1)
   SELECT ip.ipress_code AS code,ip.name,ip.sector,ip.categoria,ip.distrito,coalesce(st.status,'{}'::jsonb) AS status,coalesce(st.months,'{}'::jsonb) AS months,coalesce(va.vals,'{}'::jsonb) AS "values",
    bi.cesareas::int,bi.typed::int AS partos_tipados,ca.camas,ac.acreditaciones::text
   FROM ip LEFT JOIN st USING(ipress_code) LEFT JOIN va USING(ipress_code) LEFT JOIN bi USING(ipress_code) LEFT JOIN ca USING(ipress_code) LEFT JOIN ac USING(ipress_code)
   ORDER BY coalesce((va.vals->>'B1')::bigint,(va.vals->>'B2')::bigint,0)+coalesce((va.vals->>'C1')::bigint,(va.vals->>'C2')::bigint,0) DESC,ip.name LIMIT 2000`,[from+'-01',to+'-01',region,(req.query.sector??'').slice(0,80),from,to]);
  const ac=await db.query("SELECT count(DISTINCT periodo)::int AS months FROM accreditation_facts_consolidated WHERE kind='mensual' AND filters_key=md5('{}'::jsonb::text) AND periodo BETWEEN $1 AND $2",[from,to]);
  return {from,to,region,accreditationMonths:ac.rows[0].months,rows};
 });
}
