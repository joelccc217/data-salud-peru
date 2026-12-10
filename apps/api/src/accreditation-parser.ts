import ExcelJS from 'exceljs';
import {createHash} from 'node:crypto';

export const kinds=['transaccion','nivel','autoridad','ejecutora','mensual','region','subcobertura','producto','diaria'] as const;
export type Kind=typeof kinds[number];
type Dims=Record<string,string>;
export type Fact={dimensions:Dims; acreditaciones:number; acreditados:number|null};
type Source={kind:Kind;filename:string;sha256:string;original:Buffer;facts:Fact[];total:number;declared:number|null;periods:string[]};
export type Scope={region:string;province:string;district:string;year:number};
export const NATIONAL='NACIONAL';
export const PARSER_VERSION='2';
const envInt=(name:string,fallback:number)=>{const n=Number(process.env[name]);return Number.isInteger(n)&&n>0?n:fallback;};
export const MAX_FILE_BYTES=envInt('IMPORT_MAX_FILE_MB',15)*1048576;
const MAX_ROWS=envInt('IMPORT_MAX_ROWS',250000);
// Filtros de QlikView que no figuran en los archivos y el usuario declara. Cortes con filtros distintos nunca se consolidan.
export const filterKeys=['iafas','ambito','institucion','transaccion','nivel','categoria','unidad_ejecutora','genero'] as const;
export type Filters=Partial<Record<typeof filterKeys[number],string>>;
const months=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
export const sha=(x:Buffer|string)=>createHash('sha256').update(x).digest('hex');
const clean=(v:unknown)=>String(v??'').trim();
const norm=(v:unknown)=>clean(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
const period=(s:string)=>/^20\d{2}(0[1-9]|1[0-2])$/.test(s);
const fmt=(s:string)=>s.slice(0,4)+'-'+s.slice(4);
function fail(message:string):never{throw new Error(message);}
function qty(v:string):number|null {
 if(!v||v==='-'||v==='–')return null;
 if(!/^\d+$|^\d{1,3}(,\d{3})+$/.test(v))fail('Cantidad no reconocida: '+v);
 const n=Number(v.replace(/,/g,''));if(!Number.isSafeInteger(n)||n<0)fail('Cantidad inválida');return n;
}
function code(v:string){if(!/^\d{1,8}$/.test(v))fail('Código IPRESS inválido: '+v);return v.padStart(8,'0');}
function identify(h:string[],h2:string[]):Kind{
 if(h[0]==='AMBITO'&&h[1]==='COD IPRESS')return 'transaccion';
 if(h[0]==='NIVEL'&&h2[0]==='REGION')return 'nivel';
 if(h[0]==='AUTORIDAD SANITARIA')return 'autoridad';
 if(h[0]==='STD_CO_IPRESSCODE'&&h[2]==='UNIDAD EJECUTORA')return 'ejecutora';
 if(h[1]==='PERIODO'&&h2[0]==='COD IPRESS')return 'mensual';
 if(h[0]==='REGION'&&h[1]==='PERIODO')return 'region';
 if(h[0]==='CO_IAFAS'&&h[2]==='SUB COBERTURAS')return 'subcobertura';
 if(h[0]==='CO_IAFAS'&&h[2]==='PRODUCTOS')return 'producto';
 if(h[0]==='ANO'&&h[1]==='MES'&&h[6]==='CODIGO')return 'diaria';
 return fail('Formato QlikView no reconocido');
}
export async function parseSource(filename:string,original:Buffer):Promise<Source>{
 const workbook=new ExcelJS.Workbook();
 await workbook.xlsx.load(original as unknown as Parameters<typeof workbook.xlsx.load>[0]);
 if(workbook.worksheets.length!==1)fail('Se esperaba una hoja en '+filename);
 const sheet=workbook.worksheets[0];
 if(sheet.rowCount>MAX_ROWS||sheet.columnCount>120)fail('Archivo excede límites de esta versión ('+MAX_ROWS+' filas)');
 const rows:string[][]=[];
 sheet.eachRow((row)=>{const a=Array.from({length:sheet.columnCount},(_,i)=>clean(row.getCell(i+1).text));if(a.some(Boolean))rows.push(a);});
 const h=rows[0]?.map(norm)??[], h2=rows[1]?.map(norm)??[];
 const kind=identify(h,h2);
 const facts:Fact[]=[]; const keys=new Set<string>(); let declared:number|null=null;
 const periods=[...new Set(h.filter(period))].sort();
 function add(dimensions:Dims,a:string,b?:string,keepEmpty=false){
  const x=qty(a),y=b===undefined?null:qty(b);
  if(x===null&&y===null&&!keepEmpty)return;
  const key=JSON.stringify(dimensions);
  if(keys.has(key))fail('Dimensión duplicada en '+filename+': '+key);keys.add(key);
  facts.push({dimensions,acreditaciones:x??0,acreditados:y});
 }
 for(const v of rows.slice(kind==='mensual'||kind==='nivel'?2:1)){
  if(kind==='transaccion'){
   if(!v[1])fail('Fila sin código IPRESS en '+filename);
   h.forEach((p,i)=>{if(period(p))add({ambito:norm(v[0]),codigo:code(v[1]),ipress:v[2],transaccion:v[3],periodo:fmt(p)},v[i]);});
  }else if(kind==='mensual'){
   if(!v[0])fail('Fila sin código IPRESS en '+filename);
   h.forEach((p,i)=>{if(period(p)&&h2[i]==='# ACREDITACIONES'){
    if(h[i+1]!==p||h2[i+1]!=='# ACREDITADOS')fail('Pareja de métricas inválida');
    add({codigo:code(v[0]),ipress:v[1],periodo:fmt(p)},v[i],v[i+1]);
   }});
  }else if(kind==='region'){
   h.forEach((p,i)=>{if(period(p))add({region:norm(v[0]),periodo:fmt(p)},v[i]);});
  }else if(kind==='nivel'){
   h.forEach((p,i)=>{if(h2[i]==='# ACREDITACIONES'){if(h2[i+1]!=='# ACREDITADOS')fail('Pareja de métricas inválida');add({region:norm(v[0]),nivel:rows[0][i]},v[i],v[i+1]);}});
  }else if(kind==='autoridad'){
   add({autoridad:v[0],ipress:v[1]},v[2],v[3]);
  }else if(kind==='ejecutora'){
   add({codigo:code(v[0]),region:norm(v[1]),ejecutora:v[2],ipress:v[3]},v[4],v[5]);
  }else if(kind==='producto'||kind==='subcobertura'){
   if(!v[0]&&!v[1]&&!v[2]){if(declared!==null)fail('Más de un total general');declared=qty(v[3]);continue;}
   add({codigo_iafas:v[0],iafas:v[1],[kind]:v[2]},v[3]);
  }else{
   const y=Number(v[0]),m=months.indexOf(v[1].toLowerCase())+1;
   if(!Number.isInteger(y)||y<2000||y>2100||!m)fail('Fecha inválida en '+filename);
   const p=y+'-'+String(m).padStart(2,'0');
   h.forEach((d,i)=>{if(!/^\d{2}$/.test(d)||i<9)return;const x=qty(v[i]);if(x===null||x===0)return;
    const day=Number(d);if(day<1||day>new Date(Date.UTC(y,m,0)).getUTCDate())fail('Día inválido con cantidad');
    add({codigo:code(v[6]),ipress:v[7],categoria:v[2],region:norm(v[3]),provincia:norm(v[4]),distrito:norm(v[5]),periodo:p,fecha:p+'-'+d},v[i]);
   });
  }
 }
 if(!facts.length && kind!=='autoridad' && kind!=='ejecutora')fail('Sin registros en '+filename);
 const total=facts.reduce((a,b)=>a+b.acreditaciones,0);
 if(!Number.isSafeInteger(total))fail('Total fuera de rango');
 return {kind,filename,sha256:sha(original),original,facts,total,declared,periods};
}
export async function parseBundle(input:unknown){
 const b=input as {scope?:Partial<Scope>;filters?:Record<string,unknown>;dataAsOf?:unknown;files?:{name?:string;content?:string}[]};
 if(!b||!b.scope||!Array.isArray(b.files)||b.files.length!==9)fail('Selecciona los nueve reportes de una misma descarga y ubicación');
 const region=norm(b.scope.region);
 const scope:Scope={region:!region||region==='PERU'?NATIONAL:region,province:norm(b.scope.province),district:norm(b.scope.district),year:Number(b.scope.year)};
 const national=scope.region===NATIONAL;
 if((national&&scope.province)||scope.region.length>100||scope.province.length>100||scope.district.length>100||!Number.isInteger(scope.year)||scope.year<2000||scope.year>2100||(scope.district&&!scope.province))fail('Ubicación o año inválido');
 const sources:Source[]=[];
 for(const f of b.files){
  const mb=MAX_FILE_BYTES/1048576;
  if(typeof f.name!=='string'||f.name.length>240||!f.name.toLowerCase().endsWith('.xlsx')||typeof f.content!=='string'||f.content.length>Math.ceil(MAX_FILE_BYTES*4/3)+4)fail('Archivo inválido o mayor de '+mb+' MB');
  const bytes=Buffer.from(f.content,'base64');
  if(bytes.length>MAX_FILE_BYTES)fail('Archivo mayor de '+mb+' MB');
  const s=await parseSource(f.name,bytes);
  if(sources.some(x=>x.kind===s.kind))fail('Se repite el tipo de reporte '+s.kind);
  sources.push(s);
 }
 const get=(k:Kind)=>sources.find(s=>s.kind===k)!;
 const daily=get('diaria'),monthly=get('mensual'),tx=get('transaccion'),reg=get('region');
 const p=monthly.periods;
 if(!p.length||p.some(x=>!x.startsWith(String(scope.year)))||JSON.stringify(p)!==JSON.stringify(tx.periods)||JSON.stringify(p)!==JSON.stringify(reg.periods))fail('Los periodos de los reportes mensuales no coinciden con el año seleccionado');
 for(const f of daily.facts){const d=f.dimensions;if((!national&&d.region!==scope.region)||(scope.province&&d.provincia!==scope.province)||(scope.district&&d.distrito!==scope.district)||!p.includes(d.periodo.replace('-','')))fail('El archivo diario contradice la ubicación o periodo declarado');}
 if(!national)for(const k of ['region','nivel','ejecutora'] as const)if(get(k).facts.some(f=>f.dimensions.region!==scope.region))fail('Región no coincide en reporte '+k);
 const ambitos=new Map<string,Set<string>>();
 for(const f of tx.facts){const d=f.dimensions;const set=ambitos.get(d.codigo)??new Set<string>();set.add(d.ambito);ambitos.set(d.codigo,set);}
 for(const f of [...monthly.facts,...daily.facts]){const a=ambitos.get(f.dimensions.codigo);f.dimensions.ambito=a?.size===1?[...a][0]:'NO DETERMINADO';}
 const warnings:string[]=[];
 const sumMap=(s:Source,key:(d:Dims)=>string)=>{const m=new Map<string,number>();for(const f of s.facts){const k=key(f.dimensions);m.set(k,(m.get(k)??0)+f.acreditaciones);}return m;};
 const compare=(a:Source,b:Source,key:(d:Dims)=>string,label:string)=>{
  const x=sumMap(a,key),y=sumMap(b,key);const diff=[...new Set([...x.keys(),...y.keys()])].filter(k=>(x.get(k)??0)!==(y.get(k)??0));
  if(diff.length)warnings.push(label+': '+diff.length+' diferencias. '+diff.slice(0,5).map(k=>k+' ('+(x.get(k)??0)+' vs '+(y.get(k)??0)+')').join('; '));
 };
 compare(monthly,daily,d=>d.codigo+' '+d.periodo,'Mensual vs diaria');
 compare(monthly,tx,d=>d.codigo+' '+d.periodo,'Mensual vs transacción');
 compare(monthly,reg,d=>d.periodo,'Mensual vs región');
 compare(get('autoridad'),get('ejecutora'),d=>norm(d.ipress),'Autoridad vs ejecutora por nombre');
 compare(get('producto'),get('subcobertura'),d=>norm(d.iafas),'Producto vs subcobertura por nombre');
 for(const k of ['nivel','region','subcobertura','producto'] as const){const s=get(k);if(s.total!==monthly.total)warnings.push(k+' total '+s.total+' vs mensual '+monthly.total);if(s.declared!==null&&s.declared!==s.total)warnings.push(k+' total declarado '+s.declared+' vs detalle '+s.total);}
 warnings.push('Los filtros originales de QlikView no están incluidos en todos los archivos. Confirma que los nueve pertenecen al mismo ámbito y periodo. No sumar reportes entre sí ni acreditados entre periodos.');
 const summaries=sources.map(s=>({kind:s.kind,filename:s.filename,rows:s.facts.length,total:s.total,declared:s.declared}));
 const filters=parseFilters(b.filters);
 const dataAsOf=parseAsOf(b.dataAsOf,scope.year);
 const files=sources.map(s=>s.kind+':'+s.sha256).sort();
 // Sin filtros se conserva la huella anterior para seguir detectando duplicados de cortes ya cargados.
 const fingerprint=sha(JSON.stringify(Object.keys(filters).length?{scope,filters,files}:{scope,files}));
 return {scope,filters,dataAsOf,sources,summaries,warnings,fingerprint,periods:p};
}
function parseFilters(input:unknown):Filters{
 if(input===undefined||input===null)return {};
 if(typeof input!=='object'||Array.isArray(input))fail('Filtros inválidos');
 const out:Filters={};
 for(const [k,v] of Object.entries(input as Record<string,unknown>)){
  if(!filterKeys.some(x=>x===k))fail('Filtro no reconocido: '+k);
  const value=norm(v);
  if(value.length>150)fail('Filtro demasiado largo: '+k);
  if(value)out[k as keyof Filters]=value;
 }
 return Object.fromEntries(Object.entries(out).sort(([a],[b])=>a<b?-1:1)) as Filters;
}
function parseAsOf(input:unknown,year:number):string{
 const today=new Date(Date.now()-5*3600000).toISOString().slice(0,10);
 if(input===undefined||input===null||input==='')return today;
 const v=String(input);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(v))fail('Fecha de corte inválida');
 const d=new Date(v+'T00:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)fail('Fecha de corte inválida');
 if(v>today)fail('La fecha de corte no puede ser futura');
 if(Number(v.slice(0,4))<year)fail('La fecha de corte es anterior al año de los datos');
 return v;
}
