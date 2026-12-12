import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth} from './data-center.js';
import {parseRegions} from './production-parser.js';
import {chapters,chapterSql} from './morbidity-routes.js';

const month=/^20\d{2}-(0[1-9]|1[0-2])$/;

// Indicadores de capacidad de D1. Cada cociente usa solo filas con numerador y denominador informados
// (NE_000x llega como NULL y queda fuera: nunca cuenta como cero).
const both=(a:string,b:string)=>`h.${a} IS NOT NULL AND h.${b}>0`;
const hosp=`sum(h.egresos)::int AS egresos,sum(h.camas)::int AS camas,
 round(100*sum(h.pacientes_cama) FILTER(WHERE ${both('pacientes_cama','dias_cama_disponible')})::numeric/nullif(sum(h.dias_cama_disponible) FILTER(WHERE ${both('pacientes_cama','dias_cama_disponible')}),0),1)::float AS ocupacion,
 round(sum(h.estancias) FILTER(WHERE ${both('estancias','egresos')})::numeric/nullif(sum(h.egresos) FILTER(WHERE ${both('estancias','egresos')}),0),1)::float AS permanencia,
 sum(h.dias_cama_disponible-h.pacientes_cama) FILTER(WHERE h.dias_cama_disponible IS NOT NULL AND h.pacientes_cama IS NOT NULL)::int AS libres`;
/** Sector de SUSALUD en cuatro grupos de mercado. */
export const sectorGroup=(col:string)=>`CASE WHEN ${col}='PRIVADO' THEN 'privado' WHEN ${col} ILIKE '%ESSALUD%' THEN 'essalud'
 WHEN ${col} ILIKE '%GOBIERNO REGIONAL%' OR ${col} ILIKE '%MINSA%' OR ${col} ILIKE '%MINISTERIO%' THEN 'minsa' ELSE 'otros' END`;
/** Ventanas para comparar: los últimos k meses con archivo frente a los k anteriores (k ≤ 3). */
export function windows(months:string[]){const k=Math.min(3,Math.floor(months.length/2));return {recent:k?months.slice(-k):[],previous:k?months.slice(-2*k,-k):[]};}

// Mercado hospitalario (D1 servicios + D2 diagnósticos): cómo evoluciona la región mes a mes, por sector,
// capítulo y diagnóstico. No compara IPRESS entre sí.
export function hospitalEvolutionRoutes(app:FastifyInstance,db:pg.Pool){
 app.get<{Querystring:{from?:string;to?:string;region?:string}}>('/api/produccion/mercado-hospitalario',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=req.query,from=q.from??'',to=q.to??'';
  if(!month.test(from)||!month.test(to)||from>to)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  let region='';try{region=q.region?parseRegions(q.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const params=[from+'-01',to+'-01',region];
  const imp=`WITH imp AS (SELECT id,kind,period FROM production_imports WHERE active AND kind IN ('D1','D2') AND period BETWEEN $1::date AND $2::date AND ($3='' OR region_code=$3))`;
  const per=await db.query(`${imp} SELECT kind,array_agg(to_char(period,'YYYY-MM') ORDER BY period) AS periods FROM imp GROUP BY 1`,params);
  const periods:Record<'D1'|'D2',string[]>={D1:[],D2:[]};for(const r of per.rows)periods[r.kind as 'D1'|'D2']=r.periods;
  const w=windows(periods.D2),p2=[...params,w.recent.map(p=>p+'-01'),w.previous.map(p=>p+'-01')];
  const grp=sectorGroup('p.sector');
  const d1base=`FROM production_hospital_services h JOIN imp ON imp.id=h.import_id AND imp.kind='D1' JOIN production_ipress p ON p.import_id=h.import_id AND p.ipress_code=h.ipress_code`;
  const d2base=`FROM production_morbidity m JOIN imp ON imp.id=m.import_id AND imp.kind='D2' JOIN production_ipress p ON p.import_id=m.import_id AND p.ipress_code=m.ipress_code`;
  const win=`sum(m.atendidos) FILTER(WHERE imp.period=ANY($4::date[]))::int AS recent,sum(m.atendidos) FILTER(WHERE imp.period=ANY($5::date[]))::int AS previous`;
  const [d1,d2,cover,chap,dx,demo]=await Promise.all([
   // Capacidad por mes y sector; sector NULL = región.
   db.query(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,${grp} AS sector,${hosp} ${d1base} GROUP BY GROUPING SETS((imp.period,${grp}),(imp.period)) ORDER BY 1,2`,params),
   db.query(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,${grp} AS sector,sum(m.atendidos)::int AS egresos ${d2base} GROUP BY 1,2 ORDER BY 1,2`,params),
   // IPRESS que reportaron cada mes: una caída de volumen puede ser menos reporte, no menos demanda.
   db.query(`${imp} SELECT imp.kind,to_char(imp.period,'YYYY-MM') AS period,count(*)::int AS listed,count(*) FILTER(WHERE p.status='reporto')::int AS reported
     FROM production_ipress p JOIN imp ON imp.id=p.import_id GROUP BY 1,2 ORDER BY 1,2`,params),
   db.query(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,${chapterSql('m.cie10')} AS code,sum(m.atendidos)::int AS egresos ${d2base} GROUP BY 1,2 ORDER BY 1,2`,params),
   db.query(`${imp},x AS (SELECT m.cie10 AS code,sum(m.atendidos)::int AS total,${win} ${d2base} GROUP BY 1 ORDER BY total DESC LIMIT 300)
    SELECT x.*,coalesce(mc.name,c.name) AS name,${chapterSql('x.code')} AS chapter FROM x LEFT JOIN cie10 c ON c.code=x.code
     LEFT JOIN LATERAL (SELECT name FROM master_catalog_rows WHERE kind='cie10' AND match_code=replace(upper(x.code),'.','') LIMIT 1) mc ON true ORDER BY x.total DESC`,p2),
   db.query(`${imp} SELECT m.grupo_edad,${win} ${d2base} GROUP BY 1 ORDER BY 1`,p2)]);
  return {from,to,region,periods,windows:w,chapterNames:Object.fromEntries(chapters.map(([a,b,l])=>[a===b?a:a+'-'+b,l])),
   d1:d1.rows,d2:d2.rows,coverage:cover.rows,chapters:chap.rows,diagnoses:dx.rows,demography:demo.rows};
 });
}
