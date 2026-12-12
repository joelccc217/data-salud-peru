import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth} from './data-center.js';
import {allTotals,d1} from './production-routes.js';
import {departments} from './production-parser.js';

const month=/^20\d{2}-(0[1-9]|1[0-2])$/;
const code=/^[0-9]{8}$/;
const norm=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').trim().toUpperCase();
// Misma normalización en SQL para comparar nombres de región sin tildes.
const sqlNorm=(x:string)=>`upper(translate(coalesce(${x},''),'ÁÉÍÓÚÜÑáéíóúüñ','AEIOUUNaeiouun'))`;

/** Ficha por IPRESS: une catálogo, producción SUSALUD (todas las tablas) y acreditaciones por código IPRESS. */
export function ipressRoutes(app:FastifyInstance,db:pg.Pool){
 // Búsqueda por nombre o código en el catálogo unificado (acreditaciones + producción). Primero las de la región dada.
 app.get<{Querystring:{q?:string;region?:string}}>('/api/ipress/buscar',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=norm(String(req.query.q??'')).slice(0,80),region=/^\d{2}$/.test(req.query.region??'')?req.query.region!:'';
  if(q.length<2)return {rows:[]};
  const like='%'+q.replace(/[\\%_]/g,'\\$&')+'%';
  const {rows}=await db.query(`SELECT code,name,categoria,coalesce(sector,ambito) AS sector,distrito,region FROM ipress
   WHERE code=$1 OR ${sqlNorm('name')} LIKE $2 OR code LIKE $2
   ORDER BY code=$1 DESC,(left(ubigeo,2)=$3 OR ${sqlNorm('region')}=$4) DESC,name LIMIT 20`,[q,like,region,departments[region]??'']);
  return {rows};
 });

 app.get<{Params:{code:string};Querystring:{from?:string;to?:string}}>('/api/ipress/:code',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const c=req.params.code;if(!code.test(c))return reply.code(400).send({message:'Código IPRESS inválido (8 dígitos)'});
  const [cat,last]=await Promise.all([
   db.query('SELECT code,name,categoria,ambito,sector,region,provincia,distrito,ubigeo,unidad_ejecutora FROM ipress WHERE code=$1',[c]),
   db.query(`SELECT p.name,p.sector,p.categoria,p.departamento,p.provincia,p.distrito,p.ubigeo,i.region_code FROM production_ipress p JOIN production_imports i ON i.id=p.import_id
    WHERE p.ipress_code=$1 AND i.active ORDER BY i.period DESC,i.created_at DESC LIMIT 1`,[c])]);
  const k=cat.rows[0],p=last.rows[0];
  if(!k&&!p)return reply.code(404).send({message:'IPRESS no encontrada en los datos cargados'});
  const byName=Object.fromEntries(Object.entries(departments).map(([code,name])=>[name,code]));
  const region:string=p?.region_code??(k?.ubigeo?String(k.ubigeo).slice(0,2):byName[norm(k?.region??'')]??'');
  const info={code:c,name:p?.name??k.name,categoria:p?.categoria??k?.categoria??null,sector:p?.sector??k?.sector??null,ambito:k?.ambito??null,
   region,regionName:departments[region]??k?.region??null,provincia:p?.provincia??k?.provincia??null,distrito:p?.distrito??k?.distrito??null,unidadEjecutora:k?.unidad_ejecutora??null};

  // Meses con producción cargada en la región: el rango por defecto es el último mes.
  const periods=(await db.query("SELECT DISTINCT to_char(period,'YYYY-MM') AS m FROM production_imports WHERE active AND region_code=$1 ORDER BY 1",[region])).rows.map(r=>r.m as string);
  let from=req.query.from??'',to=req.query.to??'';
  if(!from&&!to){from=to=periods.at(-1)??'';}
  if((from||to)&&(!month.test(from)||!month.test(to)||from>to))return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  if(!from)return {info,from,to,periods,production:[],loaded:[],competitors:[],monthly:[],hospital:null,births:null,people:{},accreditation:null};

  const pr=[region,from+'-01',to+'-01',c];
  const imp="SELECT id,kind,period FROM production_imports WHERE active AND region_code=$1 AND period BETWEEN $2::date AND $3::date";
  // Totales por tabla e IPRESS en la región; el sector de cada IPRESS es el de su último corte en el rango.
  const ranked=`WITH imp AS (${imp}),t AS (${allTotals}),
   per AS (SELECT imp.kind,t.ipress_code,sum(t.total)::bigint AS total FROM t JOIN imp ON imp.id=t.import_id GROUP BY 1,2),
   sec AS (SELECT DISTINCT ON (p.ipress_code) p.ipress_code,p.sector,p.name FROM production_ipress p JOIN imp ON imp.id=p.import_id ORDER BY p.ipress_code,imp.period DESC),
   r AS (SELECT per.kind,per.ipress_code,sec.name,sec.sector,per.total,
    rank() OVER(PARTITION BY per.kind ORDER BY per.total DESC)::int AS rank,count(*) OVER(PARTITION BY per.kind)::int AS ipress,sum(per.total) OVER(PARTITION BY per.kind)::bigint AS regional,
    rank() OVER(PARTITION BY per.kind,sec.sector ORDER BY per.total DESC)::int AS sector_rank,count(*) OVER(PARTITION BY per.kind,sec.sector)::int AS sector_ipress,sum(per.total) OVER(PARTITION BY per.kind,sec.sector)::bigint AS sector_total
    FROM per JOIN sec USING(ipress_code))`;
  const [own,comp,values,status,loaded,hosp,births,b1,c1]=await Promise.all([
   db.query(`${ranked} SELECT kind,total::text,rank,ipress,regional::text,sector,sector_rank,sector_ipress,sector_total::text FROM r WHERE ipress_code=$4`,pr),
   // Competencia: las 10 primeras del mismo sector en cada tabla, más la propia si está fuera.
   db.query(`${ranked} SELECT kind,ipress_code AS code,name,total::text,sector_rank AS rank FROM r
    WHERE sector IS NOT DISTINCT FROM (SELECT sector FROM sec WHERE ipress_code=$4) AND (sector_rank<=10 OR ipress_code=$4) ORDER BY kind,sector_rank,name`,pr),
   db.query(`WITH imp AS (${imp}),t AS (${allTotals}) SELECT imp.kind,to_char(imp.period,'YYYY-MM') AS period,sum(t.total)::text AS total FROM t JOIN imp ON imp.id=t.import_id WHERE t.ipress_code=$4 GROUP BY 1,2`,pr),
   db.query(`WITH imp AS (${imp}) SELECT imp.kind,to_char(imp.period,'YYYY-MM') AS period,p.status FROM production_ipress p JOIN imp ON imp.id=p.import_id WHERE p.ipress_code=$4`,pr),
   db.query(`WITH imp AS (${imp}) SELECT kind,count(*)::int AS months FROM imp GROUP BY 1`,pr.slice(0,3)),
   db.query(`WITH imp AS (${imp}) SELECT ${d1} FROM production_hospital_services h JOIN imp i ON i.id=h.import_id WHERE h.ipress_code=$4 HAVING count(*)>0`,pr),
   db.query(`WITH imp AS (${imp}) SELECT sum(partos) FILTER(WHERE tipo_parto=2)::int AS cesareas,sum(partos) FILTER(WHERE tipo_parto>0)::int AS typed FROM production_births b JOIN imp ON imp.id=b.import_id WHERE b.ipress_code=$4 HAVING count(*)>0`,pr),
   db.query(`WITH imp AS (${imp}) SELECT sum(personas)::int AS personas FROM production_outpatient o JOIN imp ON imp.id=o.import_id WHERE o.ipress_code=$4 HAVING count(*)>0`,pr),
   db.query(`WITH imp AS (${imp}) SELECT sum(atendidos)::int AS personas FROM production_emergency e JOIN imp ON imp.id=e.import_id WHERE e.ipress_code=$4 HAVING count(*)>0`,pr)]);

  const monthly=new Map<string,{period:string;values:Record<string,string|null>;status:Record<string,string>;acreditaciones:string|null}>();
  const row=(m:string)=>{let r=monthly.get(m);if(!r){r={period:m,values:{},status:{},acreditaciones:null};monthly.set(m,r);}return r;};
  for(const s of status.rows)row(s.period).status[s.kind]=s.status;
  for(const v of values.rows)row(v.period).values[v.kind]=v.total;

  // Acreditaciones (corte consolidado sin filtros): la IPRESS frente a las de su región y, si se conoce, su sector.
  const ac=await db.query(`WITH reg AS (SELECT code,sector FROM ipress WHERE left(ubigeo,2)=$1 OR ${sqlNorm('region')}=$2 OR code=$5),
   a AS (SELECT f.ipress_code,sum(f.acreditaciones)::bigint AS total FROM accreditation_facts_consolidated f JOIN reg ON reg.code=f.ipress_code
    WHERE f.kind='mensual' AND f.filters_key=md5('{}'::jsonb::text) AND f.periodo BETWEEN $3 AND $4 GROUP BY 1 HAVING sum(f.acreditaciones)>0),
   r AS (SELECT a.*,reg.sector,rank() OVER(ORDER BY total DESC)::int AS rank,count(*) OVER()::int AS ipress,sum(total) OVER()::bigint AS regional,
    rank() OVER(PARTITION BY reg.sector ORDER BY total DESC)::int AS sector_rank,count(*) OVER(PARTITION BY reg.sector)::int AS sector_ipress FROM a JOIN reg ON reg.code=a.ipress_code)
   SELECT total::text,rank,ipress,regional::text,sector,sector_rank,sector_ipress FROM r WHERE ipress_code=$5`,[region,departments[region]??'',from,to,c]);
  const [acMonths,acCov]=await Promise.all([
   db.query(`SELECT periodo,sum(acreditaciones)::text AS total FROM accreditation_facts_consolidated WHERE kind='mensual' AND filters_key=md5('{}'::jsonb::text) AND ipress_code=$1 AND periodo BETWEEN $2 AND $3 GROUP BY 1`,[c,from,to]),
   db.query(`SELECT count(DISTINCT periodo)::int AS months FROM accreditation_facts_consolidated WHERE kind='mensual' AND filters_key=md5('{}'::jsonb::text) AND periodo BETWEEN $1 AND $2`,[from,to])]);
  for(const m of acMonths.rows)row(m.periodo).acreditaciones=m.total;

  return {info,from,to,periods,
   production:own.rows,loaded:loaded.rows,competitors:comp.rows,
   monthly:[...monthly.values()].sort((a,b)=>a.period.localeCompare(b.period)),
   hospital:hosp.rows[0]??null,births:births.rows[0]??null,people:{B1:b1.rows[0]?.personas??null,C1:c1.rows[0]?.personas??null},
   accreditation:{months:acCov.rows[0].months,...(ac.rows[0]??{total:null})}};
 });
}
