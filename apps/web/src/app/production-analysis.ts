import {Component,OnInit,OnDestroy,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatSelectModule} from '@angular/material/select';
import {MatTableModule} from '@angular/material/table';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatIconModule} from '@angular/material/icon';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatInputModule} from '@angular/material/input';
import {NgxEchartsDirective,provideEchartsCore} from 'ngx-echarts';
import type {EChartsCoreOption} from 'echarts/core';
import {monthLabel} from './date-format';
import {echarts,token} from './charts';
import {UrlState} from './url-state';
import {GlobalFilters} from './filters';
import {ErrorNotice} from './error-notice';
import {LoadingSkeleton} from './loading-skeleton';
import {HospitalEvolution} from './hospital-evolution';

type Kind='B1'|'B2'|'C1'|'C2'|'D1'|'D2'|'E'|'G';
type Imp={kind:Kind;period:string;region_code:string;region:string;active:boolean};
type Status='reporto'|'NE_0001'|'NE_0002';
/** IPRESS distintas por tabla y sector en el rango (sector null = todos): listadas en el archivo y con reporte en algún mes. */
export type PanStatus={kind:Kind;sector:string|null;listed:number;reported:number};
type Panorama={totals:{kind:Kind;sector:string;total:string;ipress:number}[];status:PanStatus[];periods:{kind:Kind;periods:string[]}[]};
export function coverageOf(status:PanStatus[],kind:Kind,sector:string){const r=status.find(x=>x.kind===kind&&(x.sector??'')===(sector||''));return {listed:r?.listed??0,reported:r?.reported??0};}
type Mine={code:string;label:string;name:string|null};
type ViewMode='estrategica'|'general';type Base='region'|'sector'|'seleccion';
/** Motivo de cada cifra: valor (incluye 0 reportado), sin reporte (NE_000x), no listada en el archivo o sin archivo en el rango. */
type Cell={value:number|null;state:'valor'|'cero'|'sin-reporte'|'no-listada'|'sin-archivo';text:string;note:string};
type Cross={code:string;name:string;sector:string;categoria:string;distrito:string;status:Partial<Record<Kind,Status>>;months:Partial<Record<Kind,[number,number]>>;values:Partial<Record<Kind,number>>;cesareas:number|null;partos_tipados:number|null;camas:number|null;acreditaciones:string|null};
type Hosp={ingresos:number|null;egresos:number|null;estancias:number|null;fallecidos:number|null;camas:number|null;ocupacion:number|null;permanencia:number|null;mortalidad:number|null};
type Summary={total?:string|null;rank:{code:string;name:string;total:number;cesareas?:number;typed?:number}[];diagnoses?:{code:string;name:string|null;total:number}[];chapters?:{code:string;name:string;total:number;codes:number}[];diagnosisCodes?:number;demography?:{sexo:number;grupo_edad:number;total:number;personas?:number|null}[];
 metrics?:{medicas?:number|null;no_medicas?:number|null;atenciones?:number|null;personas:number|null};hospital?:Hosp;services?:({code:string;name:string;ipress?:number;total?:number;procedimientos?:number}&Partial<Hosp>)[];procedures?:{code:string;name:string|null;total:number;ipress:number}[];byType?:{tipo_parto:number;partos:number;vivos:number|null;muertos:number|null}[];coverage:{period:string;status:Status;ipress:number}[]};

// Orden de las tarjetas. view: qué detalle se muestra (perfil sexo/edad, diagnósticos, servicios hospitalarios, procedimientos o partos).
export const services:{kind:Kind;label:string;unit:string;view:'demo'|'dx'|'hosp'|'proc'|'births'}[]=[
 {kind:'B1',label:'Consulta externa',unit:'atenciones',view:'demo'},
 {kind:'B2',label:'Consulta · diagnósticos',unit:'atendidos',view:'dx'},
 {kind:'C1',label:'Emergencia',unit:'atenciones',view:'demo'},
 {kind:'C2',label:'Emergencia · diagnósticos',unit:'atendidos',view:'dx'},
 {kind:'D1',label:'Hospitalización · servicios',unit:'egresos',view:'hosp'},
 {kind:'D2',label:'Hospitalización · diagnósticos',unit:'egresos',view:'dx'},
 {kind:'E',label:'Partos',unit:'partos',view:'births'},
 {kind:'G',label:'Procedimientos',unit:'procedimientos',view:'proc'}];
