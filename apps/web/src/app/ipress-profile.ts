import {Component,OnInit,OnDestroy,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatAutocompleteModule} from '@angular/material/autocomplete';
import {MatTableModule} from '@angular/material/table';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatIconModule} from '@angular/material/icon';
import {NgxEchartsDirective,provideEchartsCore} from 'ngx-echarts';
import type {EChartsCoreOption} from 'echarts/core';
import {monthLabel} from './date-format';
import {echarts,token} from './charts';
import {UrlState} from './url-state';
import {GlobalFilters,isMonth} from './filters';
import {services} from './production-analysis';
import {ErrorNotice} from './error-notice';
import {LoadingSkeleton} from './loading-skeleton';

type Kind=typeof services[number]['kind'];
type Info={code:string;name:string;categoria:string|null;sector:string|null;ambito:string|null;region:string;regionName:string|null;provincia:string|null;distrito:string|null;unidadEjecutora:string|null};
type Own={kind:Kind;total:string;rank:number;ipress:number;regional:string;sector:string|null;sector_rank:number;sector_ipress:number;sector_total:string};
type Profile={info:Info;from:string;to:string;periods:string[];production:Own[];loaded:{kind:Kind;months:number}[];competitors:{kind:Kind;code:string;name:string;total:string;rank:number}[];
 monthly:{period:string;values:Partial<Record<Kind,string>>;status:Partial<Record<Kind,string>>;acreditaciones:string|null}[];
 hospital:{camas:number|null;ocupacion:number|null;permanencia:number|null;mortalidad:number|null;egresos:number|null}|null;births:{cesareas:number|null;typed:number|null}|null;people:{B1:number|null;C1:number|null};
 accreditation:{months:number;total:string|null;rank?:number;ipress?:number;regional?:string;sector?:string|null;sector_rank?:number;sector_ipress?:number}};
type Hit={code:string;name:string;categoria:string|null;sector:string|null;distrito:string|null;region:string|null};
type Tile={kind:Kind;label:string;unit:string;value:number|null;note:string;rank:string;share:string};

/** Ficha de una IPRESS: todas las fuentes cruzadas por código, con su posición frente a la competencia del mismo sector y región. */
@Component({selector:'app-ipress-profile',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatAutocompleteModule,MatTableModule,MatProgressBarModule,MatIconModule,NgxEchartsDirective,ErrorNotice,LoadingSkeleton],providers:[provideEchartsCore({echarts})],templateUrl:'./ipress-profile.html',styleUrls:['./market.css','./production-analysis.css','./ipress-profile.css']})
export class IpressProfile implements OnInit,OnDestroy{
 private http=inject(HttpClient);private url=inject(UrlState);filters=inject(GlobalFilters);private alive=true;private seq=0;private searchSeq=0;private timer?:ReturnType<typeof setTimeout>;
 private subs=[this.url.opened.subscribe(()=>this.fromUrl()),this.url.popped.subscribe(()=>this.fromUrl())];
 month=monthLabel;
 code='';from='';to='';kind:Kind='B1';busy=false;error='';data:Profile|null=null;
 query='';hits:Hit[]=[];top:{code:string;name:string;categoria:string;distrito:string;sector:string}[]=[];topNote='';
 tiles:Tile[]=[];compRows:{code:string;name:string;total:number;rank:number;share:number|null;own:boolean}[]=[];kinds:typeof services=[];
 compCols=['rank','name','total','share'];chart:EChartsCoreOption={};
 get applied(){return !this.from?'':this.from===this.to?this.month(this.from):this.month(this.from)+' – '+this.month(this.to);}
 get service(){return services.find(s=>s.kind===this.kind)!;}
 get monthCols(){return ['period',...this.kinds.map(k=>k.kind),'ac'];}
 get place(){const i=this.data?.info;return i?[i.distrito,i.provincia,i.regionName].filter(Boolean).join(', '):'';}
 get perPerson(){const t=this.own('B1'),p=this.data?.people.B1;return t&&p?Number(t.total)/p:null;}
 get cesarean(){const b=this.data?.births;return b?.typed?100*(b.cesareas??0)/b.typed:null;}
 sectorName(s:string|null|undefined){return !s?'Sin sector':s==='PRIVADO'?'Privado':s.charAt(0)+s.slice(1).toLowerCase();}
 own(k:Kind){return this.data?.production.find(p=>p.kind===k);}
 ficha(code:string){return this.filters.ipressHref(code);}
 /** Enlace a Producción asistencial ya filtrada por esta IPRESS y servicio. */
 productionHref(k:Kind){return '/produccion?'+this.filters.query({servicio:k,ipress:this.code,sector:this.data?.info.sector??null,fin:null});}
 marketHref(){return '/mercado?'+this.filters.query();}
 follow(e:MouseEvent,href:string){this.url.follow(e,href);}
 cell(m:Profile['monthly'][number],k:Kind){const v=m.values[k];if(v!=null)return new Intl.NumberFormat('es-PE').format(Number(v));const s=m.status[k];return s&&s!=='reporto'?'s/d':'—';}

