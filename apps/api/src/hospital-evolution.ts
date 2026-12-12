import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth} from './data-center.js';
import {parseRegions} from './production-parser.js';
import {chapters,chapterSql} from './morbidity-routes.js';

const month=/^20\d{2}-(0[1-9]|1[0-2])$/;

// Indicadores de capacidad de D1 por grupo. Cada cociente usa solo filas con numerador y denominador informados
// (NE_000x llega como NULL y queda fuera: nunca cuenta como cero).
const both=(a:string,b:string)=>`h.${a} IS NOT NULL AND h.${b}>0`;
const hosp=`sum(h.ingresos)::int AS ingresos,sum(h.egresos)::int AS egresos,sum(h.camas)::int AS camas,sum(h.fallecidos)::int AS fallecidos,
 round(100*sum(h.pacientes_cama) FILTER(WHERE ${both('pacientes_cama','dias_cama_disponible')})::numeric/nullif(sum(h.dias_cama_disponible) FILTER(WHERE ${both('pacientes_cama','dias_cama_disponible')}),0),1)::float AS ocupacion,
 round(sum(h.estancias) FILTER(WHERE ${both('estancias','egresos')})::numeric/nullif(sum(h.egresos) FILTER(WHERE ${both('estancias','egresos')}),0),1)::float AS permanencia,
 round(100*sum(h.fallecidos) FILTER(WHERE ${both('fallecidos','egresos')})::numeric/nullif(sum(h.egresos) FILTER(WHERE ${both('fallecidos','egresos')}),0),2)::float AS mortalidad,
 round(sum(h.egresos) FILTER(WHERE ${both('egresos','camas')})::numeric/nullif(sum(h.camas) FILTER(WHERE ${both('egresos','camas')}),0),2)::float AS rotacion,
 round(sum(h.dias_cama_disponible-h.pacientes_cama) FILTER(WHERE h.dias_cama_disponible IS NOT NULL AND h.pacientes_cama IS NOT NULL AND h.egresos>0)::numeric
  /nullif(sum(h.egresos) FILTER(WHERE h.dias_cama_disponible IS NOT NULL AND h.pacientes_cama IS NOT NULL AND h.egresos>0),0),1)::float AS intervalo,
 sum(h.dias_cama_disponible-h.pacientes_cama) FILTER(WHERE h.dias_cama_disponible IS NOT NULL AND h.pacientes_cama IS NOT NULL)::int AS libres`;

/** Ventanas para comparar tendencias: los últimos k meses usables frente a los k anteriores (k ≤ 3). */
export function windows(months:string[]){const k=Math.min(3,Math.floor(months.length/2));return {recent:k?months.slice(-k):[],previous:k?months.slice(-2*k,-k):[]};}

