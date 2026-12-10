import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,dataEvent,validId} from './data-center.js';
export const units=['Consulta externa','Farmacia','Laboratorio','Imágenes','Chequeos','Procedimientos','Emergencia','Hospitalización','Cirugía','Odontología','Rehabilitación','Maternidad','Otros','Sin clasificar','Por clasificar'] as const;
export function suggest(label:string):string{
 const n=label.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
 if(!n||['-','—','SIN CLASIFICACION REPORTADA','SIN INFORMACION'].includes(n))return 'Sin clasificar';
 // Conservative labels only; ambiguous packages or mixed services require review.
 const pairs:[RegExp,string][]=[
 [/^(CONSULTA AMBULATORIA|CONSULTA EXTERNA|CONSULTA MEDICA|CONSULTA ESPECIALIZADA)$/,'Consulta externa'],
 [/^(FARMACIA|MEDICAMENTOS)$/,'Farmacia'],
 [/^(LABORATORIO|LABORATORIO CLINICO|PATOLOGIA CLINICA|ANALISIS CLINICOS)$/,'Laboratorio'],
 [/^(IMAGENES|DIAGNOSTICO POR IMAGENES|RADIOLOGIA|ECOGRAFIA|TOMOGRAFIA|RESONANCIA MAGNETICA|RAYOS X)$/,'Imágenes'],
 [/^(CHEQUEOS?|CHEQUEO MEDICO|CHEQUEO ODONTOLOGICO|CHEQUEO PREVENTIVO|CHEQUEO MEDICO PREVENTIVO)$/,'Chequeos'],
 [/^(PROCEDIMIENTOS|PROCEDIMIENTOS AMBULATORIOS|PROCEDIMIENTOS TERAPEUTICOS)$/,'Procedimientos'],
 [/^(EMERGENCIA|EMERGENCIA MEDICA|ATENCION DE EMERGENCIA)$/,'Emergencia'],
 [/^(HOSPITALIZACION|ATENCION HOSPITALARIA)$/,'Hospitalización'],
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
  return {scope:cut.rows[0],rows:rows.map(x=>({iafas:x.iafas,label:x.label,total:x.total,unit:x.unit??suggest(x.label),reviewed:x.unit!==null})),units};
 });
 app.get('/api/business-classifications',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  const {rows}=await db.query(`SELECT l.label,m.unit,m.updated_at FROM (
  SELECT DISTINCT coalesce(nullif(trim(dimensions->>'subcobertura'),''),'Sin clasificación reportada') AS label
  FROM accreditation_facts f JOIN accreditation_imports i ON i.id=f.import_id AND i.active WHERE f.kind='subcobertura') l
  LEFT JOIN business_unit_mapping m ON m.label=l.label ORDER BY l.label`);
  return {units,rows:rows.map(x=>({...x,unit:x.unit??suggest(x.label),reviewed:x.unit!==null}))};
 });
 app.post<{Body:{label:string;unit:string}}>('/api/business-classifications',{schema:{body:{type:'object',required:['label','unit'],additionalProperties:false,properties:{label:{type:'string',minLength:1,maxLength:1000},unit:{type:'string',enum:[...units]}}}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const {label,unit}=req.body;const c=await db.connect();
  try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(21012604)');
   const found=await c.query("SELECT 1 FROM accreditation_facts WHERE kind='subcobertura' AND coalesce(nullif(trim(dimensions->>'subcobertura'),''),'Sin clasificación reportada')=$1 LIMIT 1",[label]);
   if(!found.rowCount){await c.query('ROLLBACK');return reply.code(404).send({message:'Etiqueta no encontrada'});}
   const old=await c.query('SELECT unit FROM business_unit_mapping WHERE label=$1',[label]);
   await c.query('INSERT INTO business_unit_mapping(label,unit,updated_by) VALUES($1,$2,$3) ON CONFLICT(label) DO UPDATE SET unit=excluded.unit,updated_by=excluded.updated_by,updated_at=now()',[label,unit,u.id]);
   await dataEvent(c,u,'clasificar_subcobertura','exitoso',null,{label,previous:old.rows[0]?.unit??suggest(label),unit,previousReviewed:!!old.rowCount});
   await c.query('COMMIT');return {ok:true};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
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