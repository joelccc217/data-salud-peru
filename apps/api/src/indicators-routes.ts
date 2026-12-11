import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth} from './data-center.js';
import {d1,facts} from './production-routes.js';
import {departments} from './production-parser.js';

const month=/^20\d{2}-(0[1-9]|1[0-2])$/;
const sqlNorm=(x:string)=>`upper(translate(coalesce(${x},''),'ÁÉÍÓÚÜÑáéíóúüñ','AEIOUUNaeiouun'))`;

/**
 * Indicadores cruzados por sector para una región y rango de meses:
 * - camas: oferta y uso hospitalario (D1) para estimar la brecha de camas frente a la demanda;
 * - cobertura: consultas (B1) frente a acreditaciones de las mismas IPRESS (solo las que tienen ambas cifras);
 * - acreditaciones: total regional del corte consolidado sin filtros.
 */
export function indicatorRoutes(app:FastifyInstance,db:pg.Pool){
 app.get<{Querystring:{region?:string;from?:string;to?:string}}>('/api/indicadores',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=req.query,region=q.region??'',from=q.from??'',to=q.to??'';
  if(!departments[region]||!month.test(from)||!month.test(to)||from>to)return reply.code(400).send({message:'Usa region (código de 2 dígitos) y from/to AAAA-MM con un rango válido'});
  const p=[region,from+'-01',to+'-01'];
  const imp="SELECT id,kind,period FROM production_imports WHERE active AND region_code=$1 AND period BETWEEN $2::date AND $3::date";
  const sec=`SELECT DISTINCT ON (p.ipress_code) p.ipress_code,p.sector FROM production_ipress p JOIN imp ON imp.id=p.import_id ORDER BY p.ipress_code,imp.period DESC`;
  const b1=facts.B1.value.replace(/\b(atenciones_medicas|atenciones_no_medicas)\b/g,'o.$1');
  // a,b,c,d: posiciones de región, nombre de región, desde y hasta en cada consulta.
  const ac=(a:number,b:number,c:number,d:number)=>`SELECT f.ipress_code,sum(f.acreditaciones)::bigint AS total FROM accreditation_facts_consolidated f
   WHERE f.kind='mensual' AND f.filters_key=md5('{}'::jsonb::text) AND f.periodo BETWEEN $${c} AND $${d} AND f.ipress_code IN (SELECT code FROM ipress WHERE left(ubigeo,2)=$${a} OR ${sqlNorm('region')}=$${b}) GROUP BY 1 HAVING sum(f.acreditaciones)>0`;
  const pa=[...p,departments[region],from,to];
  const [beds,coverage,accreditation]=await Promise.all([
   db.query(`WITH imp AS (${imp}) SELECT p.sector,count(DISTINCT h.ipress_code)::int AS ipress,${d1},
     sum(h.pacientes_cama) FILTER(WHERE h.dias_cama_disponible>0)::int AS pacientes_dia,sum(h.dias_cama_disponible) FILTER(WHERE h.pacientes_cama IS NOT NULL)::int AS dias_cama
    FROM production_hospital_services h JOIN imp i ON i.id=h.import_id AND i.kind='D1' JOIN production_ipress p ON p.import_id=h.import_id AND p.ipress_code=h.ipress_code
    GROUP BY 1 ORDER BY camas DESC NULLS LAST`,p),
   db.query(`WITH imp AS (${imp}),sec AS (${sec}),
     b AS (SELECT o.ipress_code,sum(${b1})::bigint AS consultas FROM production_outpatient o JOIN imp ON imp.id=o.import_id AND imp.kind='B1' GROUP BY 1 HAVING sum(${b1}) IS NOT NULL),
     a AS (${ac(1,4,5,6)})
    SELECT sec.sector,count(*)::int AS ipress,sum(b.consultas)::text AS consultas,sum(a.total)::text AS acreditaciones
    FROM b JOIN a USING(ipress_code) JOIN sec USING(ipress_code) GROUP BY 1 ORDER BY sum(a.total) DESC`,pa),
   db.query(`WITH a AS (${ac(1,2,3,4)}) SELECT coalesce(sum(total),0)::text AS total,count(*)::int AS ipress,
     (SELECT count(DISTINCT periodo)::int FROM accreditation_facts_consolidated WHERE kind='mensual' AND filters_key=md5('{}'::jsonb::text) AND periodo BETWEEN $3 AND $4) AS months
    FROM a`,[region,departments[region],from,to])]);
  return {region,from,to,beds:beds.rows,coverage:coverage.rows,accreditation:accreditation.rows[0]};
 });
}
