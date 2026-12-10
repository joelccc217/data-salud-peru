// Lector de las tablas de producción SUSALUD (B1, B2, C1, C2, D1, D2, E, G): CSV separado por ';', UTF-8, opcionalmente .gz.
// Los campos entre comillas pueden traer saltos de línea (G): se juntan las líneas hasta cerrar las comillas.
// Filtra por departamento (2 primeros dígitos del ubigeo) antes de analizar cada fila: cargar solo Loreto
// recorre el archivo nacional sin guardar el resto.
import {createGunzip} from 'node:zlib';
import {Readable} from 'node:stream';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';

export const PRODUCTION_PARSER_VERSION='3';
export const PRODUCTION_MAX_BYTES=64*1024*1024;
export const productionKinds=['B1','B2','C1','C2','D1','D2','E','G'] as const;
export type ProductionKind=typeof productionKinds[number];
export const kindLabels:Record<ProductionKind,string>={B1:'Consulta externa (atenciones y atendidos)',B2:'Consulta ambulatoria',C1:'Emergencia (atenciones y atendidos)',C2:'Emergencia',D1:'Hospitalización (servicios, camas y estancias)',
 D2:'Hospitalización (egresos)',E:'Partos',G:'Procedimientos'};
// Qué cuenta el total de cada corte.
export const totalLabels:Record<ProductionKind,string>={B1:'Atenciones',B2:'Atendidos',C1:'Atenciones',C2:'Atendidos',D1:'Egresos',D2:'Egresos',E:'Partos',G:'Procedimientos'};
// Tablas cuyas cifras se guardan como columnas (cada una puede ser NE_000x por separado).
export type MetricKind='B1'|'C1'|'D1'|'G';
export const isMetricKind=(k:string):k is MetricKind=>k==='B1'||k==='C1'||k==='D1'||k==='G';
export const metricColumns:Record<MetricKind,string[]>={
 B1:['atenciones_medicas','atenciones_no_medicas','personas'],
 C1:['atenciones','atendidos'],
 D1:['ingresos','egresos','estancias','pacientes_cama','fallecidos','camas','dias_cama_disponible'],
 G:['total']};

// Departamentos según los 2 primeros dígitos del ubigeo INEI.
export const departments:Record<string,string>={
 '01':'AMAZONAS','02':'ANCASH','03':'APURIMAC','04':'AREQUIPA','05':'AYACUCHO','06':'CAJAMARCA','07':'CALLAO','08':'CUSCO',
 '09':'HUANCAVELICA','10':'HUANUCO','11':'ICA','12':'JUNIN','13':'LA LIBERTAD','14':'LAMBAYEQUE','15':'LIMA','16':'LORETO',
 '17':'MADRE DE DIOS','18':'MOQUEGUA','19':'PASCO','20':'PIURA','21':'PUNO','22':'SAN MARTIN','23':'TACNA','24':'TUMBES','25':'UCAYALI'};
const strip=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').trim().toUpperCase();

// Acepta códigos ('16'), nombres ('Loreto') o 'todas'/'nacional'. Vacío = valor por defecto (PRODUCTION_REGIONS o Loreto).
export function parseRegions(input:string|string[]|undefined,fallback=process.env.PRODUCTION_REGIONS??'16'):string[]{
 const raw=(Array.isArray(input)?input.join(','):input??'').trim()||fallback;
 const parts=raw.split(/[,;]+/).map(strip).filter(Boolean);
 if(parts.some(p=>['TODAS','TODOS','NACIONAL','ALL','*'].includes(p)))return Object.keys(departments);
 const byName=Object.fromEntries(Object.entries(departments).map(([c,n])=>[n,c]));
 const codes=parts.map(p=>{const c=/^\d{1,2}$/.test(p)?p.padStart(2,'0'):byName[p];if(!c||!departments[c])throw new Error('Región desconocida: '+p);return c;});
 return [...new Set(codes)].sort();
}

// Separa una línea CSV con ';' respetando comillas dobles ("" = comilla literal).
export function splitLine(line:string):string[]{
 if(!line.includes('"'))return line.split(';');
 const out:string[]=[];let cur='',q=false;
 for(let i=0;i<line.length;i++){
  const ch=line[i];
  if(q){if(ch==='"'){if(line[i+1]==='"'){cur+='"';i++;}else q=false;}else cur+=ch;}
  else if(ch==='"')q=true;else if(ch===';'){out.push(cur);cur='';}else cur+=ch;
 }
 out.push(cur);return out;
}

