import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,validId} from './data-center.js';
const groups:Record<string,string>={ipress:"dimensions->>'codigo'",distrito:"dimensions->>'distrito'",categoria:"dimensions->>'categoria'",provincia:"dimensions->>'provincia'",ambito:"dimensions->>'ambito'"};
const labels:Record<string,string>={ipress:"dimensions->>'ipress'",distrito:groups.distrito,categoria:groups.categoria,provincia:groups.provincia,ambito:groups.ambito};
const periods:Record<string,string>={total:"'Total'::text",mes:"dimensions->>'periodo'",dia:"dimensions->>'fecha'",semana:"to_char(date_trunc('week',(dimensions->>'fecha')::date),'YYYY-MM-DD')",trimestre:"substring(dimensions->>'periodo',1,4)||'-T'||(((substring(dimensions->>'periodo',6,2)::int-1)/3)+1)::text"};
export function marketRoutes(app:FastifyInstance,db:pg.Pool){
 app.get<{Params:{id:string}}>('/api/market/:id/financiers',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const id=req.params.id;
  if(!validId(id))return reply.code(400).send({message:'ID inválido'});
  const cut=await db.query('SELECT id,year,region,province,district FROM accreditation_imports WHERE id=$1 AND active',[id]);
  if(!cut.rowCount)return reply.code(404).send({message:'Corte no disponible'});
  const {rows}=await db.query(`SELECT kind,coalesce(nullif(trim(dimensions->>'iafas'),''),'Sin nombre') AS name,
   coalesce(nullif(trim(CASE WHEN kind='producto' THEN dimensions->>'producto' ELSE dimensions->>'subcobertura' END),''),'Sin clasificación reportada') AS detail,
   sum(acreditaciones)::text AS total
   FROM accreditation_facts WHERE import_id=$1 AND kind IN ('producto','subcobertura')
   GROUP BY 1,2,3 ORDER BY kind, sum(acreditaciones) DESC, name,detail`,[id]);
  return {scope:cut.rows[0],rows};
 });
 app.get<{Params:{id:string};Querystring:{private?:string;from?:string;to?:string;group?:string;grain?:string;category?:string;district?:string;search?:string;code?:string;fin?:string}}>('/api/market/:id',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const id=req.params.id,q=req.query;
  if(!validId(id))return reply.code(400).send({message:'ID inválido'});
  const cut=await db.query('SELECT id,year,region,province,district FROM accreditation_imports WHERE id=$1 AND active',[id]);
  if(!cut.rowCount)return reply.code(404).send({message:'Corte no disponible'});
  const group=q.group??'ipress',grain=q.grain??'mes';
  if(!Object.hasOwn(groups,group)||!Object.hasOwn(periods,grain))return reply.code(400).send({message:'Agrupación inválida'});
  const year=cut.rows[0].year,from=q.from||year+'-01',to=q.to||year+'-12';
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(from)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(to)||from>to||!from.startsWith(String(year))||!to.startsWith(String(year)))return reply.code(400).send({message:'Periodo inválido para el corte'});
  const daily=group==='distrito'||group==='categoria'||group==='provincia'||grain==='dia'||grain==='semana'||!!q.category||!!q.district;
  const kind=daily?'diaria':'mensual',privateOnly=q.private!=='false';
  const params=[id,kind,from,to,privateOnly?'PRIVADOS':'',(q.category??'').slice(0,100),(q.district??'').slice(0,100),(q.search??'').slice(0,150),(q.code??'').slice(0,20)];
  const base="import_id=$1 AND kind=$2 AND dimensions->>'periodo' BETWEEN $3 AND $4 AND ($6='' OR dimensions->>'categoria'=$6) AND ($7='' OR dimensions->>'distrito'=$7) AND ($8='' OR strpos(lower(coalesce(dimensions->>'ipress','')),lower($8))>0 OR strpos(coalesce(dimensions->>'codigo',''),$8)>0) AND ($9='' OR dimensions->>'codigo'=$9)";
  const where=base+" AND ($5='' OR dimensions->>'ambito'=$5)";
  const summaryBase=base+" AND ($5='' OR $5='PRIVADOS')";
  const groupExpr=groups[group],labelExpr=labels[group],periodExpr=periods[grain];
  const finKind=q.fin==='subcobertura'?'subcobertura':'producto';
  const [summary,rank,evolution,pivot,geography,coverage,fin,week,detail]=await Promise.all([
   db.query(`SELECT coalesce(sum(acreditaciones),0)::text AS total,coalesce(sum(acreditaciones) FILTER(WHERE dimensions->>'ambito'='PRIVADOS'),0)::text AS private_total,count(DISTINCT dimensions->>'codigo') FILTER(WHERE $5='' OR dimensions->>'ambito'=$5)::int AS establishments FROM accreditation_facts WHERE `+summaryBase,params),
   db.query("SELECT dimensions->>'codigo' AS code,max(dimensions->>'ipress') AS name,sum(acreditaciones)::text AS total FROM accreditation_facts WHERE "+where+" GROUP BY dimensions->>'codigo' ORDER BY sum(acreditaciones) DESC LIMIT 1000",params),
   db.query("SELECT dimensions->>'periodo' AS period,sum(acreditaciones)::text AS total FROM accreditation_facts WHERE "+where+" GROUP BY dimensions->>'periodo' ORDER BY period",params),
   db.query(`SELECT coalesce(${groupExpr},'Sin dato') AS key,max(coalesce(${labelExpr},'Sin dato')) AS label,${periodExpr} AS period,sum(acreditaciones)::text AS total FROM accreditation_facts WHERE `+where+` GROUP BY ${groupExpr},${periodExpr} ORDER BY key,period LIMIT 50001`,params),
   db.query("SELECT DISTINCT dimensions->>'categoria' AS category,dimensions->>'distrito' AS district FROM accreditation_facts WHERE import_id=$1 AND kind='diaria' ORDER BY category,district",[id]),
   db.query("SELECT min(dimensions->>'fecha') AS first,max(dimensions->>'fecha') AS last FROM accreditation_facts WHERE import_id=$1 AND kind='diaria'",[id]),
   db.query(`SELECT dimensions->>'iafas' AS name,dimensions->>'${finKind}' AS detail,sum(acreditaciones)::text AS total FROM accreditation_facts WHERE import_id=$1 AND kind=$2 GROUP BY 1,2 ORDER BY sum(acreditaciones) DESC`,[id,finKind]),
   db.query("SELECT extract(isodow from (dimensions->>'fecha')::date)::int AS day,sum(acreditaciones)::text AS total,count(DISTINCT dimensions->>'fecha')::int AS dates FROM accreditation_facts WHERE "+where.replace("kind=$2","kind='diaria' AND $2 IN ('diaria','mensual')")+" GROUP BY 1 ORDER BY 1",params),
   q.code&&!daily?db.query("SELECT dimensions->>'periodo' AS period,acreditaciones::text AS total,acreditados::text AS persons FROM accreditation_facts WHERE "+where+" ORDER BY period",params):Promise.resolve({rows:[]})
  ]);
  if(pivot.rows.length>50000)return reply.code(422).send({message:'Demasiadas combinaciones; reduce el periodo o el ámbito'});
  const s=summary.rows[0],selectedTotal=privateOnly?s.private_total:s.total;
  return {source:kind,scope:cut.rows[0],total:selectedTotal,universe:s.total,privateTotal:s.private_total,establishments:s.establishments,rank:rank.rows,rankLimited:rank.rows.length===1000,evolution:evolution.rows,pivot:pivot.rows,geography:geography.rows,coverage:coverage.rows[0],financiers:fin.rows,finKind,week:week.rows,detail:detail.rows};
 });
}
