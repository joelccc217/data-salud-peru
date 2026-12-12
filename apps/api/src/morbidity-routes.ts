import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,validId} from './data-center.js';
export const chapters=[['A','B','Infecciosas y parasitarias'],['C','C','Neoplasias'],['D','D','Neoplasias y enfermedades de la sangre e inmunidad'],['E','E','Endocrinas, nutricionales y metabólicas'],['F','F','Trastornos mentales'],['G','G','Sistema nervioso'],['H','H','Ojo, oído y anexos'],['I','I','Sistema circulatorio'],['J','J','Sistema respiratorio'],['K','K','Sistema digestivo'],['L','L','Piel y tejido subcutáneo'],['M','M','Sistema musculoesquelético'],['N','N','Sistema genitourinario'],['O','O','Embarazo, parto y puerperio'],['P','P','Período perinatal'],['Q','Q','Malformaciones congénitas'],['R','R','Síntomas y signos'],['S','T','Traumatismos y otras consecuencias'],['U','U','Códigos especiales'],['V','Y','Causas externas'],['Z','Z','Factores que influyen en la salud']];
/** Capítulo CIE-10 de la columna dada (código sin punto o con él: solo cuenta la primera letra). */
export const chapterSql=(col:string)=>"CASE "+chapters.map(([a,b])=>"WHEN upper(left("+col+",1)) BETWEEN '"+a+"' AND '"+b+"' THEN '"+a+(a===b?'':'-'+b)+"'").join(' ')+" ELSE 'OTRO' END";
const chapterExpr="CASE "+chapters.map(([a,b])=>"WHEN left(dx,1) BETWEEN '"+a+"' AND '"+b+"' THEN '"+a+(a===b?'':'-'+b)+"'").join(' ')+" ELSE 'OTRO' END";
const dims={
 chapter:{key:'chapter',label:'chapter'},
 diagnosis:{key:'dx',label:'diagnosis'},
 ipress:{key:'ipress_code',label:'ipress_name'},
 district:{key:'district',label:'district'},
 sector:{key:'sector',label:'sector'},
 sex:{key:'sex',label:'sex'},
 age:{key:'age',label:'age'}
} as const;
type Dim=keyof typeof dims;
const isDim=(s:string):s is Dim=>Object.hasOwn(dims,s);
const month=/^20\d{2}-(0[1-9]|1[0-2])$/;
type Q={region?:string;from?:string;to?:string;sector?:string;group?:string;dimension?:string;parentDimension?:string;parentKey?:string;page?:string};
export function morbidityRoutes(app:FastifyInstance,db:pg.Pool){
 app.get('/api/morbilidad/config',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const [i,g,s]=await Promise.all([db.query("SELECT DISTINCT region_code AS code,region AS name,to_char(period,'YYYY-MM') AS month FROM production_imports WHERE active AND kind='B2' ORDER BY 1,3"),db.query('SELECT * FROM morbidity_custom_groups ORDER BY name'),db.query("SELECT DISTINCT p.sector FROM production_ipress p JOIN production_imports i ON i.id=p.import_id WHERE i.active AND i.kind='B2' ORDER BY 1")]);
  return {imports:i.rows,groups:g.rows,sectors:s.rows.map(r=>r.sector),chapters:chapters.map(([a,b,label])=>({code:a===b?a:a+'-'+b,label}))};
 });
 app.post<{Body:{name:string;prefixes:string[]}}>('/api/morbilidad/groups',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  const b=req.body,name=typeof b?.name==='string'?b.name.trim().slice(0,100):'',raw=b?.prefixes;
  if(!name||!Array.isArray(raw)||raw.length<1||raw.length>100||raw.some(x=>typeof x!=='string'||!/^[A-Z][0-9]{0,4}$/i.test(x.replace(/\./g,''))))return reply.code(400).send({message:'Nombre y prefijos CIE10 válidos (ej. M54, M17, A97) requeridos'});
  const prefixes=[...new Set(raw.map(x=>x.toUpperCase().replace(/\./g,'')))];
  const {rows}=await db.query('INSERT INTO morbidity_custom_groups(name,prefixes) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET prefixes=excluded.prefixes RETURNING *',[name,prefixes]);return rows[0];
 });
 app.get<{Querystring:Q}>('/api/morbilidad/explore',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=req.query,from=q.from??'',to=q.to??'',region=q.region??'16',dim=q.dimension??'chapter',pd=q.parentDimension??'',pk=q.parentKey??'',page=Number(q.page??0);
  if(!month.test(from)||!month.test(to)||from>to||!/^\d{2}$/.test(region)||!isDim(dim)||(pd&&!isDim(pd))||pk.length>240||!Number.isSafeInteger(page)||page<0||page>5000)return reply.code(400).send({message:'Filtros inválidos'});
  const months=(Number(to.slice(0,4))-Number(from.slice(0,4)))*12+Number(to.slice(5))-Number(from.slice(5))+1;if(months>36)return reply.code(400).send({message:'Máximo 36 meses por consulta'});
  let prefixes:string[]=[];if(q.group){if(!validId(q.group))return reply.code(400).send({message:'Grupo inválido'});const g=(await db.query('SELECT prefixes FROM morbidity_custom_groups WHERE id=$1',[q.group])).rows[0];if(!g)return reply.code(404).send({message:'Grupo no encontrado'});prefixes=g.prefixes;}
  const params=[from+'-01',to+'-01',region,(q.sector??'').slice(0,80),prefixes,pk];
  const base=`WITH base AS (
   SELECT to_char(i.period,'YYYY-MM') AS month,replace(upper(m.cie10),'.','') AS dx,
    coalesce(mc.name,c.name,'Sin nombre en catálogo') AS diagnosis,mc.code IS NOT NULL AS matched,
    m.ipress_code,p.name AS ipress_name,p.distrito AS district,p.sector,m.sexo::text AS sex,m.grupo_edad::text AS age,m.atendidos AS total
   FROM production_morbidity m JOIN production_imports i ON i.id=m.import_id
   JOIN production_ipress p ON p.import_id=m.import_id AND p.ipress_code=m.ipress_code
   LEFT JOIN master_catalog_rows mc ON mc.kind='cie10' AND mc.match_code=replace(upper(m.cie10),'.','')
   LEFT JOIN cie10 c ON c.code=m.cie10
   WHERE i.active AND i.kind='B2' AND i.period BETWEEN $1::date AND $2::date AND i.region_code=$3 AND ($4='' OR p.sector=$4)
    AND (cardinality($5::text[])=0 OR EXISTS(SELECT 1 FROM unnest($5::text[]) pr WHERE left(replace(upper(m.cie10),'.',''),length(pr))=pr))
   ), classified AS (SELECT *,${chapterExpr} AS chapter FROM base), filtered AS (SELECT * FROM classified WHERE ${pd?dims[pd as Dim].key+'=$6':"$6='' OR $6<>''"})`;
  const d=dims[dim];
  const c=await db.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const totals=(await c.query(base+" SELECT coalesce(sum(total),0)::text AS total,coalesce(sum(total) FILTER(WHERE matched),0)::text AS matched,count(DISTINCT dx)::int AS diagnoses,count(DISTINCT dx) FILTER(WHERE matched)::int AS matched_diagnoses FROM filtered",params)).rows[0];
   const monthly=(await c.query(base+" SELECT month,sum(total)::text AS total FROM filtered GROUP BY month ORDER BY month",params)).rows;
   const rows=(await c.query(base+`, aggregate AS (SELECT ${d.key} AS key,max(${d.label}) AS label,month,sum(total)::bigint AS total FROM filtered GROUP BY 1,3),
    ranked AS (SELECT key,max(label) AS label,sum(total)::text AS total FROM aggregate GROUP BY key ORDER BY sum(total) DESC,key LIMIT 51 OFFSET $7)
    SELECT r.key,r.label,r.total,jsonb_object_agg(a.month,a.total::text) AS months FROM ranked r JOIN aggregate a ON a.key=r.key GROUP BY r.key,r.label,r.total ORDER BY r.total::numeric DESC,r.key`,[...params,page*50])).rows;
   const periods=(await c.query("SELECT DISTINCT to_char(period,'YYYY-MM') AS month FROM production_imports WHERE active AND kind='B2' AND region_code=$1 AND period BETWEEN $2::date AND $3::date ORDER BY 1",[region,from+'-01',to+'-01'])).rows.map(r=>r.month);
   await c.query('COMMIT');return {totals,monthly,periods,rows:rows.slice(0,50),more:rows.length>50};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });
}