const base=['ANHO','MES','UBIGEO','DEPARTAMENTO','PROVINCIA','DISTRITO','SECTOR','CATEGORIA','CO_IPRESS','RAZON_SOC'];
const headers:Record<string,string[]>={
 B1:[...base,'TIPO_SEXO','GRUPO_EDAD','ATENC_MEDICAS','ATENC_NO_MEDICAS','PERSONAS_ATENDIDAS'],
 D1:[...base,'ID_HOSPITALIZACION','HOSPITALIZACION','NRO_TOTAL_HOSPIT_ING','NRO_TOTAL_HOSPIT_EGR','NRO_TOTAL_ESTANCIAS','NRO_TOTAL_PACIENTES_CAMAS','NRO_TOTAL_CAMAS','DIAS_CAMA_DISPONIBLE','NRO_TOTAL_FALLECIDOS'],
 C1:[...base,'SEXO','EDAD','NRO_TOTAL_ATENCIONES','NRO_TOTAL_ATENDIDOS'],
 // Variante con los nombres del diccionario C1.
 C1b:[...base,'TIPO_SEXO','GRUPO_EDAD','NRO_TOTAL_ATENCIONES','NRO_TOTAL_ATENDIDOS'],
 G:[...base,'ID_PROCEDIMIENTO','PROCEDIMIENTO','TOTAL','ID_CODIGO','DES_DESCRIPCION'],
 B2:['ANHO','MES','UBIGEO','DEPARTAMENTO','PROVINCIA','DISTRITO','SECTOR','CATEGORIA','CO_IPRESS','RAZON_SOC','SEXO','EDAD','DIAGNOSTICO','NU_TOTAL_ATENDIDOS'],
 C2D2:['ANHO','MES','UBIGEO','DEPARTAMENTO','PROVINCIA','DISTRITO','SECTOR','CATEGORIA','CO_IPRESS','RAZON_SOC','SEXO','EDAD','ID_DIGNOSTICO','DIGNOSTICO','NU_TOTAL_ATENDIDOS'],
 E:['ANHO','MES','UBIGEO','DEPARTAMENTO','PROVINCIA','DISTRITO','SECTOR','CATEGORIA','CO_IPRESS','RAZON_SOC','ID_PARTO','TIPO_PARTO','PARTOS_TOTAL','PARTOS_VIVOS','PARTOS_MUERTOS']};

// El diccionario D1 llama NRO_TOTAL_CAMAS_DISPONIB a la columna que el archivo publica como DIAS_CAMA_DISPONIBLE.
const aliases:Record<string,string>={NRO_TOTAL_CAMAS_DISPONIB:'DIAS_CAMA_DISPONIBLE'};
// C2 y D2 tienen la misma cabecera: el tipo sale del nombre del archivo o se indica explícitamente.
export function detectKind(header:string[],filename:string,explicit?:string):ProductionKind{
 const h=header.map(c=>aliases[c]??c).join(';');
 const fromName=/(?:^|[_\-\s])(B1|B2|C1|C2|D1|D2|E|G)(?:[_\-\s.]|$)/i.exec(filename)?.[1]?.toUpperCase() as ProductionKind|undefined;
 const wanted=(explicit?.toUpperCase()||fromName) as ProductionKind|undefined;
 const shape=(Object.keys(headers) as string[]).find(k=>headers[k].join(';')===h)?.replace(/b$/,'');
 if(!shape)throw new Error('Cabecera no reconocida. Se esperaba una tabla B1, B2, C1, C2, D1, D2, E o G de SUSALUD.');
 if(shape==='C2D2'){if(wanted!=='C2'&&wanted!=='D2')throw new Error('C2 y D2 tienen la misma estructura: indica el tipo o conserva C2/D2 en el nombre del archivo.');return wanted;}
 if(wanted&&wanted!==shape)throw new Error(`El archivo tiene estructura ${shape} pero se indicó ${wanted}.`);
 return shape as ProductionKind;
}

export type IpressRow={ipress_code:string;name:string;sector:string;categoria:string;ubigeo:string;departamento:string;provincia:string;distrito:string;status:'reporto'|'NE_0001'|'NE_0002'};
export type Births={partos:number;vivos:number|null;muertos:number|null};
// Cifras de B1/C1/D1/G en el orden de metricColumns; null = NE_000x en alguna fila sumada (sin dato, nunca cero).
// D1: camas y días-cama son existencias del servicio: si SUSALUD repite el servicio en varias filas con las mismas
// camas, se cuentan una sola vez (se suman solo pares camas/días-cama distintos).
export type MetricFact={v:(number|null)[];cap?:Set<string>};
export type RegionData={code:string;name:string;rowsRead:number;total:number;ipress:Map<string,IpressRow>;
 morbidity:Map<string,number>;births:Map<string,Births>;metrics:Map<string,MetricFact>;issues:Record<Issue,number>;mixed:Set<string>;warnings:string[]};
