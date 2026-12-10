import {Injectable,inject,signal} from '@angular/core';
import {UrlState} from './url-state';

/** Departamentos con el código ubigeo de 2 dígitos que usa la producción SUSALUD. */
export const departments:Record<string,string>={
 '01':'AMAZONAS','02':'ANCASH','03':'APURIMAC','04':'AREQUIPA','05':'AYACUCHO','06':'CAJAMARCA','07':'CALLAO','08':'CUSCO',
 '09':'HUANCAVELICA','10':'HUANUCO','11':'ICA','12':'JUNIN','13':'LA LIBERTAD','14':'LAMBAYEQUE','15':'LIMA','16':'LORETO',
 '17':'MADRE DE DIOS','18':'MOQUEGUA','19':'PASCO','20':'PIURA','21':'PUNO','22':'SAN MARTIN','23':'TACNA','24':'TUMBES','25':'UCAYALI'};
const strip=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').trim().toUpperCase();
/** Código de región a partir de un nombre ('Loreto') o código; '' si no se reconoce. */
export function regionCode(name:string|null|undefined){const n=strip(name??'');if(/^\d{2}$/.test(n)&&departments[n])return n;return Object.entries(departments).find(([,v])=>v===n)?.[0]??'';}
export const isMonth=(s:string|null|undefined):s is string=>!!s&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(s);

export type Filters={region:string;from:string;to:string;sector:string|null;iafas:string[]};
const KEY='dsp.filtros';

/**
 * Filtros globales: región, rango de meses (AAAA-MM), sector e IAFAS. Cada vista los lee al abrir (la URL manda)
 * y los actualiza cuando el usuario cambia sus propios controles: así se eligen una vez y viajan entre vistas,
 * en los enlaces del menú y en localStorage. Parámetros de URL comunes: region, desde, hasta, sector, fin.
 */
@Injectable({providedIn:'root'})
export class GlobalFilters{
 private url=inject(UrlState);
 readonly state=signal<Filters>({region:'',from:'',to:'',sector:null,iafas:[]});
 constructor(){
  try{const s=JSON.parse(localStorage.getItem(KEY)??'{}');this.state.set({region:typeof s.region==='string'?s.region:'',from:isMonth(s.from)?s.from:'',to:isMonth(s.to)?s.to:'',sector:typeof s.sector==='string'?s.sector:null,iafas:Array.isArray(s.iafas)?s.iafas.filter((x:unknown)=>typeof x==='string'):[]});}catch{}
  this.absorb(this.url.params());
 }
 /** Toma de la URL los filtros comunes que traiga (enlace compartido). */
 absorb(q:URLSearchParams){
  const p:Partial<Filters>={},region=q.get('region'),from=q.get('desde'),to=q.get('hasta'),sector=q.get('sector');
  if(region&&departments[region])p.region=region;
  if(isMonth(from))p.from=from;if(isMonth(to))p.to=to;
  if(sector!==null)p.sector=sector==='todos'?'':sector;
  if(q.has('fin'))p.iafas=q.getAll('fin');
  if(Object.keys(p).length)this.set(p);
 }
 set(p:Partial<Filters>){
  const next={...this.state(),...p};if(next.from&&next.to&&next.from>next.to)[next.from,next.to]=[next.to,next.from];
  this.state.set(next);try{localStorage.setItem(KEY,JSON.stringify(next));}catch{}
 }
 /** Parámetros que se agregan a los enlaces entre vistas. */
 query(extra:Record<string,string|null|undefined>={}){
  const s=this.state(),q=new URLSearchParams();
  if(s.region)q.set('region',s.region);if(s.from)q.set('desde',s.from);if(s.to)q.set('hasta',s.to);
  if(s.sector!==null)q.set('sector',s.sector||'todos');for(const f of s.iafas)q.append('fin',f);
  for(const [k,v] of Object.entries(extra)){if(v)q.set(k,v);else q.delete(k);}
  return q.toString();
 }
 /** URL de la ficha de una IPRESS con los filtros vigentes. */
 ipressHref(code:string){return '/ipress?'+this.query({codigo:code,fin:null});}
}