/** Servicio de producción ↔ unidad de negocio de Mercado (business-market.ts). */
export const marketUnits:Partial<Record<Kind,string>>={B1:'Consulta externa',B2:'Consulta externa',C1:'Emergencia',C2:'Emergencia',D1:'Hospitalización',D2:'Hospitalización',E:'Maternidad',G:'Procedimientos'};
export const ageGroups=['<1','1–4','5–9','10–14','15–19','20–24','25–29','30–34','35–39','40–44','45–49','50–54','55–59','60–64','65+'];
const statusLabel:Record<Status,string>={reporto:'Con reporte',NE_0001:'Sin reporte (NE_0001)',NE_0002:'Sin reporte (NE_0002)'};
/** Indicadores de la comparativa estratégica (si están cargados) además del activo. */
const compareKinds:Kind[]=['B1','B2','G'];
const MAX_COMPARE=4,VIEW_KEY='dsp.produccion.vista',COMPARE_KEY='dsp.produccion.comparar';
const plain=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
/** Meses AAAA-MM entre dos meses, ambos incluidos. */
export function monthsBetween(from:string,to:string){const out:string[]=[];if(!from||!to)return out;let [y,m]=from.split('-').map(Number);const [ty,tm]=to.split('-').map(Number);
 while(y<ty||(y===ty&&m<=tm)){out.push(y+'-'+String(m).padStart(2,'0'));if(++m>12){m=1;y++;}}return out;}