type Issue='badRow'|'badValue'|'badSex'|'badAge'|'badDx'|'badType'|'partialBirths'|'badService'|'badProcedure'|'partialMetrics'|'repeatedBeds';
const issueText:Record<Issue,string>={badRow:'filas con número de columnas distinto a la cabecera se omitieron.',badSex:'filas con sexo fuera de 1/2 se omitieron.',
 badAge:'filas con grupo de edad fuera de 1–15 se omitieron.',badDx:'filas con código CIE-10 vacío o inválido se omitieron.',badType:'filas de partos sin tipo válido se guardaron como "tipo no especificado".',
 badValue:'filas con cantidades no numéricas se omitieron.',partialBirths:'filas de partos con total pero sin nacidos vivos/muertos (NE_000x) se guardaron con esos campos vacíos.',
 badService:'filas sin código de servicio (UPS) válido se omitieron.',badProcedure:'filas sin código de procedimiento válido se omitieron.',
 partialMetrics:'filas tienen algunas cifras con NE_000x: esas cifras quedan como "sin dato" en su registro.',
 repeatedBeds:'filas repiten un servicio con las mismas camas y días-cama: esas existencias se cuentan una sola vez.'};
export type ProductionBundle={kind:ProductionKind;period:string;filename:string;sha256:string;bytes:number;original:Buffer;
 regions:Map<string,RegionData>;requested:string[];rowsRead:number;rowsMatched:number;cie10:Map<string,string>;services:Map<string,string>;procedures:Map<string,string>;warnings:string[];fingerprint:string};

const NE=/^NE_000[12]$/;
// Enteros; B1 trae a veces '544,00': se acepta solo si los decimales son cero.
const int=(s:string)=>{const m=/^(\d{1,9})(?:[.,]0+)?$/.exec(s);return m?Number(m[1]):NaN;};
const clean=(s:string)=>s.replace(/\s+/g,' ').trim();
const oddQuotes=(s:string)=>{let n=0;for(let i=s.indexOf('"');i>=0;i=s.indexOf('"',i+1))n++;return n%2===1;};
// Columnas (índice en la fila) de cada cifra de B1/D1/G, en el orden de metricColumns.
const metricIdx:Record<MetricKind,number[]>={B1:[12,13,14],C1:[12,13],D1:[12,13,14,15,18,16,17],G:[12]};