 /** Resumen con IA (Nous Portal), solo si la API tiene AI_API_KEY. Se pide con un clic y se descarta al cambiar de ficha o rango. */
 aiOn=false;aiBusy=false;aiText='';aiError='';
 async summarize(){if(this.aiBusy||!this.code)return;this.aiBusy=true;this.aiError='';this.aiText='';const seq=this.seq;
  try{const r=await firstValueFrom(this.http.get<{text:string}>('/api/ia/ipress/'+this.code,{params:new HttpParams().set('from',this.from).set('to',this.to)}));if(seq===this.seq)this.aiText=r.text;}
  catch(e:any){if(seq===this.seq)this.aiError=e.error?.message??'No se pudo generar el resumen.';}finally{this.aiBusy=false;}}
 ngOnInit(){this.fromUrl();firstValueFrom(this.http.get<{enabled:boolean}>('/api/ia/estado')).then(r=>this.aiOn=r.enabled,()=>{});}
 ngOnDestroy(){this.alive=false;this.seq++;this.subs.forEach(s=>s.unsubscribe());clearTimeout(this.timer);}
 /** Código y rango salen de la URL; si el enlace no trae rango, se usa el global. */
 private fromUrl(){if(!this.alive||this.url.path()!=='/ipress')return;const q=this.url.params(),g=this.filters.state();
  const code=q.get('codigo')??'',from=q.get('desde'),to=q.get('hasta'),k=q.get('servicio');
  this.from=isMonth(from)?from:g.from;this.to=isMonth(to)?to:g.to;if(services.some(s=>s.kind===k))this.kind=k as Kind;
  this.code=/^\d{8}$/.test(code)?code:'';
  if(this.code)void this.load();else{this.data=null;void this.loadTop();}}
 changeRange(){if(this.from>this.to)[this.from,this.to]=[this.to,this.from];void this.load();}
 async load(){const seq=++this.seq;this.busy=true;this.error='';this.aiText='';this.aiError='';
  let p=new HttpParams();if(this.from&&this.to)p=p.set('from',this.from).set('to',this.to);
  try{const d=await firstValueFrom(this.http.get<Profile>('/api/ipress/'+this.code,{params:p}));if(seq!==this.seq)return;
   this.data=d;this.from=d.from;this.to=d.to;this.query='';this.hits=[];
   this.filters.set({region:d.info.region||this.filters.state().region,...(d.from?{from:d.from,to:d.to}:{})});
   this.kinds=services.filter(s=>d.loaded.some(l=>l.kind===s.kind));
   if(!this.kinds.some(s=>s.kind===this.kind))this.kind=this.kinds.find(s=>this.own(s.kind))?.kind??this.kinds[0]?.kind??'B1';
   this.build();this.sync();}
  catch(e:any){if(seq===this.seq){this.data=null;this.error=e.error?.message??'No se pudo consultar la IPRESS.';}}
  finally{if(seq===this.seq)this.busy=false;}}
 private sync(){if(this.alive)this.url.patch({codigo:this.code,desde:this.from,hasta:this.to,servicio:this.kind});}
 selectKind(k:Kind){this.kind=k;this.buildKind();this.sync();}