@Component({selector:'app-production-analysis',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatSelectModule,MatTableModule,MatProgressBarModule,MatIconModule,MatButtonToggleModule,MatCheckboxModule,MatInputModule,NgxEchartsDirective,ErrorNotice,LoadingSkeleton,HospitalEvolution],providers:[provideEchartsCore({echarts})],templateUrl:'./production-analysis.html',styleUrls:['./market.css','./production-analysis.css']})
export class ProductionAnalysis implements OnInit,OnDestroy{
 private http=inject(HttpClient);private url=inject(UrlState);private filters=inject(GlobalFilters);private alive=true;private seq=0;private detailSeq=0;
 services=services;ages=ageGroups;month=monthLabel;statusLabel=statusLabel;maxCompare=MAX_COMPARE;
 regions:{code:string;name:string}[]=[];periods:string[]=[];region='';from='';to='';sector='PRIVADO';sectors:string[]=[];
 kind:Kind='B1';detailKind:Kind='B1';loaded:Kind[]=[];ipress='';busy=false;detailBusy=false;error='';detailError='';ready=false;
 panorama:Panorama|null=null;cross:Cross[]=[];accreditationMonths=0;summary:Summary|null=null;applied='';rangeMonths:string[]=[];
 /** Vista estratégica (mi IPRESS frente a competidores, privados, B1) o general (todos los sectores). Se recuerda por navegador. */
 viewMode:ViewMode='estrategica';mine:Mine|null=null;admin=false;editingMine=false;mineDraft='';mineError='';
 /** IPRESS de la comparativa (incluye mi IPRESS) y denominador de la participación. */
 compare:string[]=[];base:Base='region';
 kpis:{kind:Kind;label:string;unit:string;value:number;regional:number;share:number|null;reported:number;listed:number;fileMonths:number;missing:string[]}[]=[];
 rankRows:(Cross&{cell:Cell;share:number|null})[]=[];sectorRows:{sector:string;total:number;share:number}[]=[];
 compareCols:string[]=[];compareRows:{metric:string;unit:string;cells:Cell[]}[]=[];compareChart:EChartsCoreOption={};
 dxMode:'dx'|'chapter'='dx';dxFilter='';
 dxRows:{code:string;name:string;total:number;share:number}[]=[];chapterRows:{code:string;name:string;total:number;codes:number;share:number}[]=[];
 demoRows:{age:string;men:number|null;women:number|null}[]=[];
 birthRows:{code:string;name:string;total:number;cesareas:number;rate:number}[]=[];
 hospRows:({code:string;name:string;ipress?:number}&Partial<Hosp>)[]=[];procRows:{code:string;name:string;total:number;ipress:number;share:number}[]=[];
 upsRows:{code:string;name:string;total:number;procedimientos:number;share:number}[]=[];
 hospChart:EChartsCoreOption={};procChart:EChartsCoreOption={};chapterChart:EChartsCoreOption={};
 sectorChart:EChartsCoreOption={};dxChart:EChartsCoreOption={};demoChart:EChartsCoreOption={};birthChart:EChartsCoreOption={};
 rankCols=['pick','name','value','share'];sectorCols=['sector','total','share'];dxCols=['code','name','total','share'];chapterCols=['code','name','codes','total','share'];demoCols=['age','men','women'];birthCols=['name','total','cesareas','rate'];
 hospCols=['name','camas','egresos','ocupacion','permanencia','mortalidad'];procCols=['code','name','total','share','ipress'];upsCols=['name','total','share','procedimientos'];
 crossCols:string[]=[];
 get view(){return services.find(s=>s.kind===this.detailKind)!.view;}
 get loadedServices(){return services.filter(s=>this.loaded.includes(s.kind));}
 get crossServices(){return services.filter(s=>this.loaded.includes(s.kind));}
 get service(){return services.find(s=>s.kind===this.kind)!;}
 get kpi(){return this.kpis.find(k=>k.kind===this.kind);}
 get selectedName(){return this.cross.find(c=>c.code===this.ipress)?.name??'';}
 get regionName(){return this.regions.find(r=>r.code===this.region)?.name??'';}
 get scopeLabel(){return (this.sector?this.sectorName(this.sector):'Todos los sectores')+' · '+this.regionName;}
 get mineName(){return this.mine?.label||this.mine?.name||'Mi IPRESS';}
 get crossByName(){return [...this.cross].sort((a,b)=>a.name.localeCompare(b.name,'es'));}
 get halfCols(){return Math.ceil(this.kpis.length/2);}
 get mineInCross(){return !!this.mine&&this.cross.some(c=>c.code===this.mine!.code);}
 get compared(){return this.compare.map(code=>this.cross.find(c=>c.code===code)).filter((c):c is Cross=>!!c);}
 get bases(){return [{value:'region' as Base,label:'% de '+this.titleCase(this.regionName)},...(this.sector?[{value:'sector' as Base,label:'% '+this.sectorName(this.sector).toLowerCase()}]:[]),...(this.compared.length>=2?[{value:'seleccion' as Base,label:'% del grupo'}]:[])];}
 /** Total que divide la participación del indicador dado; null = sin base (sin archivo o total 0). */
 baseTotal(kind:Kind=this.kind):number|null{
  const k=this.kpis.find(x=>x.kind===kind);if(!k||k.value!==k.value)return null;
  const t=this.base==='region'?k.regional:this.base==='sector'?k.value:this.compared.reduce((a,c)=>a+(this.cell(c,kind).value??0),0);
  return t>0?t:null;
 }
 get baseText(){const t=this.baseTotal();if(t===null)return 'Sin base';const n=new Intl.NumberFormat('es-PE').format(t);
  return 'Base: '+n+' '+this.service.unit+' · '+(this.base==='region'?this.titleCase(this.regionName)+', todos los sectores':this.base==='sector'?this.sectorName(this.sector)+' de '+this.titleCase(this.regionName):'suma de '+this.compared.length+' IPRESS seleccionadas con dato');}
 /** Conteo del ranking: listadas en los archivos del indicador, con reporte y sin reporte (NE_000x). */
 get rankCount(){const listed=this.rankRows.length,reported=this.rankRows.filter(r=>r.status[this.kind]==='reporto').length;return {listed,reported,missing:listed-reported};}
 get demoTotal(){return this.demoRows.reduce((a,r)=>a+(r.men??0)+(r.women??0),0);}
 get detailTotal():number|null{const s=this.summary;if(!s)return null;if(this.detailKind==='E'){const t=(s.byType??[]).reduce((a,x)=>a+x.partos,0);return (s.byType??[]).length?t:null;}return s.rank.length&&s.total!=null?Number(s.total):null;}
 /** Atenciones por persona atendida (B1/C1): solo si ambas cifras existen. */
 get perPerson(){const m=this.summary?.metrics,t=Number(this.summary?.total);return m?.personas&&t?t/m.personas:null;}
 get cesareanRate(){const t=(this.summary?.byType??[]).filter(x=>x.tipo_parto>0),n=t.reduce((a,x)=>a+x.partos,0);return n?100*(t.find(x=>x.tipo_parto===2)?.partos??0)/n:null;}
 get unspecifiedBirths(){return (this.summary?.byType??[]).find(x=>x.tipo_parto===0)?.partos??0;}
 get dxShown(){const f=plain(this.dxFilter.trim());return f?this.dxRows.filter(d=>plain(d.code+' '+d.name).includes(f)):this.dxRows;}
 /** Atendidos/egresos de los diagnósticos fuera del top 100 (los % siempre usan el total completo). */
 get dxRest(){return Math.max(0,(Number(this.summary?.total)||0)-this.dxRows.reduce((a,d)=>a+d.total,0));}
 get missingText(){const k=this.kpi;return k&&k.missing.length?'sin archivo de '+k.missing.map(m=>this.month(m)).join(', '):'';}
 sectorName(s:string){return s==='PRIVADO'?'Privado':s.charAt(0)+s.slice(1).toLowerCase();}
 titleCase(s:string){return s.toLowerCase().replace(/(^|\s)\S/g,c=>c.toUpperCase());}
 bar(v:number|null,max:number){return v&&max>0?100*v/max:0;}
 statusText(v:unknown){return typeof v==='string'&&v in statusLabel?statusLabel[v as Status]:'No listada';}
 rate(c:Cross){return c.partos_tipados?100*(c.cesareas??0)/c.partos_tipados:null;}
 isMine(code:string){return this.mine?.code===code;}
 inCompare(code:string){return this.compare.includes(code);}
 /** Cifra de una IPRESS en un indicador con el motivo cuando falta. 0 solo si SUSALUD lo reportó así. */
 cell(c:Cross,kind:Kind):Cell{
  const k=this.kpis.find(x=>x.kind===kind);
  if(!k||k.value!==k.value)return {value:null,state:'sin-archivo',text:'Sin archivo',note:'No hay archivo de '+kind+' en el rango'};
  const st=c.status?.[kind];if(!st)return {value:null,state:'no-listada',text:'No listada',note:'La IPRESS no figura en el archivo '+kind};
  const raw=c.values?.[kind],v=raw===undefined||raw===null?null:Number(raw);
  if(v===null)return {value:null,state:'sin-reporte',text:'Sin reporte',note:st==='reporto'?'Reportó sin cifras válidas':'SUSALUD publica '+st+' (sin dato) en todos los meses del rango'};
  const [rep]=c.months?.[kind]??[k.fileMonths,k.fileMonths];
  const note=(v===0?'0 reportado':'Con reporte')+(rep<k.fileMonths?' en '+rep+' de '+k.fileMonths+' meses con archivo':'');
  return {value:v,state:v===0?'cero':'valor',text:new Intl.NumberFormat('es-PE').format(v),note};
 }
 share(v:number|null,kind:Kind=this.kind){const t=this.baseTotal(kind);return v!==null&&t?Math.round(1000*v/t)/10:null;}

