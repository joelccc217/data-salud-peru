import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,validId} from './data-center.js';

// GTIN-8, 12, 13 y 14. No se navega a URLs leídas ni se guarda el contenido de QR.
export function normalizeBarcode(input:string):string|null{
 const s=input.trim();let digits='';
 if(/^\d{8}$|^\d{12,14}$/.test(s))digits=s;
 else {
  const gs=s.match(/^(?:\]d2|\]C1|\]Q3)?(?:\(01\)|01)(\d{14})(?=$|\x1d|\(|\d)/);
  if(gs)digits=gs[1];
  else if(/^https?:\/\//i.test(s)){try{const u=new URL(s);digits=u.pathname.match(/\/01\/(\d{14})(?:\/|$)/)?.[1]??'';}catch{return null;}}
 }
 if(!digits)return null;
 const sum=digits.slice(0,-1).split('').reverse().reduce((n,x,i)=>n+Number(x)*(i%2===0?3:1),0);
 return (10-sum%10)%10===Number(digits.at(-1))?digits.padStart(14,'0'):null;
}
const variants=(code:string)=>[...new Set([code,...[8,12,13].map(n=>code.slice(-n)).filter(x=>x.padStart(14,'0')===code)])];
const text=(v:unknown,max:number)=>typeof v==='string'?v.trim().slice(0,max):'';
async function lookup(db:pg.Pool,code:string){
 const {rows}=await db.query(`SELECT r.kind,r.code,r.name,r.row_no,i.sha256,i.fields,r.attributes
 FROM master_catalog_rows r JOIN master_catalog_imports i USING(kind)
 WHERE r.kind IN ('gtin','ean13') AND r.match_code=ANY($1::text[]) ORDER BY CASE WHEN r.kind='gtin' THEN 0 ELSE 1 END,r.row_no`,[variants(code)]);
 return rows.map(r=>({kind:r.kind,code:r.code,name:r.name,row:r.row_no,version:r.sha256,details:Object.fromEntries(r.fields.map((f:string,i:number)=>[f,r.attributes[i]]))}));
}
export function fieldRoutes(app:FastifyInstance,db:pg.Pool){
 app.post<{Body:{code?:string}}>('/api/campo/lookup',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const code=normalizeBarcode(text(req.body?.code,2048));
  if(!code)return reply.code(400).send({message:'No se identificó un GTIN válido. Introduce el código numérico del envase (incluido el dígito de control).'});
  return {code,matches:await lookup(db,code)};
 });
 app.get<{Querystring:{q?:string}}>('/api/campo/products',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const q=text(req.query.q,120);if(q.length<3)return reply.code(400).send({message:'Escribe al menos tres caracteres'});
  const {rows}=await db.query(`SELECT r.kind,r.code,r.name,i.fields,r.attributes FROM master_catalog_rows r JOIN master_catalog_imports i USING(kind)
    WHERE r.kind IN ('gtin','ean13','cum') AND (strpos(lower(r.name),lower($1))>0 OR r.code=$1 OR EXISTS(SELECT 1 FROM unnest(r.attributes) a(v) WHERE strpos(lower(a.v),lower($1))>0))
    ORDER BY CASE WHEN r.kind='gtin' THEN 0 WHEN r.kind='ean13' THEN 1 ELSE 2 END,r.name,r.row_no LIMIT 50`,[q]);
  return rows.map(r=>({kind:r.kind,code:r.code,name:r.name,details:Object.fromEntries(r.fields.map((f:string,i:number)=>[f,r.attributes[i]]))}));
 });
 app.get('/api/campo/pharmacies',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  return (await db.query('SELECT * FROM field_pharmacies ORDER BY name,district,address LIMIT 1000')).rows;
 });
 app.post<{Body:{name:string;district:string;address?:string}}>('/api/campo/pharmacies',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const name=text(req.body?.name,180),district=text(req.body?.district,100),address=text(req.body?.address,240);
  if(!name||!district)return reply.code(400).send({message:'Nombre y distrito requeridos'});
  const {rows}=await db.query('INSERT INTO field_pharmacies(name,district,address) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *',[name,district,address]);
  if(!rows.length)return reply.code(409).send({message:'El establecimiento ya existe'});return rows[0];
 });
 app.post<{Body:{pharmacyId:string}}>('/api/campo/visits',async(req,reply)=>{
  const u=await dataAuth(db,req,reply);if(!u)return;
  const id=text(req.body?.pharmacyId,40);if(!validId(id))return reply.code(400).send({message:'Establecimiento inválido'});
  const {rows}=await db.query('INSERT INTO field_visits(pharmacy_id,actor) SELECT id,$2 FROM field_pharmacies WHERE id=$1 RETURNING *',[id,u.email]);
  if(!rows.length)return reply.code(404).send({message:'Establecimiento no encontrado'});return rows[0];
 });
 app.get<{Querystring:{pharmacyId?:string}}>('/api/campo/visits',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const id=text(req.query.pharmacyId,40);if(!validId(id))return reply.code(400).send({message:'Establecimiento inválido'});
  return (await db.query('SELECT v.*,count(o.id)::int AS observations FROM field_visits v LEFT JOIN field_observations o ON o.visit_id=v.id WHERE v.pharmacy_id=$1 GROUP BY v.id ORDER BY v.created_at DESC LIMIT 100',[id])).rows;
 });
 app.get<{Querystring:{visitId?:string}}>('/api/campo/observations',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const id=text(req.query.visitId,40);if(!validId(id))return reply.code(400).send({message:'Visita inválida'});
  return (await db.query('SELECT * FROM field_observations WHERE visit_id=$1 ORDER BY observed_at DESC LIMIT 1000',[id])).rows;
 });
 app.post<{Body:{visitId:string;code:string;name?:string;kind?:string;row?:number;version?:string;presentation?:string;units?:number|null;price?:number|null;availability:string}}>('/api/campo/observations',async(req,reply)=>{
  const u=await dataAuth(db,req,reply);if(!u)return;
  const b=req.body;if(!b)return reply.code(400).send({message:'Datos requeridos'});
  const visit=text(b.visitId,40),code=normalizeBarcode(text(b.code,2048)),presentation=text(b.presentation,200),units=b.units??null,price=b.price??null;
  if(!validId(visit)||!code||!['disponible','agotado','no_verificado'].includes(b.availability)||
   (units!==null&&(!Number.isSafeInteger(units)||units<1||units>100000))||
   (price!==null&&(!Number.isFinite(price)||price<0||price>99999999)))return reply.code(400).send({message:'Datos de observación inválidos'});
  const matches=await lookup(db,code);const selected=matches.find(x=>x.kind===b.kind&&x.row===b.row&&x.version===b.version);
  if(matches.length&&!selected)return reply.code(409).send({message:'Selecciona una coincidencia vigente; vuelve a buscar el código'});
  const name=selected?.name??text(b.name,240),source=selected?.kind??'manual';if(!name)return reply.code(400).send({message:'Escribe el nombre del producto no identificado'});
  const {rows}=await db.query(`INSERT INTO field_observations(visit_id,code,name,source,presentation,units,price,availability)
   SELECT id,$2,$3,$4,$5,$6,$7,$8 FROM field_visits WHERE id=$1 AND actor=$9
   ON CONFLICT(visit_id,code) DO UPDATE SET name=excluded.name,source=excluded.source,presentation=excluded.presentation,units=excluded.units,price=excluded.price,availability=excluded.availability,observed_at=now() RETURNING *`,
   [visit,code,name,source,presentation,units,price,b.availability,u.email]);
  if(!rows.length)return reply.code(403).send({message:'Solo puedes registrar en tus propias visitas'});return rows[0];
 });
 app.get<{Querystring:{code?:string}}>('/api/campo/compare',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const code=normalizeBarcode(text(req.query.code,2048));if(!code)return reply.code(400).send({message:'Código inválido'});
  const {rows}=await db.query(`WITH ranked AS (SELECT o.*,p.id AS pharmacy_id,p.name AS pharmacy,p.district,p.address,row_number() OVER(PARTITION BY p.id ORDER BY o.observed_at DESC,o.id) rn
   FROM field_observations o JOIN field_visits v ON v.id=o.visit_id JOIN field_pharmacies p ON p.id=v.pharmacy_id WHERE o.code=$1)
   SELECT *,CASE WHEN units>0 AND price IS NOT NULL THEN round(price/units,4)::text END AS unit_price FROM ranked WHERE rn=1 ORDER BY pharmacy,district LIMIT 1000`,[code]);return rows;
 });
}
