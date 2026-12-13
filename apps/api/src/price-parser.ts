import {createHash} from 'node:crypto';

/**
 * Lector de listas de precios en JSON (formato de extracción usado para Wisar_Dimexa_Kairos.json):
 * - `fecha_extraccion` (AAAA-MM-DD): fecha del dato, no de la carga.
 * - `kairos`: presentaciones con PVF y PPS.
 * - cualquier otra clave con `fichas` es un proveedor; el nombre de la clave es su código (dimexa, ...).
 * `carritos` (pedidos armados) no son listas de precio y no se cargan.
 */
export const MAX_PRICE_BYTES=8*1048576;
const RESERVED=new Set(['version','fecha_extraccion','moneda','pais','resumen','notas','kairos','sha256_por_archivo']);

export type KairosRow={key:string;product:string;laboratory:string|null;molecule:string|null;action:string|null;otc:boolean;presentation:string|null;pvf:number|null;pps:number|null;shown_on:string|null;alert:string|null};
export type Tier={desde:number;precio:number|null;precio_ce:number|null;descuento_pct:number|null};
export type Bonus={requerida:number;bonificada:number;producto:string|null};
export type SupplierRow={code:string;product:string;line:string|null;molecule:string|null;category:string|null;masterpack:number|null;prescription:boolean|null;min_expiry:string|null;price:number|null;list_price:number|null;cash_price:number|null;tiers:Tier[];bonuses:Bonus[];alert:string|null};
export type PriceBundle={sha256:string;captured_on:string;currency:string;kairos:KairosRow[];suppliers:{code:string;rows:SupplierRow[];carts:number}[];warnings:string[]};

/** Clave estable de una presentación Kairos: los ids K del archivo son internos y cambian entre extracciones. */
export const kairosKey=(lab:string|null,product:string,presentation:string|null)=>[lab,product,presentation].map(norm).join('|');
export function norm(s:string|null|undefined){return (s??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9%+./]+/g,' ').trim();}
const text=(v:unknown,max=300)=>typeof v==='string'&&v.trim()?v.trim().replace(/\s+/g,' ').slice(0,max):null;
function money(v:unknown,where:string){
 if(v==null)return null;
 if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>=1e8)throw new Error(`Precio inválido en ${where}`);
 return Math.round(v*100)/100;
}
function int(v:unknown){return typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<1e7?v:null;}
function isoDate(v:unknown){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
 const d=new Date(v+'T00:00:00Z');return !isNaN(+d)&&d.toISOString().slice(0,10)===v?v:null;
}
const month=(v:unknown)=>typeof v==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(v)?v:null;

export function parsePrices(buf:Buffer):PriceBundle{
 let d:any;
 try{d=JSON.parse(buf.toString('utf8').replace(/^﻿/,''));}catch{throw new Error('El archivo no es un JSON válido');}
 if(!d||typeof d!=='object'||Array.isArray(d))throw new Error('El JSON debe ser un objeto con fecha_extraccion y listas');
 const captured_on=isoDate(d.fecha_extraccion);
 if(!captured_on)throw new Error('Falta fecha_extraccion (AAAA-MM-DD) o no es una fecha válida');
 if(captured_on>new Date().toISOString().slice(0,10))throw new Error('fecha_extraccion está en el futuro');
 const currency=text(d.moneda,8)??'PEN';
 if(currency!=='PEN')throw new Error('Solo se aceptan precios en soles (moneda PEN)');
 const warnings:string[]=[];
 const kairos:KairosRow[]=[];const seen=new Set<string>();
 if(d.kairos!=null){
  if(!Array.isArray(d.kairos))throw new Error('kairos debe ser una lista');
  d.kairos.forEach((k:any,i:number)=>{
   const product=text(k?.producto);if(!product)throw new Error(`Kairos fila ${i+1}: falta producto`);
   const laboratory=text(k.laboratorio),presentation=text(k.presentacion),key=kairosKey(laboratory,product,presentation);
   if(seen.has(key)){warnings.push(`Kairos: ${product} ${presentation??''} repetido; se conserva el primero`);return;}
   seen.add(key);
   const pvf=money(k.pvf,`Kairos ${product}`),pps=money(k.pps,`Kairos ${product}`);
   if(pvf==null&&pps==null)warnings.push(`Kairos: ${product} ${presentation??''} sin PVF ni PPS`);
   kairos.push({key,product,laboratory,molecule:text(k.droga),action:text(k.accion),otc:/venta libre/i.test(String(k.tipo??'')),presentation,pvf,pps,shown_on:isoDate(k.fecha_mostrada),alert:text(k.alerta)});
  });
 }
 const suppliers:PriceBundle['suppliers']=[];
 for(const [name,v] of Object.entries(d)){
  if(RESERVED.has(name))continue;
  const s=v as any;if(!s||typeof s!=='object'||!Array.isArray(s.fichas))continue;
  const code=name.toLowerCase().replace(/[^a-z0-9_]/g,'_');
  if(!/^[a-z0-9_]{2,40}$/.test(code))throw new Error(`Nombre de proveedor inválido: ${name}`);
  const rows:SupplierRow[]=[];const codes=new Set<string>();
  s.fichas.forEach((f:any,i:number)=>{
   const c=typeof f?.codigo==='number'?String(f.codigo):text(f?.codigo,40);
   const product=text(f?.producto);
   if(!c||!product)throw new Error(`${name} ficha ${i+1}: falta código o producto`);
   if(codes.has(c)){warnings.push(`${name}: código ${c} repetido; se conserva el primero`);return;}
   codes.add(c);
   const where=`${name} ${c}`;
   const tiers:Tier[]=(Array.isArray(f.escalas)?f.escalas:[]).map((t:any)=>({desde:int(t?.desde)??1,precio:money(t?.precio_unitario,where),precio_ce:money(t?.precio_ce,where),descuento_pct:typeof t?.descuento_pct==='number'?t.descuento_pct:null}));
   const bonuses:Bonus[]=(Array.isArray(f.bonificaciones)?f.bonificaciones:[]).map((b:any)=>({requerida:int(b?.cantidad_requerida)??0,bonificada:int(b?.cantidad_bonificada)??0,producto:text(b?.producto)})).filter((b:Bonus)=>b.requerida>0&&b.bonificada>0);
   const price=money(f.precio,where);
   if(price==null)warnings.push(`${name}: ${product} sin precio vigente`);
   rows.push({code:c,product,line:text(f.linea),molecule:text(f.molecula),category:text(f.categoria),masterpack:int(f.masterpack),prescription:typeof f.indica_receta==='boolean'?f.indica_receta:null,
    min_expiry:month(f.vencimiento_minimo),price,list_price:money(f.precio_tachado,where),cash_price:money(f.precio_ce,where),tiers,bonuses,alert:text(f.alerta)});
  });
  suppliers.push({code,rows,carts:Array.isArray(s.carritos)?s.carritos.length:0});
 }
 if(!kairos.length&&!suppliers.some(s=>s.rows.length))throw new Error('El archivo no trae precios Kairos ni fichas de proveedor');
 return {sha256:createHash('sha256').update(buf).digest('hex'),captured_on,currency,kairos,suppliers,warnings};
}
