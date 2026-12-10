import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,validId} from './data-center.js';
import {getGroups,resolveGroup} from './commercial-groups.js';
export const units=['Consulta externa','Farmacia','Laboratorio','Imágenes','Chequeos','Procedimientos','Emergencia','Hospitalización','Cirugía','Odontología','Rehabilitación','Maternidad','Otros','Sin clasificar','Por clasificar'] as const;
export function suggest(label:string):string{
 const n=label.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
 if(!n||['-','—','SIN CLASIFICACION REPORTADA','SIN INFORMACION'].includes(n))return 'Sin clasificar';
 if(/^SIS (GRATUITO|PARA TODOS): PEAS \+ PLANES COMPLEMENTARIOS$/.test(n))return 'Planes de cobertura general';
 if(n==='HEMODIALISIS')return 'Hemodiálisis';
 if(n==='ATENCION EN SALUD MENTAL')return 'Salud mental';
 if(n==='ATENCION NUTRICIONAL')return 'Nutrición';
 if(n==='ATENCION DE SERVICIO SOCIAL')return 'Servicio social';
 // Conservative labels only; ambiguous packages or mixed services require review.
 const pairs:[RegExp,string][]=[
 [/^(CONSULTA AMBULATORIA|CONSULTA EXTERNA|CONSULTA MEDICA|CONSULTA ESPECIALIZADA|CONSULTA NEFROLOGICA)$/,'Consulta externa'],
 [/^(FARMACIA|MEDICAMENTOS)$/,'Farmacia'],
 [/^(LABORATORIO|LABORATORIO CLINICO|LABORATORIO AMBULATORIO|PATOLOGIA CLINICA|ANALISIS CLINICOS)$/,'Laboratorio'],
 [/^(IMAGENES|DIAGNOSTICO POR IMAGENES|RADIOLOGIA|ECOGRAFIA|TOMOGRAFIA|RESONANCIA MAGNETICA|RAYOS X)$/,'Imágenes'],
 [/^(CHEQUEOS?|CHEQUEO MEDICO|CHEQUEO ODONTOLOGICO|CHEQUEO PREVENTIVO|CHEQUEO MEDICO PREVENTIVO)$/,'Chequeos'],
 [/^(PROCEDIMIENTOS|PROCEDIMIENTOS AMBULATORIOS|PROCEDIMIENTOS TERAPEUTICOS)$/,'Procedimientos'],
 [/^(EMERGENCIA|EMERGENCIA MEDICA|ATENCION DE EMERGENCIA|EMERGENCIA ACCIDENTAL)$/,'Emergencia'],
 [/^(HOSPITALIZACION|ATENCION HOSPITALARIA|HOSPITALARIO)$/,'Hospitalización'],
 [/^(CIRUGIA|CENTRO QUIRURGICO|PROCEDIMIENTOS QUIRURGICOS)$/,'Cirugía'],
 [/^(ODONTOLOGIA|ATENCION ODONTOLOGICA|PRESTACIONES ODONTOLOGICAS)$/,'Odontología'],
 [/^(REHABILITACION|TERAPIA FISICA)$/,'Rehabilitación'],
 [/^(MATERNIDAD|PARTO|ATENCION MATERNA)$/,'Maternidad'],[/^OTROS?$/,'Otros']];
 return pairs.find(([p])=>p.test(n))?.[1]??'Por clasificar';
}
export function isoDate(s:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;}
export function businessRoutes(app:FastifyInstance,db:pg.Pool){
 app.get<{Params:{id:string}}>('/api/business-market/:id/units',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const id=req.params.id;if(!validId(id))return reply.code(400).send({message:'Corte inválido'});
  const cut=await db.query('SELECT id,year,region,province,district FROM accreditation_imports WHERE id=$1 AND active',[id]);if(!cut.rowCount)return reply.code(404).send({message:'Corte no disponible'});
  const {rows}=await db.query(`WITH grouped AS (
   SELECT coalesce(nullif(trim(dimensions->>'iafas'),''),'Sin nombre') AS iafas,
   coalesce(nullif(trim(dimensions->>'subcobertura'),''),'Sin clasificación reportada') AS label,sum(acreditaciones)::text AS total
   FROM accreditation_facts WHERE import_id=$1 AND kind='subcobertura' GROUP BY 1,2)
   SELECT g.*,m.unit FROM grouped g LEFT JOIN business_unit_mapping m ON m.label=g.label ORDER BY g.label,g.iafas`,[id]);
  const groups=await getGroups(db);return {scope:cut.rows[0],rows:rows.map(x=>{const g=resolveGroup(x.label,x.unit,groups);return {iafas:x.iafas,label:x.label,total:x.total,unit:g.name,included:g.included,reviewed:x.unit!==null};}),units:groups.map(g=>g.name)};
 });
 app.get<{Params:{id:string};Querystring:{from?:string;to?:string;private?:string}}>('/api/business-market/:id/timeline',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const id=req.params.id;if(!validId(id))return reply.code(400).send({message:'Corte inválido'});
  const cut=await db.query('SELECT year FROM accreditation_imports WHERE id=$1 AND active',[id]);if(!cut.rowCount)return reply.code(404).send({message:'Corte no disponible'});
  const y=String(cut.rows[0].year),from=req.query.from??y+'-01-01',to=req.query.to??y+'-12-31';
  if(!isoDate(from)||!isoDate(to)||from>to||!from.startsWith(y+'-')||!to.startsWith(y+'-'))return reply.code(400).send({message:'Selecciona fechas válidas dentro del año del corte'});
  const p=[id,from,to,req.query.private==='true'?'PRIVADOS':''];
  const where="import_id=$1 AND kind='diaria' AND dimensions->>'fecha' BETWEEN $2 AND $3 AND ($4='' OR dimensions->>'ambito'=$4)";
  const [months,rank,coverage]=await Promise.all([
   db.query("SELECT dimensions->>'periodo' AS month,sum(acreditaciones)::text AS total FROM accreditation_facts WHERE "+where+" GROUP BY 1 ORDER BY 1",p),
   db.query("SELECT dimensions->>'codigo' AS code,max(dimensions->>'ipress') AS name,sum(acreditaciones)::text AS total FROM accreditation_facts WHERE "+where+" GROUP BY 1 ORDER BY sum(acreditaciones) DESC,1",p),
   db.query("SELECT min(dimensions->>'fecha') AS first,max(dimensions->>'fecha') AS last FROM accreditation_facts WHERE import_id=$1 AND kind='diaria'",[id])]);
  return {months:months.rows,rank:rank.rows,coverage:coverage.rows[0],from,to};
 });
}