import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,dataEvent,validId} from './data-center.js';
import {parsePrices,MAX_PRICE_BYTES,norm,type PriceBundle} from './price-parser.js';

const num=(v:unknown)=>v==null?null:Number(v);
const r2=(v:number)=>Math.round(v*100)/100;
/** Ahorro o margen en soles y en % de la base; null si falta algún precio. */
const gap=(base:number|null,cost:number|null)=>base==null||cost==null||base<=0?null:{soles:r2(base-cost),pct:r2(100*(base-cost)/base)};
/** Prefijos de molécula para proponer presentaciones Kairos candidatas (Diclofenaco ≈ Diclofenac sódico). Solo sugiere: el vínculo lo confirma un administrador. */
const stems=(m:string|null)=>norm(m).split('+').map(x=>x.trim().slice(0,6)).filter(x=>x.length>=4);

export function priceRoutes(app:FastifyInstance,db:pg.Pool){
 /** Precio vigente por presentación = el de la extracción más reciente que la trae (las capturas son parciales). */
 app.get('/api/precios',async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  const [suppliers,kairos,offers,files]=await Promise.all([
   db.query(`SELECT s.code,s.name,max(l.captured_on)::text AS last_on,count(DISTINCT l.id)::int AS lists FROM suppliers s LEFT JOIN price_lists l ON l.supplier_code=s.code GROUP BY s.code,s.name ORDER BY s.name`),
   db.query(`SELECT DISTINCT ON (k.key) k.key,k.product,k.laboratory,k.molecule,k.action,k.otc,k.presentation,k.pvf::text,k.pps::text,k.shown_on::text,k.alert,l.captured_on::text
    FROM kairos_prices k JOIN price_lists l ON l.id=k.list_id JOIN price_files f ON f.id=l.file_id ORDER BY k.key,l.captured_on DESC,f.loaded_at DESC`),
   db.query(`WITH ranked AS (
     SELECT p.*,l.captured_on,row_number() OVER (PARTITION BY p.supplier_code,p.code ORDER BY l.captured_on DESC,f.loaded_at DESC) AS n
     FROM supplier_prices p JOIN price_lists l ON l.id=p.list_id JOIN price_files f ON f.id=l.file_id)
    SELECT c.supplier_code,c.code,c.product,c.line,c.molecule,c.category,c.masterpack,c.prescription,c.min_expiry,c.price::text,c.list_price::text,c.cash_price::text,c.tiers,c.bonuses,c.alert,c.captured_on::text,
     p.price::text AS prev_price,p.captured_on::text AS prev_on,k.kairos_key
    FROM ranked c LEFT JOIN ranked p ON p.supplier_code=c.supplier_code AND p.code=c.code AND p.n=2 AND p.captured_on<c.captured_on
    LEFT JOIN price_links k ON k.supplier_code=c.supplier_code AND k.code=c.code
    WHERE c.n=1 ORDER BY c.supplier_code,c.product LIMIT 20000`),
   db.query(`SELECT f.id,f.filename,f.loaded_by,f.loaded_at,octet_length(f.original)::int AS bytes,
    json_agg(json_build_object('source',l.source,'supplier',l.supplier_code,'captured_on',l.captured_on::text,'records',l.records) ORDER BY l.source,l.supplier_code) AS lists
    FROM price_files f JOIN price_lists l ON l.file_id=f.id GROUP BY f.id ORDER BY f.loaded_at DESC LIMIT 100`)]);
  const kmap=new Map(kairos.rows.map(k=>[k.key as string,k]));
  const items=offers.rows.map(o=>{
   const price=num(o.price),cash=num(o.cash_price),list=num(o.list_price),prev=num(o.prev_price);
   const tiers=(o.tiers as {desde:number;precio:number|null;precio_ce:number|null}[]).filter(t=>t.precio!=null&&t.desde>1);
   const best=tiers.sort((a,b)=>a.precio!-b.precio!)[0];
   const bonus=(o.bonuses as {requerida:number;bonificada:number;producto:string|null}[]).find(b=>!b.producto||norm(b.producto)===norm(o.product));
   const k=o.kairos_key?kmap.get(o.kairos_key):undefined,pvf=num(k?.pvf),pps=num(k?.pps);
   const bonusCost=bonus&&price!=null?r2(price*bonus.requerida/(bonus.requerida+bonus.bonificada)):null;
   return {supplier:o.supplier_code,code:o.code,product:o.product,line:o.line,molecule:o.molecule,category:o.category,masterpack:o.masterpack,prescription:o.prescription,min_expiry:o.min_expiry,
    captured_on:o.captured_on,price,cash_price:cash,list_price:list,
    listDiscount:gap(list,price),cashSaving:gap(price,cash),
    tier:best?{desde:best.desde,precio:best.precio,ahorro:gap(price,best.precio)}:null,
    bonus:bonus?{requerida:bonus.requerida,bonificada:bonus.bonificada,costo:bonusCost,ahorro:gap(price,bonusCost)}:null,
    change:prev==null||price==null?null:{prev,prev_on:o.prev_on,soles:r2(price-prev),pct:prev>0?r2(100*(price-prev)/prev):null},
    kairos:k?{key:k.key,product:k.product,laboratory:k.laboratory,presentation:k.presentation,pvf,pps,shown_on:k.shown_on}:null,
    vsPvf:gap(pvf,price),vsPps:gap(pps,price),
    candidates:stems(o.molecule),alert:o.alert};
  });
  // Candidatas Kairos por molécula: se envían las claves para no repetir filas.
  const kstem=kairos.rows.map(k=>({key:k.key as string,stems:stems(k.molecule)}));
  for(const it of items as any[]){const s=it.candidates as string[];it.candidates=kstem.filter(k=>k.stems.some(x=>s.some(y=>x.startsWith(y)||y.startsWith(x)))).map(k=>k.key);}
  return {suppliers:suppliers.rows,kairos:kairos.rows.map(k=>({...k,pvf:num(k.pvf),pps:num(k.pps)})),items,files:files.rows};
 });

 const options={bodyLimit:MAX_PRICE_BYTES,config:{rateLimit:{max:20,timeWindow:'1 minute'}}};
 const parse=(body:unknown)=>{if(!Buffer.isBuffer(body))throw new Error('Envía el archivo como application/octet-stream');return parsePrices(body);};
 app.post<{Querystring:{filename?:string}}>('/api/precios/preview',options,async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  let b:PriceBundle;try{b=parse(req.body);}catch(e){return reply.code(400).send({message:e instanceof Error?e.message:'Archivo inválido'});}
  const loaded=(await db.query('SELECT filename,loaded_at FROM price_files WHERE sha256=$1',[b.sha256])).rows[0]??null;
  const known=new Set((await db.query('SELECT code FROM suppliers')).rows.map(r=>r.code));
  const suppliers=[];
  for(const s of b.suppliers){
   // Cambios frente al precio vigente de cada código, con soles y %.
   const {rows}=await db.query(`SELECT DISTINCT ON (p.code) p.code,p.price::text FROM supplier_prices p JOIN price_lists l ON l.id=p.list_id WHERE p.supplier_code=$1 AND l.captured_on<=$2 ORDER BY p.code,l.captured_on DESC`,[s.code,b.captured_on]);
   const prev=new Map(rows.map(r=>[r.code as string,num(r.price)]));
   let up=0,down=0,fresh=0;for(const r of s.rows){if(!prev.has(r.code)){fresh++;continue;}const p=prev.get(r.code);if(p!=null&&r.price!=null){if(r.price>p)up++;else if(r.price<p)down++;}}
   suppliers.push({code:s.code,known:known.has(s.code),records:s.rows.length,carts:s.carts,fresh,up,down,sample:s.rows.slice(0,5).map(r=>({code:r.code,product:r.product,line:r.line,price:r.price,cash_price:r.cash_price,min_expiry:r.min_expiry}))});
  }
  return {fingerprint:b.sha256,captured_on:b.captured_on,kairos:b.kairos.length,kairosSample:b.kairos.slice(0,5).map(k=>({product:k.product,presentation:k.presentation,pvf:k.pvf,pps:k.pps})),suppliers,warnings:b.warnings.slice(0,30),warningCount:b.warnings.length,loaded};
 });
 app.post<{Querystring:{filename?:string;fingerprint?:string}}>('/api/precios/import',options,async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  let b:PriceBundle;try{b=parse(req.body);}catch(e){return reply.code(400).send({message:e instanceof Error?e.message:'Archivo inválido'});}
  if(req.query.fingerprint!==b.sha256)return reply.code(400).send({message:'Previsualiza y confirma el mismo archivo'});
  const filename=(req.query.filename??'precios.json').slice(0,240);
  const c=await db.connect();
  try{
   await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(21012615)');
   if((await c.query('SELECT 1 FROM price_files WHERE sha256=$1',[b.sha256])).rowCount){await c.query('ROLLBACK');return reply.code(409).send({message:'Este archivo ya está cargado'});}
   const file=(await c.query('INSERT INTO price_files(filename,sha256,original,loaded_by) VALUES($1,$2,$3,$4) RETURNING id',[filename,b.sha256,req.body,u.email])).rows[0].id;
   if(b.kairos.length){
    const list=(await c.query(`INSERT INTO price_lists(file_id,source,captured_on,records) VALUES($1,'kairos',$2,$3) RETURNING id`,[file,b.captured_on,b.kairos.length])).rows[0].id;
    await c.query(`INSERT INTO kairos_prices(list_id,key,product,laboratory,molecule,action,otc,presentation,pvf,pps,shown_on,alert)
     SELECT $1,x.key,x.product,x.laboratory,x.molecule,x.action,x.otc,x.presentation,x.pvf,x.pps,x.shown_on,x.alert
     FROM jsonb_to_recordset($2::jsonb) x(key text,product text,laboratory text,molecule text,action text,otc boolean,presentation text,pvf numeric,pps numeric,shown_on date,alert text)`,[list,JSON.stringify(b.kairos)]);
   }
   for(const s of b.suppliers){
    if(!s.rows.length)continue;
    await c.query('INSERT INTO suppliers(code,name) VALUES($1,$2) ON CONFLICT DO NOTHING',[s.code,s.code.charAt(0).toUpperCase()+s.code.slice(1).replace(/_/g,' ')]);
    const list=(await c.query(`INSERT INTO price_lists(file_id,source,supplier_code,captured_on,records) VALUES($1,'proveedor',$2,$3,$4) RETURNING id`,[file,s.code,b.captured_on,s.rows.length])).rows[0].id;
    await c.query(`INSERT INTO supplier_prices(list_id,supplier_code,code,product,line,molecule,category,masterpack,prescription,min_expiry,price,list_price,cash_price,tiers,bonuses,alert)
     SELECT $1,$2,x.code,x.product,x.line,x.molecule,x.category,x.masterpack,x.prescription,x.min_expiry,x.price,x.list_price,x.cash_price,coalesce(x.tiers,'[]'),coalesce(x.bonuses,'[]'),x.alert
     FROM jsonb_to_recordset($3::jsonb) x(code text,product text,line text,molecule text,category text,masterpack int,prescription boolean,min_expiry text,price numeric,list_price numeric,cash_price numeric,tiers jsonb,bonuses jsonb,alert text)`,[list,s.code,JSON.stringify(s.rows)]);
   }
   await dataEvent(c,u,'importar_precios','exitoso',null,{filename,sha256:b.sha256,captured_on:b.captured_on,kairos:b.kairos.length,suppliers:b.suppliers.map(s=>({code:s.code,records:s.rows.length}))});
   await c.query('COMMIT');
   return {kairos:b.kairos.length,suppliers:b.suppliers.map(s=>({code:s.code,records:s.rows.length}))};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });
 /** Deshace una carga equivocada: borra el archivo y sus listas; los precios vigentes vuelven a los de la carga anterior. */
 app.post<{Params:{id:string}}>('/api/precios/archivos/:id/eliminar',async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  if(!validId(req.params.id))return reply.code(400).send({message:'Archivo inválido'});
  const {rows}=await db.query('DELETE FROM price_files WHERE id=$1 RETURNING filename,sha256',[req.params.id]);
  if(!rows[0])return reply.code(404).send({message:'Archivo no encontrado'});
  await dataEvent(db,u,'eliminar_precios','exitoso',null,rows[0]);return {ok:true};
 });
 /** Vincula un código del proveedor con la misma presentación Kairos (kairos null lo desvincula). */
 app.post<{Body:{proveedor:string;codigo:string;kairos:string|null}}>('/api/precios/vinculo',{schema:{body:{type:'object',required:['proveedor','codigo','kairos'],additionalProperties:false,
  properties:{proveedor:{type:'string',maxLength:40},codigo:{type:'string',maxLength:40},kairos:{type:['string','null'],maxLength:1000}}}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const {proveedor,codigo,kairos}=req.body;
  if(!(await db.query('SELECT 1 FROM supplier_prices WHERE supplier_code=$1 AND code=$2 LIMIT 1',[proveedor,codigo])).rowCount)return reply.code(404).send({message:'Producto del proveedor no encontrado'});
  if(kairos===null)await db.query('DELETE FROM price_links WHERE supplier_code=$1 AND code=$2',[proveedor,codigo]);
  else{
   if(!(await db.query('SELECT 1 FROM kairos_prices WHERE key=$1 LIMIT 1',[kairos])).rowCount)return reply.code(404).send({message:'Presentación Kairos no encontrada'});
   await db.query(`INSERT INTO price_links(supplier_code,code,kairos_key,linked_by) VALUES($1,$2,$3,$4) ON CONFLICT(supplier_code,code) DO UPDATE SET kairos_key=excluded.kairos_key,linked_by=excluded.linked_by,linked_at=now()`,[proveedor,codigo,kairos,u.email]);
  }
  await dataEvent(db,u,'vincular_precio','exitoso',null,{proveedor,codigo,kairos});return {ok:true};
 });
}