 async ngOnInit(){await this.init();}
 /** Región, rango, sector, servicio, vista e IPRESS se leen de la URL (recarga o enlace compartido). */
 async init(){
  this.busy=true;this.error='';const q=this.url.params(),g=this.filters.state();
  try{
   const [all,me,mine]=await Promise.all([firstValueFrom(this.http.get<Imp[]>('/api/produccion/imports')),
    firstValueFrom(this.http.get<{role:string}>('/api/auth/me')).catch(()=>null),
    firstValueFrom(this.http.get<{ipress:Mine|null}>('/api/produccion/mi-ipress')).catch(()=>null)]);
   const imports=all.filter(i=>i.active);this.admin=me?.role==='admin';this.mine=mine?.ipress??null;
   const rs=new Map<string,string>();for(const i of imports)rs.set(i.region_code,i.region);
   this.regions=[...rs.entries()].map(([code,name])=>({code,name})).sort((a,b)=>a.name.localeCompare(b.name,'es'));
   const region=q.get('region')??g.region;this.region=this.regions.find(r=>r.code===region)?.code??this.regions.find(r=>r.code==='16')?.code??this.regions[0]?.code??'';
   this.periods=[...new Set(imports.map(i=>i.period))].sort();
   // Rango de la URL o global, ajustado a los meses cargados que caen dentro; si ninguno cae, el último mes.
   const a=q.get('desde')??g.from,b=q.get('hasta')??g.to,[from,to]=a<=b?[a,b]:[b,a],inside=this.periods.filter(p=>p>=from&&p<=to);
   this.from=inside[0]??this.periods.at(-1)??'';this.to=inside.at(-1)??this.periods.at(-1)??'';
   this.loaded=services.map(s=>s.kind).filter(k=>imports.some(i=>i.kind===k));
   let stored:string|null=null;try{stored=localStorage.getItem(VIEW_KEY);}catch{}
   const v=q.get('vista')??stored;this.viewMode=v==='general'?'general':'estrategica';
   // La URL manda; si no trae sector o servicio, cada vista pone los suyos (estratégica: privados y B1; general: todos los sectores).
   const sector=q.get('sector')??(this.viewMode==='estrategica'?'PRIVADO':'todos');this.sector=sector==='todos'?'':sector;
   const kind=q.get('servicio')??(this.viewMode==='estrategica'?'B1':null);this.kind=this.loaded.includes(kind as Kind)?kind as Kind:this.loaded[0]??'B1';
   const cmp=q.getAll('comparar');let saved:string[]=[];try{saved=JSON.parse(localStorage.getItem(COMPARE_KEY)??'[]');}catch{}
   this.compare=(cmp.length?cmp:Array.isArray(saved)?saved:[]).filter(c=>typeof c==='string'&&/^\d{8}$/.test(c)).slice(0,MAX_COMPARE);
   const base=q.get('base');this.base=base==='region'||base==='sector'||base==='seleccion'?base:this.sector?'sector':'region';
   this.crossCols=['name','categoria',...this.loaded,...(this.loaded.includes('D1')?['camas']:[]),...(this.loaded.includes('E')?['cesarea']:[]),'acreditaciones',...(this.loaded.includes('B1')?['ratio']:[])];
   if(this.region)await this.load(q.get('ipress')??'');
  }catch(e:any){if(this.alive)this.error=e.error?.message??'No se pudo consultar la producción cargada.';}
  finally{if(!this.region)this.busy=false;}
 }
 retry(){return this.regions.length?this.load(this.ipress):this.init();}
 private syncUrl(){if(!this.alive||!this.ready)return;this.url.patch({vista:this.viewMode,region:this.region,desde:this.from,hasta:this.to,sector:this.sector||'todos',servicio:this.kind,ipress:this.ipress,comparar:this.compare,base:this.base});this.filters.set({region:this.region,from:this.from,to:this.to,sector:this.sector});
  try{localStorage.setItem(VIEW_KEY,this.viewMode);localStorage.setItem(COMPARE_KEY,JSON.stringify(this.compare));}catch{}}
 /** Ficha de la IPRESS con los filtros vigentes; clic normal navega dentro de la app. */
 ficha(code:string){return this.filters.ipressHref(code)+'&servicio='+this.kind;}
 follow(e:MouseEvent,href:string){this.url.follow(e,href);}
 /** Consultas externas (B1) por acreditación de la misma IPRESS en el rango; solo si ambas cifras existen. */
 ratio(c:Cross){const v=c.values?.B1,a=Number(c.acreditaciones);return v!=null&&a>0?Number(v)/a:null;}
 morbidityHref(dx:string){return '/morbilidad?'+this.filters.query({dx,fin:null});}
 /** Unidad de negocio de Mercado equivalente al servicio elegido (acreditaciones de esa unidad). */
 get marketUnit(){return marketUnits[this.kind]??'';}
 marketHref(){return '/mercado?'+this.filters.query({unidad:this.marketUnit});}
 ngOnDestroy(){this.alive=false;this.seq++;this.detailSeq++;}
 changeRange(){if(this.from&&this.to&&this.from>this.to)[this.from,this.to]=[this.to,this.from];void this.load();}
 changeSector(){this.base=this.sector?'sector':'region';void this.load();}
 /** Cambia de vista con sus valores iniciales; conserva región, rango y la comparación. */
 setView(v:ViewMode){
  if(v===this.viewMode)return;this.viewMode=v;this.ipress='';
  if(v==='estrategica'){this.sector=this.sectors.includes('PRIVADO')||!this.sectors.length?'PRIVADO':'';if(this.loaded.includes('B1'))this.kind='B1';}else this.sector='';
  this.base=this.sector?'sector':'region';void this.load();
 }
 setBase(b:Base){this.base=b;this.buildOverview();this.syncUrl();}
 toggleCompare(code:string){
  this.compare=this.inCompare(code)?this.compare.filter(c=>c!==code):this.compare.length<MAX_COMPARE?[...this.compare,code]:this.compare;
  if(this.base==='seleccion'&&this.compared.length<2)this.base=this.sector?'sector':'region';
  this.buildOverview();this.syncUrl();
 }
 /** Selección inicial de la vista estratégica: mi IPRESS y las dos IPRESS con más atenciones del indicador activo. */
 private defaultCompare(){
  if(this.viewMode!=='estrategica'||this.compared.length)return;
  const v=(c:Cross)=>Number(c.values?.[this.kind]??-1),top=[...this.cross].filter(c=>!this.isMine(c.code)&&v(c)>0).sort((a,b)=>v(b)-v(a)).slice(0,2).map(c=>c.code);
  this.compare=[...(this.mineInCross?[this.mine!.code]:[]),...top];
 }
 startMineEdit(){this.mineDraft=this.mine?.code??'';this.mineError='';this.editingMine=true;}
 async saveMine(){
  const c=this.cross.find(x=>x.code===this.mineDraft);if(!c)return;this.mineError='';
  try{const r=await firstValueFrom(this.http.put<{ipress:Mine}>('/api/produccion/mi-ipress',{code:c.code,label:c.name.slice(0,80)}));this.mine=r.ipress;this.editingMine=false;
   if(!this.inCompare(c.code))this.compare=[c.code,...this.compare].slice(0,MAX_COMPARE);this.buildOverview();this.syncUrl();}
  catch(e:any){this.mineError=e.error?.message??'No se pudo guardar.';}
 }