export async function parseProduction(original:Buffer,filename:string,regions:string[],explicitKind?:string):Promise<ProductionBundle>{
 if(!original.length)throw new Error('Archivo vacío');
 if(original.length>PRODUCTION_MAX_BYTES)throw new Error('Máximo 64 MB (sube el .csv.gz original)');
 const gz=original[0]===0x1f&&original[1]===0x8b;
 const input=gz?Readable.from([original]).pipe(createGunzip()):Readable.from([original]);
 const rl=createInterface({input,crlfDelay:Infinity});
 const wanted=new Set(regions);
 const out=new Map<string,RegionData>();
 const cie10=new Map<string,string>(),services=new Map<string,string>(),procedures=new Map<string,string>();
 let badIpress=0,badColumns=0;
 let kind:ProductionKind|undefined,header:string[]|undefined,period='',rowsRead=0,rowsMatched=0,line=0,pending='';
 for await(const physical of rl){
  line++;
  // Un registro con comillas abiertas sigue en la línea siguiente.
  const raw=pending?pending+'\n'+physical:physical;
  if(raw.includes('"')&&oddQuotes(raw)){pending=raw;continue;}
  pending='';
  if(!header){header=splitLine(raw.replace(/^﻿/,'')).map(s=>s.trim().toUpperCase());kind=detectKind(header,filename,explicitKind);continue;}
  if(!raw)continue;
  rowsRead++;
  // UBIGEO es el tercer campo y nunca va entre comillas: se filtra sin analizar la fila completa.
  const a=raw.indexOf(';'),b=raw.indexOf(';',a+1);
  if(!wanted.has(raw.slice(b+1,b+3)))continue;
  const f=splitLine(raw);
  if(f.length!==header!.length){badColumns++;continue;}
  const p=`${f[0]}-${f[1].padStart(2,'0')}`;
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(p))throw new Error(`Periodo inválido en la línea ${line}: ${f[0]}/${f[1]}`);
  if(!period)period=p;else if(period!==p)throw new Error(`El archivo mezcla periodos (${period} y ${p}). Cada carga debe ser de un solo mes.`);
  const ubigeo=f[2].trim(),code=f[8].trim();
  if(!/^\d{6}$/.test(ubigeo)||!/^\d{8}$/.test(code)){badIpress++;continue;}
  rowsMatched++;
  const dep=ubigeo.slice(0,2);
  let r=out.get(dep);
  if(!r){r={code:dep,name:departments[dep],rowsRead:0,total:0,ipress:new Map(),morbidity:new Map(),births:new Map(),metrics:new Map(),
   issues:{badRow:0,badValue:0,badSex:0,badAge:0,badDx:0,badType:0,partialBirths:0,badService:0,badProcedure:0,partialMetrics:0,repeatedBeds:0},mixed:new Set(),warnings:[]};out.set(dep,r);}
  r.rowsRead++;
  // El estado de la fila lo define la cantidad principal (atendidos, egresos o partos totales). En B1/D1/G la fila
  // es "sin dato" solo si todas sus cifras son NE_000x.
  const mk=isMetricKind(kind!)?kind as MetricKind:undefined;
  const cells=mk?metricIdx[mk].map(i=>f[i].trim()):[];
  const main=(kind==='E'?f[12]:f[f.length-1]).trim();
  const ne=mk?(cells.every(x=>NE.test(x))?cells[0]:undefined):NE.test(main)?main:undefined;
  const prev=r.ipress.get(code);
  const status:IpressRow['status']=ne?(ne.trim() as 'NE_0001'|'NE_0002'):'reporto';
  if(!prev)r.ipress.set(code,{ipress_code:code,name:f[9].trim(),sector:f[6].trim(),categoria:f[7].trim(),ubigeo,departamento:f[3].trim(),provincia:f[4].trim(),distrito:f[5].trim(),status});
  else if(prev.status!==status){r.mixed.add(code);if(status==='reporto')prev.status='reporto';}
  if(ne)continue;
  if(mk){
   const vals=cells.map(x=>NE.test(x)?null:int(x));
   if(vals.some(v=>Number.isNaN(v))){r.issues.badValue++;continue;}
   let key:string;
   if(mk==='B1'||mk==='C1'){
    const sexo=int(f[10].trim()),edad=int(f[11].trim());
    if(sexo!==1&&sexo!==2){r.issues.badSex++;continue;}
    if(!(edad>=1&&edad<=15)){r.issues.badAge++;continue;}
    key=code+'|'+sexo+'|'+edad;
   }else{
    const svc=f[mk==='D1'?10:13].trim(),svcName=clean(f[mk==='D1'?11:14]);
    if(!/^\d{6}$/.test(svc)){r.issues.badService++;continue;}
    if(svcName&&!services.has(svc))services.set(svc,svcName);
    if(mk==='G'){
     const proc=f[10].trim().toUpperCase(),procName=clean(f[11]);
     if(!/^[0-9A-Z][0-9A-Z._]{1,19}$/.test(proc)){r.issues.badProcedure++;continue;}
     if(procName&&!procedures.has(proc))procedures.set(proc,procName);
     key=code+'|'+proc+'|'+svc;
    }else key=code+'|'+svc;
   }
   if(vals.some(v=>v===null))r.issues.partialMetrics++;
   const prevFact=r.metrics.get(key);
   const flows=mk==='D1'?5:vals.length;
   if(!prevFact){
    const fact:MetricFact={v:[...vals]};
    if(mk==='D1')fact.cap=new Set([vals[5]+'|'+vals[6]]);
    r.metrics.set(key,fact);
   }else{
    for(let i=0;i<flows;i++){const a=prevFact.v[i],b=vals[i];prevFact.v[i]=a===null||b===null?null:a+b;}
    if(mk==='D1'){
     const pair=vals[5]+'|'+vals[6];
     if(prevFact.cap!.has(pair))r.issues.repeatedBeds++;
     else{prevFact.cap!.add(pair);for(const i of [5,6]){const a=prevFact.v[i],b=vals[i];prevFact.v[i]=a===null||b===null?null:a+b;}}
    }
   }
   // Total del corte: atenciones (B1: médicas + no médicas), egresos (D1) o procedimientos (G), solo cifras con dato.
   r.total+=mk==='B1'?(vals[0]??0)+(vals[1]??0):mk==='C1'?(vals[0]??0):mk==='D1'?(vals[1]??0):(vals[0]??0);
   continue;
  }
  if(kind==='E'){
   let t=int(f[10].trim());const n=int(main),[v,m]=[f[13],f[14]].map(x=>NE.test(x.trim())?null:int(x.trim()));
   if(Number.isNaN(n)||Number.isNaN(v)||Number.isNaN(m)){r.issues.badValue++;continue;}
   if(t!==1&&t!==2){r.issues.badType++;t=0;}
   if(v===null||m===null)r.issues.partialBirths++;
   const k=code+'|'+t,acc=r.births.get(k)??{partos:0,vivos:0,muertos:0};
   acc.partos+=n;acc.vivos=acc.vivos===null||v===null?null:acc.vivos+v;acc.muertos=acc.muertos===null||m===null?null:acc.muertos+m;r.births.set(k,acc);r.total+=n;
  }else{
   const sexo=int(f[10].trim()),edad=int(f[11].trim()),n=int(main);
   const dx=f[12].trim().toUpperCase();
   if(sexo!==1&&sexo!==2){r.issues.badSex++;continue;}
   if(!(edad>=1&&edad<=15)){r.issues.badAge++;continue;}
   if(!/^[A-Z][0-9A-Z.]{1,9}$/.test(dx)){r.issues.badDx++;continue;}
   if(Number.isNaN(n)){r.issues.badValue++;continue;}
   if(kind!=='B2'){const name=f[13].trim();if(name&&!cie10.has(dx))cie10.set(dx,name);}
   const k=code+'|'+sexo+'|'+edad+'|'+dx;
   r.morbidity.set(k,(r.morbidity.get(k)??0)+n);r.total+=n;
  }
 }
 if(pending)badColumns++;
 if(!kind)throw new Error('Archivo sin cabecera');
 if(!rowsMatched)throw new Error('El archivo no tiene filas para la región seleccionada ('+regions.map(c=>departments[c]).join(', ')+').');
 const warnings:string[]=[];
 const fmt=(n:number)=>n.toLocaleString('es-PE');
 if(badColumns)warnings.push(`${fmt(badColumns)} filas con número de columnas distinto a la cabecera se omitieron.`);
 if(badIpress)warnings.push(`${fmt(badIpress)} filas sin ubigeo o código IPRESS válido se omitieron.`);
 for(const r of out.values()){
  for(const [k,n] of Object.entries(r.issues))if(n)r.warnings.push(`${fmt(n)} ${issueText[k as Issue]}`);
  if(r.mixed.size)r.warnings.push(`${fmt(r.mixed.size)} IPRESS tienen a la vez cifras y marca NE_000x; se consideran como "reportó".`);
 }
 const missing=regions.filter(c=>!out.has(c));
 if(missing.length&&missing.length<regions.length)warnings.push('Sin filas para: '+missing.map(c=>departments[c]).join(', ')+'.');
 const sha256=createHash('sha256').update(original).digest('hex');
 const fingerprint=createHash('sha256').update([sha256,kind,period,regions.join(','),PRODUCTION_PARSER_VERSION].join('|')).digest('hex');
 return {kind,period,filename,sha256,bytes:original.length,original,regions:out,requested:regions,rowsRead,rowsMatched,cie10,services,procedures,warnings,fingerprint};
}

export function summarize(b:ProductionBundle){
 return {kind:b.kind,label:kindLabels[b.kind],totalLabel:totalLabels[b.kind],period:b.period,filename:b.filename,bytes:b.bytes,rowsRead:b.rowsRead,rowsMatched:b.rowsMatched,warnings:b.warnings,fingerprint:b.fingerprint,
  regions:[...b.regions.values()].sort((x,y)=>x.code.localeCompare(y.code)).map(r=>{const s=[...r.ipress.values()];return {code:r.code,name:r.name,rows:r.rowsRead,facts:factCount(b.kind,r),total:r.total,warnings:r.warnings,
   ipress:s.length,reported:s.filter(i=>i.status==='reporto').length,ne0001:s.filter(i=>i.status==='NE_0001').length,ne0002:s.filter(i=>i.status==='NE_0002').length,
   private:s.filter(i=>i.sector==='PRIVADO').length};})};
}

export const factCount=(kind:ProductionKind,r:RegionData)=>kind==='E'?r.births.size:isMetricKind(kind)?r.metrics.size:r.morbidity.size;