// Evolución hospitalaria (D1 servicios + D2 diagnósticos) para la vista estratégica: mi IPRESS frente a otros privados,
// sector público y región, mes a mes; mapa de eficiencia por IPRESS; tendencias por capítulo y diagnóstico.
export function hospitalEvolutionRoutes(app:FastifyInstance,db:pg.Pool){
 app.get<{Querystring:{from?:string;to?:string;region?:string;ipress?:string}}>('/api/produccion/evolucion-hospitalaria',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=req.query,from=q.from??'',to=q.to??'';
  if(!month.test(from)||!month.test(to)||from>to)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  let region='';try{region=q.region?parseRegions(q.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  let code=(q.ipress??'').slice(0,8);
  if(!code){const m=await db.query('SELECT ipress_code FROM my_ipress LIMIT 1');code=m.rows[0]?.ipress_code??'';}
  if(code&&!/^\d{8}$/.test(code))return reply.code(400).send({message:'Código IPRESS inválido'});
  const params=[from+'-01',to+'-01',region,code];
  const imp=`WITH imp AS (SELECT id,kind,period FROM production_imports WHERE active AND kind IN ('D1','D2') AND period BETWEEN $1::date AND $2::date AND ($3='' OR region_code=$3))`;
  const [per,status,name]=await Promise.all([
   db.query(`${imp} SELECT kind,array_agg(to_char(period,'YYYY-MM') ORDER BY period) AS periods FROM imp GROUP BY 1`,params.slice(0,3)),
   db.query(`${imp} SELECT imp.kind,to_char(imp.period,'YYYY-MM') AS period,p.status FROM production_ipress p JOIN imp ON imp.id=p.import_id WHERE p.ipress_code=$4 ORDER BY 2`,params),
   db.query(`SELECT name FROM production_ipress p JOIN production_imports i ON i.id=p.import_id WHERE p.ipress_code=$1 ORDER BY i.period DESC LIMIT 1`,[code])]);
  const periods:Record<'D1'|'D2',string[]>={D1:[],D2:[]};for(const r of per.rows)periods[r.kind as 'D1'|'D2']=r.periods;
  const mineStatus:Record<'D1'|'D2',Record<string,string>>={D1:{},D2:{}};for(const r of status.rows)mineStatus[r.kind as 'D1'|'D2'][r.period]=r.status;
  // Las tendencias de D2 usan solo meses en que mi IPRESS reportó (si reportó alguno): así su cuota es comparable entre ventanas.
  const mineD2=periods.D2.filter(p=>mineStatus.D2[p]==='reporto');
  const w=windows(mineD2.length?mineD2:periods.D2),dates=(a:string[])=>a.map(p=>p+'-01');
  const p2=[...params,dates(w.recent),dates(w.previous)];
  const grp=`CASE WHEN h.ipress_code=$4 THEN 'mine' WHEN p.sector='PRIVADO' THEN 'privado' ELSE 'publico' END`;
  const d1base=`FROM production_hospital_services h JOIN imp ON imp.id=h.import_id AND imp.kind='D1' JOIN production_ipress p ON p.import_id=h.import_id AND p.ipress_code=h.ipress_code`;
  const d2base=`FROM production_morbidity m JOIN imp ON imp.id=m.import_id AND imp.kind='D2' JOIN production_ipress p ON p.import_id=m.import_id AND p.ipress_code=m.ipress_code`;
  const win=(cond='')=>`sum(m.atendidos) FILTER(WHERE imp.period=ANY($5::date[])${cond})::int`;
  const prev=(cond='')=>`sum(m.atendidos) FILTER(WHERE imp.period=ANY($6::date[])${cond})::int`;
  const priv=" AND p.sector='PRIVADO'",mine=' AND m.ipress_code=$4';
  const [monthly,ipress,privMonthly,chap,dx,demo]=await Promise.all([
   db.query(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,${grp} AS grp,${hosp} ${d1base} GROUP BY GROUPING SETS((imp.period,${grp}),(imp.period)) ORDER BY 1,2`,params),
   db.query(`${imp} SELECT h.ipress_code AS code,max(p.name) AS name,max(p.sector) AS sector,count(DISTINCT imp.period)::int AS months,
     round(sum(h.camas)::numeric/nullif(count(DISTINCT imp.period) FILTER(WHERE h.camas IS NOT NULL),0),1)::float AS camas_prom,${hosp} ${d1base} GROUP BY 1 ORDER BY egresos DESC NULLS LAST`,params.slice(0,3)),
   db.query(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,h.ipress_code AS code,sum(h.egresos)::int AS egresos,sum(h.camas)::int AS camas ${d1base} WHERE p.sector='PRIVADO' GROUP BY 1,2 ORDER BY 1,2`,params.slice(0,3)),
   db.query(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,${chapterSql('m.cie10')} AS code,sum(m.atendidos)::int AS region,
     sum(m.atendidos) FILTER(WHERE p.sector='PRIVADO')::int AS privado,sum(m.atendidos) FILTER(WHERE m.ipress_code=$4)::int AS mine ${d2base} GROUP BY 1,2 ORDER BY 1,2`,params),
   db.query(`${imp},x AS (SELECT m.cie10 AS code,sum(m.atendidos)::int AS total,${win()} AS recent,${prev()} AS previous,
     sum(m.atendidos) FILTER(WHERE p.sector='PRIVADO')::int AS privado,${win(priv)} AS privado_recent,${prev(priv)} AS privado_previous,
     sum(m.atendidos) FILTER(WHERE m.ipress_code=$4)::int AS mine,${win(mine)} AS mine_recent,${prev(mine)} AS mine_previous
     ${d2base} GROUP BY 1 ORDER BY total DESC LIMIT 300)
    SELECT x.*,coalesce(mc.name,c.name) AS name,${chapterSql('x.code')} AS chapter FROM x LEFT JOIN cie10 c ON c.code=x.code
     LEFT JOIN LATERAL (SELECT name FROM master_catalog_rows WHERE kind='cie10' AND match_code=replace(upper(x.code),'.','') LIMIT 1) mc ON true ORDER BY x.total DESC`,p2),
   db.query(`${imp} SELECT m.sexo,m.grupo_edad,${win()} AS recent,${prev()} AS previous,${win(mine)} AS mine_recent,${prev(mine)} AS mine_previous
     ${d2base} GROUP BY 1,2 ORDER BY 1,2`,p2)]);
  return {from,to,region,mine:code?{code,name:name.rows[0]?.name??null}:null,periods,mineStatus,windows:w,
   chapterNames:Object.fromEntries(chapters.map(([a,b,l])=>[a===b?a:a+'-'+b,l])),
   d1:{monthly:monthly.rows,ipress:ipress.rows,privateMonthly:privMonthly.rows},
   d2:{chapters:chap.rows,diagnoses:dx.rows,demography:demo.rows}};
 });
}