 /** Mantiene visibles los datos anteriores (atenuados) mientras llega la respuesta. */
 async load(ipress=''){
  const seq=++this.seq;this.busy=true;this.error='';
  const p=new HttpParams().set('from',this.from).set('to',this.to).set('region',this.region);
  try{
   const [pan,cross]=await Promise.all([
    firstValueFrom(this.http.get<Panorama&{}>('/api/produccion/panorama',{params:p})),
    firstValueFrom(this.http.get<{rows:Cross[];accreditationMonths:number}>('/api/produccion/cruce',{params:p.set('sector',this.sector)}))]);
   if(seq!==this.seq)return;
   this.panorama=pan;this.cross=cross.rows;this.ipress=cross.rows.some(c=>c.code===ipress)?ipress:'';this.accreditationMonths=cross.accreditationMonths;
   this.sectors=[...new Set(pan.totals.map(t=>t.sector).concat(pan.status.flatMap(s=>s.sector?[s.sector]:[])))].sort((a,b)=>a==='PRIVADO'?-1:b==='PRIVADO'?1:a.localeCompare(b,'es'));
   this.applied=this.from===this.to?this.month(this.from):this.month(this.from)+' – '+this.month(this.to);
   this.rangeMonths=monthsBetween(this.from,this.to);
   this.buildOverview();this.defaultCompare();this.buildOverview();this.ready=true;this.busy=false;this.syncUrl();await this.loadDetail();
  }catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo consultar la producción.';}
  finally{if(seq===this.seq)this.busy=false;}
 }
 selectKind(k:Kind){this.kind=k;this.buildOverview();this.syncUrl();void this.loadDetail();}
 selectIpress(code:string){this.ipress=this.ipress===code?'':code;this.syncUrl();void this.loadDetail();}

