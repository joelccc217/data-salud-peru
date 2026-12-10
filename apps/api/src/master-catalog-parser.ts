import ExcelJS from 'exceljs';
import {createHash} from 'node:crypto';

export const MAX_CATALOG_BYTES=16*1024*1024;
export const catalogs={
 cie10:{label:'CIE10',headers:['CODIGOCIE10','NOMBRECIE10','SEXO','EDAD','SITUACION'],code:0,name:1,scope:-1},
 cobertura:{label:'Subtipo de cobertura',headers:['CODIGO TIPO COBERTURA','CODIGO SUBTIPO COBERTURA','DESCRIPCION SUBTIPO COBERTURA','SITUACION'],code:1,name:2,scope:0},
 cum:{label:'Producto CUM-SEPS',headers:['CODIGOPRODUCTO','NOMBREPRODUCTO','DSC_PA','DSC_FFAR','MEDIDA','UNI_MED','DSC_UPOS','DSC_FPRES','UNI_REP','DSC_FABR','DSC_REPR','ATC','DSC_ATC'],code:0,name:1,scope:-1},
 gtin:{label:'GTIN',headers:['CODIGO','TIPOCODIGO','TIPOPRODUCTO','NOMBRE','DENOMINACIONCOMUN','CONCENTRACION','FORMAFARMACEUTICA','FORMAFARMACEUTICASIMP','LABORATORIO','PAIS','PRESENTACION','UNIDADENVASE','SITUACION','NUMREGISTROSANITARIO'],code:0,name:3,scope:-1},
 ean13:{label:'EAN13',headers:['CODIGOEAN13','Tipo','Nom_Prod','Concent','Nom_Form_Farm','Nom_Form_Farm_Simplif','Presentac','Fracciones','Fec_Vcto_Reg_Sanitario','Num_RegSan','Nom_Titular'],code:0,name:2,scope:-1}
} as const;
export type CatalogKind=keyof typeof catalogs;
export function isCatalog(k:string):k is CatalogKind{return Object.hasOwn(catalogs,k);}
export type CatalogRow={code:string;scope:string;match:string;name:string;attributes:string[]};
const MAX_ROWS=100000;
function csv(input:string):string[][]{
 const rows:string[][]=[];let row:string[]=[],field='',quoted=false,closed=false;
 const pushField=()=>{row.push(field);field='';closed=false;};
 const pushRow=()=>{pushField();if(row.some(v=>v.trim()))rows.push(row);row=[];if(rows.length>MAX_ROWS+1)throw new Error('Máximo 100.000 registros');};
 for(let i=0;i<input.length;i++){
  const c=input[i];
  if(quoted){if(c==='"'){if(input[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
  if(c===','){pushField();continue;}
  if(c==='\r'||c==='\n'){if(c==='\r'&&input[i+1]==='\n')i++;pushRow();continue;}
  if(closed)throw new Error('CSV: texto después de comillas de cierre');
  if(c==='"'&&!field){quoted=true;continue;}
  if(c==='"')throw new Error('CSV: comillas inválidas');
  field+=c;
 }
 if(quoted)throw new Error('CSV: comillas sin cerrar');
 if(field||row.length||closed)pushRow();return rows;
}
export async function parseCatalog(kind:CatalogKind,filename:string,body:Buffer){
 if(!body.length||body.length>MAX_CATALOG_BYTES)throw new Error('Archivo vacío o superior a 16 MB');
 const cfg=catalogs[kind];let raw:string[][];
 if(kind==='gtin'){
  if(!filename.toLowerCase().endsWith('.xlsx'))throw new Error('GTIN requiere el archivo XLSX');
  const book=new ExcelJS.Workbook();await book.xlsx.load(body as unknown as Parameters<typeof book.xlsx.load>[0]);
  const sheet=book.getWorksheet('TS_GTIN');if(!sheet)throw new Error('Falta la hoja TS_GTIN');
  if(sheet.rowCount>MAX_ROWS+1||sheet.columnCount>cfg.headers.length)throw new Error('Dimensiones de hoja inválidas');
  raw=[];sheet.eachRow((r)=>{const v=cfg.headers.map((_,i)=>r.getCell(i+1).text);if(v.some(x=>x.trim()))raw.push(v);});
 }else{
  if(!filename.toLowerCase().endsWith('.csv'))throw new Error('Se requiere CSV UTF-8');
  raw=csv(new TextDecoder('utf-8',{fatal:true}).decode(body));
 }
 const header=raw.shift()?.map(x=>x.trim());
 if(!header||header.length!==cfg.headers.length||header.some((v,i)=>v.toUpperCase()!==cfg.headers[i].toUpperCase()))throw new Error('Cabecera no corresponde al catálogo seleccionado');
 const fields=header.filter((_,i)=>i!==cfg.code&&i!==cfg.name&&i!==cfg.scope);
 const rows:CatalogRow[]=[],seen=new Set<string>(),keys=new Set<string>();let duplicates=0,repeatedCodes=0;
 for(const [i,values] of raw.entries()){
  if(values.length!==header.length)throw new Error('Cantidad de columnas inválida en fila '+(i+2));
  const v=values.map(x=>x.trim());if(v.some(x=>x.includes('\0')||x.length>10000))throw new Error('Campo inválido en fila '+(i+2));
  const code=v[cfg.code],name=v[cfg.name],scope=cfg.scope<0?'':v[cfg.scope];
  if(!code||!name||(cfg.scope>=0&&!scope))throw new Error('Código, descripción o tipo vacío en fila '+(i+2));
  const exact=JSON.stringify(v);if(seen.has(exact)){duplicates++;continue;}seen.add(exact);
  const match=kind==='cie10'?code.toUpperCase().replace(/\./g,''):code;
  const key=JSON.stringify([scope,match]);if(keys.has(key)){
   repeatedCodes++;if(kind==='cie10'||kind==='cobertura'||kind==='gtin')throw new Error('Código ambiguo: '+code);
  }keys.add(key);
  rows.push({code,scope,match,name,attributes:v.filter((_,j)=>j!==cfg.code&&j!==cfg.name&&j!==cfg.scope)});
 }
 if(!rows.length)throw new Error('Catálogo sin registros');
 return {kind,fields,rows,duplicates,repeatedCodes,sha256:createHash('sha256').update(body).digest('hex')};
}
