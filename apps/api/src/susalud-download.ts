// Descarga directa de la producción SUSALUD desde datos.susalud.gob.pe: el servidor baja el CSV del mes, lo comprime
// (como el .csv.gz que se sube a mano) y lo deja listo para la misma cola de previsualizar e importar.
// Nombres publicados: <prefijo de la tabla><AAAA>_<MM>.csv, p. ej. Consulta_D2_Hospitalizaciones_Morbilidad_2025_10.csv.
import type pg from 'pg';
import {createGzip} from 'node:zlib';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {readFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PRODUCTION_MAX_BYTES,productionKinds,type ProductionKind} from './production-parser.js';

export const SUSALUD_BASE=(process.env.SUSALUD_DATA_URL??'http://datos.susalud.gob.pe').replace(/\/+$/,'');
const FILES=SUSALUD_BASE+'/sites/default/files/';
// Solo se descarga de SUSALUD (evita que la API sirva para pedir URLs arbitrarias).
const HOSTS=new Set((process.env.SUSALUD_DATA_HOSTS??'datos.susalud.gob.pe').split(',').map(h=>h.trim().toLowerCase()).filter(Boolean).concat(new URL(SUSALUD_BASE).hostname));
// Un CSV nacional sin comprimir puede pesar varios cientos de MB; se comprime al vuelo y el .gz debe caber en el límite de carga.
const MAX_DOWNLOAD=Number(process.env.SUSALUD_MAX_DOWNLOAD_MB??1500)*1024*1024;

/** Prefijos conocidos; los demás se aprenden de los nombres de archivos ya cargados (production_files.filename). */
const known:Partial<Record<ProductionKind,string>>={
 B2:'Consulta_B2_Morbilidad_Ambulatorio_',
 D2:'Consulta_D2_Hospitalizaciones_Morbilidad_'};
// Nombre de SUSALUD: la tabla va seguida de una palabra (Consulta_D2_Hospitalizaciones_…), no del año (E_2025_01 no sirve).
const named=/^(.*?_(B1|B2|C1|C2|D1|D2|E|G)_[A-Za-z][^/]*?_)(20\d{2})_(0[1-9]|1[0-2])\.csv(?:\.gz)?$/i;

/** Mensaje de un mes que SUSALUD no tiene con ese nombre: la web lo muestra como omitido, no como error. */
export const NOT_PUBLISHED='No publicado en SUSALUD con ese nombre (si existe con otro, pega el enlace exacto)';

export function allowedUrl(raw:string){
 let u:URL;try{u=new URL(raw.trim());}catch{throw new Error('Enlace inválido');}
 if(!/^https?:$/.test(u.protocol)||!HOSTS.has(u.hostname.toLowerCase()))throw new Error(`Solo se descargan enlaces de ${[...HOSTS].join(', ')}`);
 if(!/\.csv(\.gz)?$/i.test(u.pathname))throw new Error('El enlace debe terminar en .csv o .csv.gz');
 return u;
}

/** Prefijo de nombre por tabla: el aprendido del último archivo cargado con nombre de SUSALUD o el conocido. */
export async function prefixes(db:pg.Pool){
 const out:Partial<Record<ProductionKind,string>>={...known};
 const {rows}=await db.query('SELECT kind,filename FROM production_files ORDER BY created_at');
 for(const r of rows){const m=named.exec(r.filename);if(m&&m[2].toUpperCase()===r.kind)out[r.kind as ProductionKind]=m[1];}
 return out;
}

/** Enlaces de SUSALUD para tablas y meses; las tablas sin prefijo conocido van en `unknown`. */
export async function susaludLinks(db:pg.Pool,wanted:{kind:string;period:string}[]){
 const p=await prefixes(db);
 const links:{kind:string;period:string;url:string;filename:string}[]=[],unknown=new Set<string>();
 for(const w of wanted){
  const pre=p[w.kind as ProductionKind];
  if(!productionKinds.includes(w.kind as ProductionKind)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(w.period))continue;
  if(!pre){unknown.add(w.kind);continue;}
  const filename=`${pre}${w.period.slice(0,4)}_${w.period.slice(5)}.csv`;
  links.push({kind:w.kind,period:w.period,url:FILES+encodeURIComponent(filename),filename});
 }
 return {links,unknown:[...unknown]};
}

/** Descarga el CSV, lo comprime y devuelve el .csv.gz en memoria (como si se hubiera subido) con su nombre y hash. */
export async function download(raw:string){
 let url=allowedUrl(raw);
 let res:Response|undefined;
 for(let hops=0;hops<4;hops++){
  res=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(15*60_000)});
  if(res.status>=300&&res.status<400&&res.headers.get('location')){url=allowedUrl(new URL(res.headers.get('location')!,url).toString());continue;}
  break;
 }
 if(!res||res.status===404)throw new Error(NOT_PUBLISHED);
 if(!res.ok||!res.body)throw new Error(`SUSALUD respondió ${res.status} al descargar`);
 if(/text\/html/i.test(res.headers.get('content-type')??''))throw new Error('SUSALUD devolvió una página en lugar del CSV: el archivo no existe con ese nombre');
 const filename=decodeURIComponent(url.pathname.split('/').pop()!);
 const gz=/\.gz$/i.test(filename);
 await mkdir(join(tmpdir(),'dsp-descargas'),{recursive:true});
 const tmp=join(tmpdir(),'dsp-descargas',createHash('sha1').update(url.toString()+Date.now()).digest('hex'));
 let seen=0;
 const body=Readable.fromWeb(res.body as any);
 body.on('data',(c:Buffer)=>{seen+=c.length;if(seen>MAX_DOWNLOAD)body.destroy(new Error('El archivo supera el máximo de descarga'));});
 try{
  if(gz)await pipeline(body,createWriteStream(tmp));else await pipeline(body,createGzip({level:6}),createWriteStream(tmp));
  const buf=await readFile(tmp);
  if(buf.length>PRODUCTION_MAX_BYTES)throw new Error('El archivo comprimido supera 64 MB; impórtalo por terminal');
  return {buf,filename:gz?filename:filename+'.gz',source:url.toString()};
 }finally{await rm(tmp,{force:true});}
}