 private build(){const d=this.data!,pct=new Intl.NumberFormat('es-PE',{maximumFractionDigits:1});
  this.tiles=this.kinds.map(s=>{const o=this.own(s.kind),st=d.monthly.map(m=>m.status[s.kind]).filter(Boolean),reported=st.filter(x=>x==='reporto').length;
   const note=o?`${reported} de ${d.loaded.find(l=>l.kind===s.kind)?.months??0} meses con dato`:st.length&&!reported?'Sin dato (NE) en el rango':'No figura en la tabla';
   return {kind:s.kind,label:s.label,unit:s.unit,value:o?Number(o.total):null,note,
    rank:o?`N.º ${o.sector_rank} de ${o.sector_ipress} · ${this.sectorName(o.sector)}`:'',
    share:o?`${pct.format(100*Number(o.total)/Number(o.sector_total||1))}% del sector · ${pct.format(100*Number(o.total)/Number(o.regional||1))}% de la región`:''};});
  this.buildKind();}
 private buildKind(){const d=this.data!,o=this.own(this.kind),sectorTotal=Number(o?.sector_total??0);
  this.compRows=d.competitors.filter(c=>c.kind===this.kind).map(c=>({code:c.code,name:c.name,total:Number(c.total),rank:c.rank,share:sectorTotal?100*Number(c.total)/sectorTotal:null,own:c.code===this.code}));
  const primary=token('--mat-sys-primary','#006c4c'),text=token('--mat-sys-on-surface-variant','#44474e'),grid=token('--mat-sys-outline-variant','#c4c6d0'),fmt=new Intl.NumberFormat('es-PE');
  const rows=d.monthly.filter(m=>m.status[this.kind]!==undefined||m.values[this.kind]!==undefined);
  this.chart={animation:false,grid:{left:8,right:16,top:12,bottom:4,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(p:any)=>{const m=rows[p[0].dataIndex];return this.month(m.period)+'<br>'+(m.values[this.kind]==null?'Sin dato':fmt.format(Number(m.values[this.kind]))+' '+this.service.unit);}},
   xAxis:{type:'category',data:rows.map(m=>this.month(m.period)),axisLabel:{color:text},axisTick:{show:false}},
   yAxis:{type:'value',axisLabel:{color:text,formatter:(v:number)=>fmt.format(v)},splitLine:{lineStyle:{color:grid}}},
   series:[{type:'bar',barMaxWidth:28,itemStyle:{color:primary},data:rows.map(m=>m.values[this.kind]==null?null:Number(m.values[this.kind]))}]};}

 /** Sin IPRESS elegida: las principales de la región y sector globales, para entrar con un clic. */
 private async loadTop(){const seq=++this.seq;this.busy=true;this.error='';this.top=[];this.topNote='';
  try{let {region,from,to,sector}=this.filters.state();
   if(!region||!from||!to){const imps=(await firstValueFrom(this.http.get<{period:string;region_code:string;active:boolean}[]>('/api/produccion/imports'))).filter(i=>i.active);
    region=region&&imps.some(i=>i.region_code===region)?region:imps.some(i=>i.region_code==='16')?'16':imps[0]?.region_code??'';
    const ps=imps.filter(i=>i.region_code===region).map(i=>i.period).sort();from=from||ps.at(-1)||'';to=to||ps.at(-1)||'';}
   if(!region||!from)return;
   const d=await firstValueFrom(this.http.get<{rows:{code:string;name:string;categoria:string;distrito:string;sector:string}[]}>('/api/produccion/cruce',{params:new HttpParams().set('region',region).set('from',from).set('to',to).set('sector',sector??'PRIVADO')}));
   if(seq!==this.seq)return;this.top=d.rows.slice(0,24);this.topNote=this.sectorName(sector??'PRIVADO')+' · '+(from===to?this.month(from):this.month(from)+' – '+this.month(to));}
  catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo consultar las IPRESS.';}finally{if(seq===this.seq)this.busy=false;}}
 search(){clearTimeout(this.timer);const q=this.query.trim();if(q.length<2){this.hits=[];return;}
  this.timer=setTimeout(async()=>{const seq=++this.searchSeq;try{const d=await firstValueFrom(this.http.get<{rows:Hit[]}>('/api/ipress/buscar',{params:new HttpParams().set('q',q).set('region',this.filters.state().region)}));if(seq===this.searchSeq)this.hits=d.rows;}catch{if(seq===this.searchSeq)this.hits=[];}},250);}
 pick(code:string){this.url.open('/ipress',this.filters.ipressHref(code).split('?')[1]);}
}
