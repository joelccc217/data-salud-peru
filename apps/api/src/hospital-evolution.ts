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

/** Reemplaza @nombre por $n solo para los parámetros que la consulta usa (pg exige que todos los enviados se usen). */
export function named(sql:string,vals:Record<string,unknown>){const order:string[]=[];
 const text=sql.replace(/@([a-z_]+)/g,(_,k:string)=>{if(!(k in vals))throw new Error('Parámetro sin valor: '+k);let i=order.indexOf(k);if(i<0){order.push(k);i=order.length-1;}return '$'+(i+1);});
 return {text,values:order.map(k=>vals[k])};}
const sectorKeys=['privado','minsa','essalud','otros'];

// Mercado hospitalario (D1 servicios + D2 diagnósticos): cómo evoluciona la región mes a mes, por sector,
// capítulo y diagnóstico, con filtros de provincia, sector, categoría, servicio (D1) y capítulo (D2). No compara IPRESS entre sí.
export function hospitalEvolutionRoutes(app:FastifyInstance,db:pg.Pool){
 type Q={from?:string;to?:string;region?:string;provincia?:string;sector?:string;categoria?:string;servicio?:string;capitulo?:string;codigos?:string};
 app.get<{Querystring:Q}>('/api/produccion/mercado-hospitalario',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=req.query,from=q.from??'',to=q.to??'';
  if(!month.test(from)||!month.test(to)||from>to)return reply.code(400).send({message:'Usa from/to AAAA-MM con un rango válido'});
  let region='';try{region=q.region?parseRegions(q.region)[0]:'';}catch(e){return reply.code(400).send({message:(e as Error).message});}
  const sector=sectorKeys.includes(q.sector??'')?q.sector!:'';
  const chapterCodes=chapters.map(([a,b])=>a===b?a:a+'-'+b);
  const f={from:from+'-01',to:to+'-01',region,provincia:(q.provincia??'').slice(0,80),sector,categoria:(q.categoria??'').slice(0,20),
   servicio:/^\d{6}$/.test(q.servicio??'')?q.servicio!:'',capitulo:chapterCodes.includes(q.capitulo??'')?q.capitulo!:''};
  const run=(sql:string,extra:Record<string,unknown>={})=>{const n=named(sql,{...f,...extra});return db.query(n.text,n.values);};
  const imp=`WITH imp AS (SELECT id,kind,period FROM production_imports WHERE active AND kind IN ('D1','D2') AND period BETWEEN @from::date AND @to::date AND (@region='' OR region_code=@region))`;
  const grp=sectorGroup('p.sector');
  const pf=`(@provincia='' OR p.provincia=@provincia) AND (@sector='' OR ${grp}=@sector) AND (@categoria='' OR p.categoria=@categoria)`;
  const d1base=`FROM production_hospital_services h JOIN imp ON imp.id=h.import_id AND imp.kind='D1' JOIN production_ipress p ON p.import_id=h.import_id AND p.ipress_code=h.ipress_code WHERE ${pf} AND (@servicio='' OR h.servicio=@servicio)`;
  const d2base=`FROM production_morbidity m JOIN imp ON imp.id=m.import_id AND imp.kind='D2' JOIN production_ipress p ON p.import_id=m.import_id AND p.ipress_code=m.ipress_code WHERE ${pf} AND (@capitulo='' OR ${chapterSql('m.cie10')}=@capitulo)`;
  // Códigos CIE-10 (o prefijos) de los paquetes del simulador: egresos por mes y sector de cada prefijo.
  const codes=[...new Set((q.codigos??'').toUpperCase().replace(/\./g,'').split(',').map(x=>x.trim()).filter(x=>/^[A-Z][0-9]{1,3}$/.test(x)))].slice(0,60);
  const per=await run(`${imp} SELECT kind,array_agg(to_char(period,'YYYY-MM') ORDER BY period) AS periods FROM imp GROUP BY 1`);
  const periods:Record<'D1'|'D2',string[]>={D1:[],D2:[]};for(const r of per.rows)periods[r.kind as 'D1'|'D2']=r.periods;
  const w=windows(periods.D2),wv={recent:w.recent.map(p=>p+'-01'),previous:w.previous.map(p=>p+'-01')};
  const win=`sum(m.atendidos) FILTER(WHERE imp.period=ANY(@recent::date[]))::int AS recent,sum(m.atendidos) FILTER(WHERE imp.period=ANY(@previous::date[]))::int AS previous`;
  // Para el déficit de camas: pacientes-día y camas de las filas que informan ambos (camas necesarias al 85 % de ocupación).
  const ok='h.pacientes_cama IS NOT NULL AND h.dias_cama_disponible>0 AND h.camas>0';
  const cap=`${hosp},sum(h.pacientes_cama) FILTER(WHERE ${ok})::int AS pacientes_dia,sum(h.camas) FILTER(WHERE ${ok})::int AS camas_con_dato`;
  const pkg=codes.length?run(`${imp},c AS (SELECT unnest(@codes::text[]) AS code)
    SELECT c.code,to_char(imp.period,'YYYY-MM') AS period,${grp} AS sector,sum(m.atendidos)::int AS egresos
    FROM production_morbidity m JOIN imp ON imp.id=m.import_id AND imp.kind='D2' JOIN production_ipress p ON p.import_id=m.import_id AND p.ipress_code=m.ipress_code
    JOIN c ON replace(upper(m.cie10),'.','') LIKE c.code||'%' WHERE ${pf} GROUP BY 1,2,3 ORDER BY 1,2`,{codes}):Promise.resolve({rows:[]});
  const [d1,d2,cover,chap,dx,demo,svc,share,prov,opts,packs]=await Promise.all([
   run(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,${grp} AS sector,${cap} ${d1base} GROUP BY GROUPING SETS((imp.period,${grp}),(imp.period)) ORDER BY 1,2`),
   run(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,${grp} AS sector,sum(m.atendidos)::int AS egresos ${d2base} GROUP BY 1,2 ORDER BY 1,2`),
   // IPRESS que reportaron cada mes: una caída de volumen puede ser menos reporte, no menos demanda.
   run(`${imp} SELECT imp.kind,to_char(imp.period,'YYYY-MM') AS period,count(*)::int AS listed,count(*) FILTER(WHERE p.status='reporto')::int AS reported
     FROM production_ipress p JOIN imp ON imp.id=p.import_id WHERE ${pf} GROUP BY 1,2 ORDER BY 1,2`),
   run(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,${chapterSql('m.cie10')} AS code,sum(m.atendidos)::int AS egresos ${d2base} GROUP BY 1,2 ORDER BY 1,2`),
   run(`${imp},x AS (SELECT m.cie10 AS code,sum(m.atendidos)::int AS total,${win} ${d2base} GROUP BY 1 ORDER BY total DESC LIMIT 300)
    SELECT x.*,coalesce(mc.name,c.name) AS name,${chapterSql('x.code')} AS chapter FROM x LEFT JOIN cie10 c ON c.code=x.code
     LEFT JOIN LATERAL (SELECT name FROM master_catalog_rows WHERE kind='cie10' AND match_code=replace(upper(x.code),'.','') LIMIT 1) mc ON true ORDER BY x.total DESC`,wv),
   run(`${imp} SELECT m.grupo_edad,${win} ${d2base} GROUP BY 1 ORDER BY 1`,wv),
   // Servicios de hospitalización por mes (presión por especialidad).
   run(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,h.servicio AS code,coalesce(max(hs.name),h.servicio) AS name,${cap} ${d1base.replace('WHERE','LEFT JOIN health_services hs ON hs.code=h.servicio WHERE')} GROUP BY 1,2 ORDER BY 1,2`),
   // Egresos por IPRESS y mes (D2) solo para medir concentración (HHI); no se muestran nombres.
   run(`${imp} SELECT to_char(imp.period,'YYYY-MM') AS period,m.ipress_code AS code,sum(m.atendidos)::int AS egresos ${d2base} GROUP BY 1,2`),
   // Provincias: egresos D2 del rango y camas/ocupación D1 del último mes con archivo.
   run(`${imp},e AS (SELECT p.provincia,sum(m.atendidos)::int AS egresos,count(DISTINCT imp.period)::int AS months ${d2base} GROUP BY 1),
     last AS (SELECT max(period) AS period FROM imp WHERE kind='D1'),
     c AS (SELECT p.provincia,${hosp} ${d1base} AND imp.period=(SELECT period FROM last) GROUP BY 1)
     SELECT coalesce(e.provincia,c.provincia) AS provincia,e.egresos,e.months,c.camas,c.ocupacion FROM e FULL JOIN c ON c.provincia=e.provincia ORDER BY e.egresos DESC NULLS LAST`),
   // Valores de los filtros: lo que existe en el rango y la región, sin aplicar los demás filtros.
   run(`${imp} SELECT
     (SELECT array_agg(DISTINCT p.provincia ORDER BY p.provincia) FROM production_ipress p JOIN imp ON imp.id=p.import_id) AS provincias,
     (SELECT array_agg(DISTINCT nullif(p.categoria,'') ORDER BY nullif(p.categoria,'')) FROM production_ipress p JOIN imp ON imp.id=p.import_id WHERE p.categoria<>'') AS categorias,
     (SELECT json_agg(x ORDER BY x.name) FROM (SELECT DISTINCT h.servicio AS code,coalesce(hs.name,h.servicio) AS name FROM production_hospital_services h JOIN imp ON imp.id=h.import_id LEFT JOIN health_services hs ON hs.code=h.servicio) x) AS servicios`),pkg]);
  return {from,to,region,filters:{provincia:f.provincia,sector,categoria:f.categoria,servicio:f.servicio,capitulo:f.capitulo},
   options:{provincias:opts.rows[0].provincias??[],categorias:opts.rows[0].categorias??[],servicios:opts.rows[0].servicios??[]},
   periods,windows:w,chapterNames:Object.fromEntries(chapters.map(([a,b,l])=>[a===b?a:a+'-'+b,l])),
   d1:d1.rows,d2:d2.rows,coverage:cover.rows,chapters:chap.rows,diagnoses:dx.rows,demography:demo.rows,services:svc.rows,ipressShare:share.rows,provinces:prov.rows,packages:packs.rows};
 });
}