 private buildOverview(){
  const pan=this.panorama!;const inSector=(s:string)=>!this.sector||s===this.sector;
  this.kpis=this.loadedServices.map(s=>{
   const t=pan.totals.filter(x=>x.kind===s.kind),regional=t.reduce((a,x)=>a+Number(x.total),0),value=t.filter(x=>inSector(x.sector)).reduce((a,x)=>a+Number(x.total),0);
   const files=pan.periods.find(x=>x.kind===s.kind)?.periods??[];
   return {kind:s.kind,label:s.label,unit:s.unit,value:files.length?value:NaN,regional,share:files.length&&regional?100*value/regional:null,...coverageOf(pan.status,s.kind,this.sector),
    fileMonths:files.length,missing:this.rangeMonths.filter(m=>!files.includes(m))};});
  if(this.base==='sector'&&!this.sector||this.base==='seleccion'&&this.compared.length<2)this.base=this.sector?'sector':'region';
  // Ranking: IPRESS listadas en los archivos del indicador (con o sin reporte); el % usa el denominador elegido.
  const rows=this.cross.filter(c=>c.status?.[this.kind]).map(c=>{const cell=this.cell(c,this.kind);return {...c,cell,share:this.base==='seleccion'&&!this.inCompare(c.code)?null:this.share(cell.value)};});
  this.rankRows=rows.sort((a,b)=>(b.cell.value??-1)-(a.cell.value??-1)||a.name.localeCompare(b.name,'es'));
  const kpi=this.kpi;
  const sectors=pan.totals.filter(x=>x.kind===this.kind).map(x=>({sector:x.sector,total:Number(x.total),share:kpi?.regional?100*Number(x.total)/kpi.regional:0})).sort((a,b)=>b.total-a.total);
  this.sectorRows=sectors;
  const primary=token('--mat-sys-primary','#006c4c'),muted=token('--mat-sys-outline','#74777f'),text=token('--mat-sys-on-surface-variant','#44474e'),grid=token('--mat-sys-outline-variant','#c4c6d0');
  const fmt=new Intl.NumberFormat('es-PE');
  this.sectorChart={animation:false,grid:{left:8,right:24,top:8,bottom:4,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number)=>fmt.format(v)+' '+this.service.unit},
   xAxis:{type:'value',axisLabel:{color:text,formatter:(v:number)=>fmt.format(v)},splitLine:{lineStyle:{color:grid}}},
   yAxis:{type:'category',inverse:true,data:sectors.map(s=>this.sectorName(s.sector)),axisLabel:{color:text,width:150,overflow:'truncate'},axisTick:{show:false}},
   series:[{type:'bar',barMaxWidth:18,data:sectors.map(s=>({value:s.total,itemStyle:{color:s.sector===this.sector||!this.sector?primary:muted}}))}]};
  this.buildCompare();
 }

 /** Comparativa: mismas cifras, periodo y ámbito para las IPRESS elegidas; cada hueco lleva su motivo. */
 private buildCompare(){
  const cs=this.compared;this.compareCols=['metric',...cs.map(c=>c.code)];
  const kinds=[...new Set([...compareKinds,this.kind])].filter(k=>this.loaded.includes(k));
  const scope=this.sector?this.sectorName(this.sector).toLowerCase():'todos los sectores',baseShort=this.bases.find(b=>b.value===this.base)?.label??'%';
  const pct=(v:number|null):Cell=>v===null?{value:null,state:'sin-reporte',text:this.baseTotal()===null?'Sin base':'—',note:''}:{value:v,state:'valor',text:v.toLocaleString('es-PE',{minimumFractionDigits:1,maximumFractionDigits:1})+' %',note:''};
  this.compareRows=kinds.flatMap(k=>{
   const s=services.find(x=>x.kind===k)!,cells=cs.map(c=>this.cell(c,k));
   const ranked=this.cross.map(c=>Number(c.values?.[k]??NaN)).filter(v=>v===v).sort((a,b)=>b-a);
   return [{metric:s.label+' ('+k+')',unit:s.unit,cells},
    {metric:baseShort,unit:'participación en '+k,cells:cells.map(x=>pct(this.share(x.value,k)))},
    {metric:'Puesto',unit:scope+' · '+this.titleCase(this.regionName),cells:cells.map(x=>x.value===null?{...x,text:'—'}:{value:ranked.indexOf(x.value)+1,state:'valor' as const,text:(ranked.indexOf(x.value)+1)+' de '+ranked.length,note:'Empates comparten puesto'})}];
  });
  const primary=token('--mat-sys-primary','#006c4c'),text=token('--mat-sys-on-surface-variant','#44474e'),grid=token('--mat-sys-outline-variant','#c4c6d0');
  const others=[token('--mat-sys-tertiary','#3d6373'),token('--mat-sys-secondary','#4c6358'),token('--mat-sys-outline','#74777f')];let o=0;
  this.compareChart={animation:false,legend:{top:0,textStyle:{color:text}},grid:{left:8,right:16,top:32,bottom:4,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number|null)=>v==null?'sin dato':v.toFixed(1)+' %'},
   xAxis:{type:'category',data:kinds.map(k=>services.find(s=>s.kind===k)!.label),axisLabel:{color:text,width:120,overflow:'truncate'}},
   yAxis:{type:'value',axisLabel:{color:text,formatter:'{value} %'},splitLine:{lineStyle:{color:grid}}},
   series:cs.map(c=>({name:c.name,type:'bar',barMaxWidth:22,itemStyle:{color:this.isMine(c.code)?primary:others[o++%others.length]},data:kinds.map(k=>this.share(this.cell(c,k).value,k))}))};
 }

 async loadDetail(){
  const seq=++this.detailSeq,kind=this.kind;this.detailBusy=true;this.detailError='';
  const p=new HttpParams().set('kind',this.kind).set('from',this.from).set('to',this.to).set('region',this.region).set('sector',this.sector).set('ipress',this.ipress);
  try{const s=await firstValueFrom(this.http.get<Summary>('/api/produccion/resumen',{params:p}));if(seq!==this.detailSeq)return;this.summary=s;this.detailKind=kind;this.buildDetail();}
  catch(e:any){if(seq===this.detailSeq)this.summary=null;if(seq===this.detailSeq)this.detailError=e.error?.message??'No se pudo consultar el detalle.';}
  finally{if(seq===this.detailSeq)this.detailBusy=false;}
 }

 private buildDetail(){
  const s=this.summary!,primary=token('--mat-sys-primary','#006c4c'),second=token('--mat-sys-tertiary','#3d6373'),text=token('--mat-sys-on-surface-variant','#44474e'),grid=token('--mat-sys-outline-variant','#c4c6d0');
  const fmt=new Intl.NumberFormat('es-PE');
  const total=Number(s.total)||0;
  const hbar=(labels:string[],values:(number|null)[],unit:string,width=150,names?:string[])=>({animation:false,grid:{left:8,right:24,top:8,bottom:4,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(p:any)=>(names?names[p[0].dataIndex]:labels[p[0].dataIndex])+'<br>'+fmt.format(p[0].value)+' '+unit},
   xAxis:{type:'value',splitNumber:3,axisLabel:{color:text,formatter:(v:number)=>fmt.format(v)},splitLine:{lineStyle:{color:grid}}},
   yAxis:{type:'category',inverse:true,data:labels,axisLabel:{color:text,width,overflow:'truncate'},axisTick:{show:false}},
   series:[{type:'bar',barMaxWidth:16,itemStyle:{color:primary},data:values}]}) as EChartsCoreOption;
  if(this.view==='hosp'){
   this.hospRows=s.services??[];const top=this.hospRows.slice(0,12);
   this.hospChart=hbar(top.map(r=>r.name.replace(/^HOSPITALIZACI[OÓ]N (DE |QUIR[UÚ]RGICA )?/i,'')),top.map(r=>r.egresos??null),'egresos',180,top.map(r=>r.name));
   return;
  }
  if(this.view==='proc'){
   this.procRows=(s.procedures??[]).map(p=>({code:p.code,name:p.name??'Sin nombre en catálogo',total:p.total,ipress:p.ipress,share:total?100*p.total/total:0}));
   this.upsRows=(s.services??[]).map(u=>({code:u.code,name:u.name,total:u.total??0,procedimientos:u.procedimientos??0,share:total?100*(u.total??0)/total:0}));
   const top=this.procRows.slice(0,12);
   this.procChart=hbar(top.map(p=>p.name),top.map(p=>p.total),'procedimientos',240,top.map(p=>p.code+' · '+p.name));
   return;
  }
  if(this.detailKind==='E'){
   this.birthRows=s.rank.map(r=>({code:r.code,name:r.name,total:r.total,cesareas:r.cesareas??0,rate:r.typed?100*(r.cesareas??0)/r.typed:0}));
   const top=this.birthRows.slice(0,12);
   this.birthChart={animation:false,grid:{left:8,right:32,top:8,bottom:4,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number)=>v.toFixed(1)+' %'},
    xAxis:{type:'value',max:100,axisLabel:{color:text,formatter:'{value} %'},splitLine:{lineStyle:{color:grid}}},
    yAxis:{type:'category',inverse:true,data:top.map(r=>r.name),axisLabel:{color:text,width:180,overflow:'truncate'},axisTick:{show:false}},
    series:[{type:'bar',barMaxWidth:16,itemStyle:{color:primary},data:top.map(r=>Math.round(r.rate*10)/10)}]};
   return;
  }
  this.dxRows=(s.diagnoses??[]).map(d=>({code:d.code,name:d.name??'Sin descripción en el catálogo CIE-10',total:d.total,share:total?100*d.total/total:0}));
  this.chapterRows=(s.chapters??[]).map(c=>({...c,share:total?100*c.total/total:0}));
  const esc=(x:string)=>x.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]!));
  const short=(x:string)=>x.length>38?x.slice(0,37)+'…':x;
  const top=this.dxRows.slice(0,12);
  this.dxChart={animation:false,grid:{left:8,right:24,top:8,bottom:4,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(p:any)=>{const d=top[p[0].dataIndex];return esc(d.code+' · '+d.name)+'<br>'+fmt.format(d.total)+' '+this.service.unit+' · '+d.share.toFixed(1)+' %';}},
   xAxis:{type:'value',splitNumber:3,axisLabel:{color:text,formatter:(v:number)=>fmt.format(v)},splitLine:{lineStyle:{color:grid}}},
   yAxis:{type:'category',inverse:true,data:top.map(d=>d.code+' · '+short(d.name)),axisLabel:{color:text,width:220,overflow:'truncate',interval:0,fontSize:11},axisTick:{show:false}},
   series:[{type:'bar',barMaxWidth:16,itemStyle:{color:primary},data:top.map(d=>d.total)}]};
  const ch=this.chapterRows;
  this.chapterChart={animation:false,grid:{left:8,right:24,top:8,bottom:4,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(p:any)=>{const d=ch[p[0].dataIndex];return esc(d.code+' · '+d.name)+'<br>'+fmt.format(d.total)+' '+this.service.unit+' · '+d.share.toFixed(1)+' %';}},
   xAxis:{type:'value',splitNumber:3,axisLabel:{color:text,formatter:(v:number)=>fmt.format(v)},splitLine:{lineStyle:{color:grid}}},
   yAxis:{type:'category',inverse:true,data:ch.map(d=>d.code+' · '+short(d.name)),axisLabel:{color:text,width:220,overflow:'truncate',interval:0,fontSize:11},axisTick:{show:false}},
   series:[{type:'bar',barMaxWidth:14,itemStyle:{color:primary},data:ch.map(d=>d.total)}]};
  const by=new Map<string,number>();for(const d of s.demography??[])by.set(d.sexo+'|'+d.grupo_edad,d.total);
  this.demoRows=ageGroups.map((age,i)=>({age,men:by.get('1|'+(i+1))??null,women:by.get('2|'+(i+1))??null}));
  const raw=Math.max(1,...this.demoRows.map(r=>Math.max(r.men??0,r.women??0))),mag=10**Math.floor(Math.log10(raw)),max=[1,1.5,2,2.5,3,4,5,6,8,10].map(f=>f*mag).find(v=>v>=raw)!;
  this.demoChart={animation:false,legend:{top:0,textStyle:{color:text}},grid:{left:8,right:16,top:32,bottom:4,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number)=>fmt.format(Math.abs(v))},
   xAxis:{type:'value',min:-max,max,interval:max/2,axisLabel:{color:text,formatter:(v:number)=>fmt.format(Math.abs(v))},splitLine:{lineStyle:{color:grid}}},
   yAxis:{type:'category',data:ageGroups,axisLabel:{color:text},axisTick:{show:false}},
   series:[{name:'Hombres',type:'bar',stack:'p',barMaxWidth:14,itemStyle:{color:second},data:this.demoRows.map(r=>r.men===null?null:-r.men)},
    {name:'Mujeres',type:'bar',stack:'p',barMaxWidth:14,itemStyle:{color:primary},data:this.demoRows.map(r=>r.women)}]};
 }

 exportCross(){
  const ks=this.crossServices;
  const head=['Código','IPRESS','Sector','Categoría','Distrito',...ks.map(k=>k.kind+' '+k.label+' ('+k.unit+')'),'Camas (prom. mensual)','Cesáreas','Acreditaciones',...ks.map(k=>'Estado '+k.kind),'% '+this.kind+' ('+(this.bases.find(b=>b.value===this.base)?.label??'')+')','Denominador '+this.kind];
  const lines=[head,...this.cross.map(c=>[c.code,c.name,c.sector,c.categoria,c.distrito,...ks.map(k=>this.cell(c,k.kind).value),c.camas,c.cesareas,c.acreditaciones,...ks.map(k=>this.cell(c,k.kind).note),this.share(this.cell(c,this.kind).value),this.baseTotal()])];
  const quote=(v:unknown)=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';
  const url=URL.createObjectURL(new Blob(['﻿',lines.map(r=>r.map(quote).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=`produccion-${this.region}-${this.from}-${this.to}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
}
