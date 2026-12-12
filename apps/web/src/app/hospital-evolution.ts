import {Component,Input,OnChanges,OnDestroy,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {NgTemplateOutlet} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {FormsModule} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatSelectModule} from '@angular/material/select';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {NgxEchartsDirective,provideEchartsCore} from 'ngx-echarts';
import type {EChartsCoreOption} from 'echarts/core';
import {echarts,token} from './charts';
import {monthLabel} from './date-format';
import {ErrorNotice} from './error-notice';
import {UrlState} from './url-state';

type Sector='privado'|'minsa'|'essalud'|'otros';
type D1={period:string;sector:Sector|null;egresos:number|null;camas:number|null;ocupacion:number|null;permanencia:number|null;libres:number|null;pacientes_dia:number|null;camas_con_dato:number|null};
type Filters={provincia:string;sector:string;categoria:string;servicio:string;capitulo:string};
type Market={periods:{D1:string[];D2:string[]};windows:{recent:string[];previous:string[]};chapterNames:Record<string,string>;
 d1:D1[];d2:{period:string;sector:Sector;egresos:number}[];coverage:{kind:'D1'|'D2';period:string;listed:number;reported:number}[];
 chapters:{period:string;code:string;egresos:number}[];diagnoses:{code:string;name:string|null;chapter:string;total:number;recent:number|null;previous:number|null}[];
 demography:{grupo_edad:number;recent:number|null;previous:number|null}[];
 services:(D1&{code:string;name:string})[];ipressShare:{period:string;code:string;egresos:number}[];provinces:{provincia:string;egresos:number|null;months:number|null;camas:number|null;ocupacion:number|null}[];
 options:{provincias:string[];categorias:string[];servicios:{code:string;name:string}[]};packages:{code:string;period:string;sector:Sector;egresos:number}[]};
type Package={id:string;name:string;codes:string[];price:number;share:number};
type PackRow=Package&{month:number|null;year:number|null;priv:number|null;patients:number|null;revMonth:number|null;revYear:number|null;marketValue:number|null;privValue:number|null};
type Answer={key:string;question:string;answer:string;tone:'up'|'down'|'neutral';detail:string;method:string;chart:EChartsCoreOption;height:number;table:Table};
type Tile={label:string;value:string;unit:string;delta:string;trend:'up'|'down'|'flat'|'';foot:string;spark:EChartsCoreOption};
type Table={caption:string;head:string[];rows:string[][]};
type Ink={text:string;muted:string;grid:string;surface:string;gray:string;up:string;down:string};

/** Orden fijo de sectores: el color sigue al sector, nunca a su posición. */
const sectors:{key:Sector;label:string;color:string}[]=[
 {key:'privado',label:'Privado',color:'--dsp-viz-1'},{key:'minsa',label:'MINSA y gobierno regional',color:'--dsp-viz-2'},
 {key:'essalud',label:'EsSalud',color:'--dsp-viz-3'},{key:'otros',label:'FF. AA., policía y otros',color:'--dsp-viz-4'}];
const bands:[string,number,number][]=[['0–14 años',1,4],['15–29 años',5,7],['30–59 años',8,13],['60 años y más',14,15]];
const nf=(v:number,d=0)=>v.toLocaleString('es-PE',{minimumFractionDigits:d,maximumFractionDigits:d});
const compact=(v:number)=>{if(Math.abs(v)<1000)return nf(v);const k=v/1000;return nf(k,Math.abs(v)>=10000||Number.isInteger(k)?0:1)+' mil';};
const pct=(a:number|null,b:number|null)=>a===null||b===null||b<=0?null:100*(a-b)/b;
const emptyTable=():Table=>({caption:'',head:[],rows:[]});
const PACK_KEY='dsp.mercado.paquetes';
/** Paquetes de ejemplo: precio y cuota de referencia, editables por el usuario (no son datos de SUSALUD). */
const defaultPackages:Package[]=[
 {id:'cesarea',name:'Parto por cesárea',codes:['O82'],price:4500,share:10},
 {id:'parto',name:'Parto vaginal',codes:['O80'],price:3000,share:10},
 {id:'apendice',name:'Apendicitis (cirugía de emergencia)',codes:['K35','K36','K37'],price:5000,share:10},
 {id:'vesicula',name:'Vesícula (colecistectomía)',codes:['K80','K81'],price:5000,share:10},
 {id:'hernia',name:'Hernia inguinal',codes:['K40'],price:4000,share:10},
 {id:'fractura',name:'Fractura de cadera o fémur',codes:['S72'],price:8000,share:10}];
const money=(v:number)=>Math.abs(v)>=1e6?'S/ '+nf(v/1e6,1)+' M':Math.abs(v)>=1e4?'S/ '+nf(v/1e3,0)+' mil':'S/ '+nf(v,0);

/** Mercado hospitalario de la región (D1 + D2): volumen, capacidad, estacionalidad y diagnósticos que cambian. No compara IPRESS. */
@Component({selector:'app-hospital-evolution',standalone:true,imports:[NgTemplateOutlet,FormsModule,MatButtonModule,MatFormFieldModule,MatSelectModule,MatIconModule,MatCardModule,MatProgressBarModule,NgxEchartsDirective,ErrorNotice],providers:[provideEchartsCore({echarts})],
 templateUrl:'./hospital-evolution.html',styles:[':host{display:block;min-width:0;max-width:100%}'],styleUrls:['./market.css','./production-analysis.css']})
export class HospitalEvolution implements OnChanges,OnDestroy{
 private http=inject(HttpClient);private url=inject(UrlState);private seq=0;
 /** Filtros de la sección (URL: hprov, hsec, hcat, hsvc, hcap). Se aplican al elegir, sin botón. */
 filters:Filters=this.readFilters();sectors=sectors;
 answers:Answer[]=[];
 packages:Package[]=this.readPackages();packRows:PackRow[]=[];packChart:EChartsCoreOption={};packHeight=260;addCode='';
 @Input() region='';@Input() regionName='';@Input() from='';@Input() to='';
 data:Market|null=null;busy=false;error='';month=monthLabel;
 tiles:Tile[]=[];findings:string[]=[];
 volumeChart:EChartsCoreOption={};occupancyChart:EChartsCoreOption={};heatChart:EChartsCoreOption={};changeChart:EChartsCoreOption={};ageChart:EChartsCoreOption={};
 heatHeight=320;changeHeight=420;
 tables:Record<'volume'|'occupancy'|'heat'|'change'|'age',Table>={volume:emptyTable(),occupancy:emptyTable(),heat:emptyTable(),change:emptyTable(),age:emptyTable()};
 get activeFilters(){return Object.values(this.filters).filter(Boolean).length;}
 get chapterOptions(){return Object.entries(this.data?.chapterNames??{}).map(([code,name])=>({code,name}));}
 private readFilters():Filters{const q=this.url.params();return {provincia:q.get('hprov')??'',sector:q.get('hsec')??'',categoria:q.get('hcat')??'',servicio:q.get('hsvc')??'',capitulo:q.get('hcap')??''};}
 setFilter(){this.url.patch({hprov:this.filters.provincia,hsec:this.filters.sector,hcat:this.filters.categoria,hsvc:this.filters.servicio,hcap:this.filters.capitulo});void this.load();}
 clearFilters(){this.filters={provincia:'',sector:'',categoria:'',servicio:'',capitulo:''};this.setFilter();}
 private readPackages():Package[]{try{const v=JSON.parse(localStorage.getItem(PACK_KEY)??'null');if(Array.isArray(v)&&v.every(x=>x&&typeof x.name==='string'&&Array.isArray(x.codes)))return v;}catch{}return defaultPackages.map(x=>({...x}));}
 private savePackages(){try{localStorage.setItem(PACK_KEY,JSON.stringify(this.packages));}catch{}}
 private get narrow(){return typeof window!=='undefined'&&window.innerWidth<700;}
 /** Precio o cuota editados: recalcula sin volver a consultar. */
 changePackage(){for(const x of this.packages){x.price=Math.max(0,Number(x.price)||0);x.share=Math.min(100,Math.max(0,Number(x.share)||0));}this.savePackages();if(this.data)this.buildPackages(this.ink(),this.narrow);}
 removePackage(id:string){this.packages=this.packages.filter(x=>x.id!==id);this.savePackages();if(this.data)this.buildPackages(this.ink(),this.narrow);}
 addPackage(){const d=this.data?.diagnoses.find(x=>x.code===this.addCode);if(!d)return;const code=d.code.replace('.','').toUpperCase();
  this.packages=[...this.packages,{id:code+'-'+Date.now(),name:(d.name??code).slice(0,60),codes:[code],price:4500,share:10}];this.addCode='';this.savePackages();void this.load();}
 resetPackages(){this.packages=defaultPackages.map(x=>({...x}));this.savePackages();void this.load();}
 get packTotals(){const r=this.packRows.filter(x=>x.month!==null);const sum=(k:'month'|'priv'|'patients'|'revMonth'|'revYear'|'marketValue'|'privValue')=>r.reduce((a,x)=>a+(x[k]??0),0);
  return {month:sum('month'),priv:sum('priv'),patients:sum('patients'),revMonth:sum('revMonth'),revYear:sum('revYear'),marketValue:sum('marketValue'),privValue:sum('privValue')};}
 money=money;nf=nf;
 get d1Months(){return this.data?.periods.D1??[];}
 get d2Months(){return this.data?.periods.D2??[];}
 get hasWindows(){return !!this.data?.windows.recent.length;}
 get windowText(){const w=this.data?.windows;if(!w?.recent.length)return '';const r=(a:string[])=>a.length>1?this.month(a[0])+' – '+this.month(a.at(-1)!):this.month(a[0]);return r(w.recent)+' frente a '+r(w.previous);}
 ngOnChanges(){if(this.region&&this.from&&this.to)void this.load();}
 ngOnDestroy(){this.seq++;}
 async load(){
  const seq=++this.seq;this.busy=true;this.error='';
  let p=new HttpParams().set('from',this.from).set('to',this.to).set('region',this.region);
  for(const [k,v] of Object.entries(this.filters))if(v)p=p.set(k,v);
  p=p.set('codigos',[...new Set(this.packages.flatMap(x=>x.codes))].join(','));
  try{const d=await firstValueFrom(this.http.get<Market>('/api/produccion/mercado-hospitalario',{params:p}));if(seq!==this.seq)return;this.data=d;this.build();}
  catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo calcular el mercado hospitalario.';}
  finally{if(seq===this.seq)this.busy=false;}
 }

 private ink():Ink{return {text:token('--mat-sys-on-surface','#18221e'),muted:token('--mat-sys-on-surface-variant','#44474e'),grid:token('--mat-sys-outline-variant','#dfe3e6'),surface:token('--mat-sys-surface','#ffffff'),
  gray:token('--dsp-viz-muted','#9aa3a8'),up:token('--dsp-viz-up','#257de0'),down:token('--dsp-viz-down','#ec4647')};}
 private color(s:Sector){return token(sectors.find(x=>x.key===s)!.color,'#257de0');}
 /** Eje de meses: todas las etiquetas visibles y horizontales. */
 private monthAxis(months:string[],ink:Ink){return {type:'category',data:months.map((m,i)=>{const [y,n]=m.split('-'),l=this.month(m).split(' ')[0];return i===0||n==='01'?l+'\n'+y:l;}),axisLabel:{color:ink.muted,interval:0,fontSize:12,hideOverlap:false,lineHeight:16},axisTick:{show:false},axisLine:{lineStyle:{color:ink.grid}}};}
 /** Eje de valores con su título (qué se mide y en qué unidad) arriba del eje. */
 /** Eje de valores: la unidad va en cada etiqueta y en el subtítulo; name solo para ejes horizontales (centrado debajo). */
 private valueAxis(name:string,ink:Ink,fmt:(v:number)=>string,extra:object={}){return {type:'value',name,nameLocation:'middle',nameGap:30,nameTextStyle:{color:ink.muted,fontSize:12},
  axisLabel:{color:ink.muted,formatter:fmt,fontSize:12},splitLine:{lineStyle:{color:ink.grid}},axisLine:{show:false},...extra};}
 private d1(sector:Sector|null,key:keyof D1){const by=new Map(this.data!.d1.filter(r=>r.sector===sector).map(r=>[r.period,r[key] as number|null]));return this.d1Months.map(m=>by.get(m)??null);}
 private legend(ink:Ink,data?:string[]){return {top:0,left:0,itemWidth:12,itemHeight:12,itemGap:16,textStyle:{color:ink.text,fontSize:13},...(data?{data}:{})};}

 private build(){
  const d=this.data!,ink=this.ink(),narrow=typeof window!=='undefined'&&window.innerWidth<700;
  this.buildTiles(ink);
  // 1. Volumen: egresos (D2) por sector en barras apiladas con el total encima de cada mes.
  const vol=sectors.map(s=>({s,data:this.d2Months.map(m=>d.d2.find(r=>r.period===m&&r.sector===s.key)?.egresos??null)})).filter(v=>v.data.some(x=>x!==null));
  const totals=this.d2Months.map((_,i)=>vol.reduce((a,v)=>a+(v.data[i]??0),0));
  this.volumeChart={animation:false,legend:this.legend(ink,vol.map(v=>v.s.label)),grid:{left:8,right:12,top:72,bottom:8,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number|null)=>v==null?'sin dato':nf(v)+' egresos'},
   xAxis:this.monthAxis(this.d2Months,ink),yAxis:this.valueAxis('',ink,compact),
   series:[...vol.map((v,i)=>({name:v.s.label,type:'bar',stack:'t',barMaxWidth:44,data:v.data,itemStyle:{color:this.color(v.s.key),borderColor:ink.surface,borderWidth:1,borderRadius:i===vol.length-1?[4,4,0,0]:0}})),
    {name:'Total',type:'line',data:totals,symbol:'none',lineStyle:{opacity:0},tooltip:{show:false},label:{show:true,position:'top',color:ink.text,fontSize:12,fontWeight:500,formatter:(p:any)=>compact(p.value)}}]};
  this.tables.volume={caption:'Egresos por sector y mes (D2)',head:['Mes',...vol.map(v=>v.s.label),'Total'],rows:this.d2Months.map((m,i)=>[this.month(m),...vol.map(v=>v.data[i]===null?'sin dato':nf(v.data[i]!)),nf(totals[i])])};
  // 2. Ocupación por sector con el umbral de saturación (85 %) y el valor al final de cada línea.
  const occ=sectors.map(s=>({s,data:this.d1(s.key,'ocupacion')})).filter(v=>v.data.some(x=>x!==null));
  const occMax=Math.max(100,...occ.flatMap(v=>v.data.filter((x):x is number=>x!==null)));
  this.occupancyChart={animation:false,legend:this.legend(ink),grid:{left:8,right:56,top:72,bottom:8,containLabel:true},
   tooltip:{trigger:'axis',valueFormatter:(v:number|null)=>v==null?'sin dato':nf(v,1)+' %'},
   xAxis:{...this.monthAxis(this.d1Months,ink),boundaryGap:false},yAxis:this.valueAxis('',ink,v=>nf(v)+' %',{min:0,max:Math.ceil(occMax/10)*10,interval:20}),
   series:occ.map((v,i)=>({name:v.s.label,type:'line',data:v.data,connectNulls:false,symbol:'circle',symbolSize:8,itemStyle:{color:this.color(v.s.key),borderColor:ink.surface,borderWidth:2},lineStyle:{width:2,color:this.color(v.s.key)},
    endLabel:{show:true,color:ink.text,fontSize:12,formatter:(p:any)=>p.value==null?'':nf(p.value,0)+' %'},
    ...(i===0?{markLine:{silent:true,symbol:'none',lineStyle:{color:ink.muted,type:'dashed',width:1},label:{position:'insideStartTop',color:ink.muted,fontSize:12,backgroundColor:ink.surface,padding:[1,4],formatter:'Saturación 85 %'},data:[{yAxis:85}]}}:{})}))};
  const region=this.d1(null,'ocupacion');
  this.tables.occupancy={caption:'% de ocupación por sector y mes (D1)',head:['Mes',...occ.map(v=>v.s.label),'Región'],rows:this.d1Months.map((m,i)=>[this.month(m),...occ.map(v=>v.data[i]===null?'sin dato':nf(v.data[i]!,1)+' %'),region[i]===null?'sin dato':nf(region[i]!,1)+' %'])};
  // 3. Estacionalidad: capítulo × mes en un mapa de calor de un solo tono (más oscuro = más egresos).
  const tot=new Map<string,number>();for(const r of d.chapters)tot.set(r.code,(tot.get(r.code)??0)+r.egresos);
  const chs=[...tot.entries()].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([c])=>c),name=(c:string)=>d.chapterNames[c]??'Fuera de CIE-10';
  const cells=d.chapters.filter(r=>chs.includes(r.code)).map(r=>[this.d2Months.indexOf(r.period),chs.indexOf(r.code),r.egresos]);
  const hmax=Math.max(1,...cells.map(c=>c[2]));
  this.heatHeight=chs.length*32+96;
  this.heatChart={animation:false,grid:{left:8,right:12,top:28,bottom:56,containLabel:true},
   tooltip:{formatter:(p:any)=>`${name(chs[p.value[1]])}<br>${this.month(this.d2Months[p.value[0]])}: <b>${nf(p.value[2])}</b> egresos`},
   xAxis:{...this.monthAxis(this.d2Months,ink),position:'top',axisLine:{show:false},...(narrow?{axisLabel:{color:ink.muted,fontSize:11,interval:0,formatter:(v:string)=>v.slice(0,1)}}:{})},
   yAxis:{type:'category',inverse:true,data:chs.map(name),axisLabel:{color:ink.text,fontSize:12,width:narrow?96:220,overflow:'truncate'},axisTick:{show:false},axisLine:{show:false}},
   visualMap:{min:0,max:hmax,orient:'horizontal',left:'center',bottom:0,itemHeight:200,itemWidth:12,text:['Más egresos','Menos'],textStyle:{color:ink.muted,fontSize:12},inRange:{color:['#eef5fd','#9dc8f7','#338ced','#1757ac','#0e3d7e']}},
   series:[{type:'heatmap',data:cells.map(c=>({value:c,label:{color:c[2]/hmax>.5?'#ffffff':ink.text}})),itemStyle:{borderColor:ink.surface,borderWidth:2,borderRadius:3},
    label:{show:!narrow,fontSize:11,formatter:(p:any)=>compact(p.value[2])},emphasis:{itemStyle:{borderColor:ink.text,borderWidth:1}}}]};
  this.tables.heat={caption:'Egresos por capítulo CIE-10 y mes (D2)',head:['Capítulo',...this.d2Months.map(m=>this.month(m)),'Total'],
   rows:chs.map(c=>[name(c),...this.d2Months.map(m=>{const v=d.chapters.find(r=>r.code===c&&r.period===m);return v?nf(v.egresos):'sin dato';}),nf(tot.get(c)!)])};
  // 4. Diagnósticos que más cambian: antes → ahora (pesas), sube en azul y baja en rojo, con la variación rotulada.
  const k=d.windows.recent.length;
  const dx=k?d.diagnoses.filter(x=>x.recent!==null&&x.previous!==null&&x.recent!+x.previous!>=20*k)
   .map(x=>({label:x.code+' · '+(x.name??'Sin descripción en el catálogo'),before:x.previous!/k,now:x.recent!/k,change:pct(x.recent,x.previous)})):[];
  const up=dx.filter(x=>x.now>x.before).sort((a,b)=>(b.now-b.before)-(a.now-a.before)).slice(0,7);
  const down=dx.filter(x=>x.now<x.before).sort((a,b)=>(a.now-a.before)-(b.now-b.before)).slice(0,7);
  const rows=[...up,...down];this.changeHeight=rows.length*32+96;
  const pctText=(c:number|null)=>c===null?'—':(c>0?'+':c<0?'−':'')+nf(Math.abs(c),0)+' %';
  this.changeChart=rows.length?{animation:false,legend:this.legend(ink,['Antes','Ahora (sube)','Ahora (baja)']),grid:{left:8,right:56,top:48,bottom:36,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(ps:any[])=>{const r=rows[ps[0].dataIndex];return `${r.label}<br>Antes ${nf(r.before)} · ahora ${nf(r.now)} egresos al mes<br>Variación ${pctText(r.change)}`;}},
   xAxis:this.valueAxis('Egresos al mes (promedio)',ink,compact,narrow?{splitNumber:3}:{}),
   yAxis:{type:'category',inverse:true,data:rows.map(r=>r.label),axisLabel:{color:ink.text,fontSize:12,width:narrow?90:260,overflow:'truncate'},axisTick:{show:false},axisLine:{show:false}},
   series:[{name:'base',type:'bar',stack:'d',silent:true,barWidth:2,itemStyle:{color:'transparent'},tooltip:{show:false},data:rows.map(r=>Math.min(r.before,r.now))},
    {name:'tramo',type:'bar',stack:'d',silent:true,barWidth:2,itemStyle:{color:ink.gray},tooltip:{show:false},data:rows.map(r=>Math.abs(r.now-r.before))},
    {name:'Antes',type:'scatter',symbolSize:10,itemStyle:{color:ink.surface,borderColor:ink.gray,borderWidth:2},data:rows.map(r=>r.before)},
    {name:'Ahora (sube)',type:'scatter',symbolSize:12,itemStyle:{color:ink.up},data:rows.map(r=>r.now>r.before?r.now:null),label:{show:true,position:'right',distance:8,color:ink.text,fontSize:12,formatter:(p:any)=>{const r=rows[p.dataIndex];return pctText(r.change)+' (+'+nf(r.now-r.before)+')';}}},
    {name:'Ahora (baja)',type:'scatter',symbolSize:12,itemStyle:{color:ink.down},data:rows.map(r=>r.now<r.before?r.now:null),label:{show:true,position:'left',distance:8,color:ink.text,fontSize:12,formatter:(p:any)=>{const r=rows[p.dataIndex];return pctText(r.change)+' (−'+nf(r.before-r.now)+')';}}}]}:{};
  this.tables.change={caption:'Diagnósticos que más cambian, egresos al mes ('+this.windowText+')',head:['Diagnóstico','Antes','Ahora','Variación'],rows:rows.map(r=>[r.label,nf(r.before),nf(r.now),pctText(r.change)])};
  // 5. Perfil por edad: % de egresos de cada tramo antes y ahora (dos tonos del mismo azul).
  const share=(key:'recent'|'previous',a:number,b:number)=>{const all=d.demography.reduce((s,r)=>s+(r[key]??0),0);return all?100*d.demography.filter(r=>r.grupo_edad>=a&&r.grupo_edad<=b).reduce((s,r)=>s+(r[key]??0),0)/all:null;};
  const ageVol=(key:'recent'|'previous',a:number,b:number)=>d.demography.filter(r=>r.grupo_edad>=a&&r.grupo_edad<=b).reduce((s,r)=>s+(r[key]??0),0)/k;
  const age=bands.map(([b,lo,hi])=>({b,prev:share('previous',lo,hi),now:share('recent',lo,hi),prevN:k?ageVol('previous',lo,hi):0,nowN:k?ageVol('recent',lo,hi):0}));
  this.ageChart=k?{animation:false,legend:this.legend(ink),grid:{left:8,right:130,top:40,bottom:36,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number|null)=>v==null?'—':nf(v,1)+' %'},
   xAxis:this.valueAxis('% de egresos',ink,v=>nf(v)+' %'),yAxis:{type:'category',inverse:true,data:age.map(a=>a.b),axisLabel:{color:ink.text,fontSize:12},axisTick:{show:false}},
   series:[{name:'Antes',type:'bar',barMaxWidth:14,barGap:'20%',itemStyle:{color:'#9dc8f7',borderRadius:[0,4,4,0]},data:age.map(a=>a.prev),label:{show:true,position:'right',color:ink.muted,fontSize:12,formatter:(p:any)=>nf(p.value,1)+' % · '+nf(age[p.dataIndex].prevN)+' al mes'}},
    {name:'Ahora',type:'bar',barMaxWidth:14,itemStyle:{color:'#1757ac',borderRadius:[0,4,4,0]},data:age.map(a=>a.now),label:{show:true,position:'right',color:ink.text,fontSize:12,formatter:(p:any)=>nf(p.value,1)+' % · '+nf(age[p.dataIndex].nowN)+' al mes'}}]}:{};
  this.tables.age={caption:'% de egresos por tramo de edad ('+this.windowText+')',head:['Edad','Antes (%)','Antes (egresos al mes)','Ahora (%)','Ahora (egresos al mes)'],rows:age.map(a=>[a.b,a.prev===null?'—':nf(a.prev,1)+' %',nf(a.prevN),a.now===null?'—':nf(a.now,1)+' %',nf(a.nowN)])};
  this.findings=this.buildFindings(occ);
  this.answers=this.buildAnswers(ink,narrow);
  this.buildPackages(ink,narrow);
 }

 /** Fila de indicadores: valor del último mes con dato, variación frente al mes anterior con dato y minigráfico del rango. */
 private buildTiles(ink:Ink){
  const d=this.data!,tiles:Tile[]=[];
  const tile=(label:string,months:string[],series:(number|null)[],unit:string,digits:number,deltaKind:'pct'|'pp'|'abs',foot:string)=>{
   let i=series.length-1;while(i>=0&&series[i]===null)i--;if(i<0)return;
   let j=i-1;while(j>=0&&series[j]===null)j--;
   const v=series[i]!,prev=j>=0?series[j]:null,diff=prev===null?null:deltaKind==='pct'?pct(v,prev):v-prev;
   const u=deltaKind==='pct'?' %':deltaKind==='pp'?' pp':' '+unit;
   tiles.push({label,value:nf(v,digits),unit,trend:diff===null?'':Math.abs(diff)<.05?'flat':diff>0?'up':'down',
    delta:diff===null?'':(diff>0?'+':diff<0?'−':'')+nf(Math.abs(diff),deltaKind==='abs'?digits:1)+u+' vs. '+this.month(months[j]),foot:this.month(months[i])+' · '+foot,
    spark:{animation:false,grid:{left:2,right:2,top:6,bottom:2},xAxis:{type:'category',show:false,data:months.map(m=>this.month(m)),boundaryGap:false},yAxis:{type:'value',show:false,scale:true},
     tooltip:{trigger:'axis',valueFormatter:(x:number|null)=>x==null?'sin dato':nf(x,digits)+(unit==='%'?' %':' '+unit)},
     series:[{type:'line',data:series,symbol:'none',connectNulls:false,lineStyle:{width:2,color:ink.up},areaStyle:{color:ink.up,opacity:.08}}]}});
  };
  const cov=(kind:'D1'|'D2',m:string|undefined)=>{const c=d.coverage.find(x=>x.kind===kind&&x.period===m);return c?c.reported+' de '+c.listed+' IPRESS con reporte':'';};
  const egr=this.d1(null,'egresos'),priv=this.d1('privado','egresos');
  tile('Egresos hospitalarios',this.d1Months,egr,'egresos',0,'pct',cov('D1',this.d1Months.at(-1)));
  tile('Camas',this.d1Months,this.d1(null,'camas'),'camas',0,'abs','todos los sectores');
  tile('Ocupación de camas',this.d1Months,this.d1(null,'ocupacion'),'%',1,'pp','pacientes-día ÷ días-cama');
  tile('Estancia media',this.d1Months,this.d1(null,'permanencia'),'días',1,'abs','días de estancia ÷ egresos');
  if(!this.filters.sector)tile('Participación privada',this.d1Months,this.d1Months.map((_,i)=>priv[i]===null||!egr[i]?null:100*priv[i]!/egr[i]!),'%',1,'pp','de los egresos');
  const dx=this.d2Months.map(m=>{const r=d.d2.filter(x=>x.period===m);return r.length?r.reduce((a,x)=>a+x.egresos,0):null;});
  tile('Egresos por diagnóstico',this.d2Months,dx,'registros',0,'pct',cov('D2',this.d2Months.at(-1)));
  this.tiles=tiles;
 }

 /** Hallazgos en lenguaje llano, solo con cifras presentes. */
 private buildFindings(occ:{s:typeof sectors[number];data:(number|null)[]}[]){
  const out:string[]=[],d=this.data!;
  const lastOf=(a:(number|null)[])=>{let i=a.length-1;while(i>=0&&a[i]===null)i--;return i;};
  const sat=occ.map(o=>({o,i:lastOf(o.data)})).filter(x=>x.i>=0&&x.o.data[x.i]!>=85);
  if(sat.length)out.push(sat.map(x=>`${x.o.s.label} al ${nf(x.o.data[x.i]!,0)} %`).join(' y ')+` de ocupación en ${this.month(this.d1Months[sat[0].i])}, sobre el umbral de saturación del 85 %.`);
  const free=this.d1('privado','libres'),fi=lastOf(free);
  if(fi>=0&&free[fi]!>0)out.push(`El sector privado tuvo ${nf(free[fi]!)} días-cama libres en ${this.month(this.d1Months[fi])}: capacidad disponible para la demanda que no cabe en el sector público.`);
  const ch=new Map<string,{r:number;p:number}>();for(const r of d.chapters){const x=ch.get(r.code)??{r:0,p:0};if(d.windows.recent.includes(r.period))x.r+=r.egresos;if(d.windows.previous.includes(r.period))x.p+=r.egresos;ch.set(r.code,x);}
  const moves=[...ch.entries()].filter(([,x])=>x.p>=30).map(([c,x])=>({c,v:pct(x.r,x.p)!})).sort((a,b)=>b.v-a.v);
  const nm=(c:string)=>(d.chapterNames[c]??c).toLowerCase();
  if(moves[0]&&moves[0].v>0)out.push(`Lo que más crece: ${nm(moves[0].c)}, +${nf(moves[0].v,0)} % (${this.windowText}).`);
  const lo=moves.at(-1);if(lo&&lo.v<0)out.push(`Lo que más cae: ${nm(lo.c)}, −${nf(Math.abs(lo.v),0)} %.`);
  return out;
 }

 /** Preguntas de un inversionista, cada una respondida con una cifra, una frase y un gráfico. Solo se muestran las que tienen datos. */
 private buildAnswers(ink:Ink,narrow:boolean):Answer[]{
  const d=this.data!,out:Answer[]=[],days=(m:string)=>{const [y,n]=m.split('-').map(Number);return new Date(y,n,0).getDate();};
  const lastIdx=(a:(number|null)[])=>{let i=a.length-1;while(i>=0&&a[i]===null)i--;return i;};
  const bars=(cats:string[],vals:(number|null)[],colors:string[],fmt:(v:number)=>string,axis:string,extra:object={},axisFmt:(v:number)=>string=fmt):EChartsCoreOption=>({animation:false,grid:{left:8,right:narrow?90:150,top:8,bottom:32,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number|null)=>v==null?'sin dato':fmt(v)},
   xAxis:this.valueAxis(axis,ink,axisFmt,narrow?{splitNumber:3}:{}),yAxis:{type:'category',inverse:true,data:cats,axisLabel:{color:ink.text,fontSize:12,width:narrow?100:170,overflow:'truncate'},axisTick:{show:false},axisLine:{show:false}},
   series:[{type:'bar',barMaxWidth:18,data:vals.map((v,i)=>({value:v,itemStyle:{color:colors[i%colors.length],borderRadius:v!==null&&v<0?[4,0,0,4]:[0,4,4,0]}})),
    label:{show:true,position:'right',color:ink.text,fontSize:12,formatter:(p:any)=>p.value==null?'':fmt(p.value)},...extra}]});
  // 1. ¿Crece la demanda? Egresos (D2) al mes: últimos meses frente a los anteriores, y estacionalidad.
  const tot=this.d2Months.map(m=>{const r=d.d2.filter(x=>x.period===m);return r.length?r.reduce((a,x)=>a+x.egresos,0):null;});
  const w=d.windows,avg=(ms:string[])=>{const v=ms.map(m=>tot[this.d2Months.indexOf(m)]).filter((x):x is number=>x!==null);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
  const now=avg(w.recent),before=avg(w.previous),g=pct(now,before);
  if(g!==null){
   const vals=tot.filter((x):x is number=>x!==null),hi=Math.max(...vals),lo=Math.min(...vals),him=this.d2Months[tot.indexOf(hi)],lom=this.d2Months[tot.indexOf(lo)];
   out.push({key:'demanda',question:'¿Está creciendo la demanda hospitalaria?',answer:(g>0?'+':g<0?'−':'')+nf(Math.abs(g),1)+' % · '+(now!-before!>=0?'+':'−')+nf(Math.abs(now!-before!))+' egresos al mes',tone:g>0?'up':g<0?'down':'neutral',
    detail:`Egresos al mes: ${nf(now!)} en ${this.windowText.split(' frente a ')[0]} frente a ${nf(before!)} antes. El mes más alto (${this.month(him)}) tuvo ${nf(pct(hi,lo)!,0)} % más egresos que el más bajo (${this.month(lom)}): la demanda es estacional.`,
    method:'Promedio mensual de egresos por diagnóstico (D2) de los últimos meses frente a los anteriores.',height:240,
    chart:{animation:false,grid:{left:8,right:12,top:16,bottom:8,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number|null)=>v==null?'sin archivo':nf(v)+' egresos'},
     xAxis:this.monthAxis(this.d2Months,ink),yAxis:this.valueAxis('',ink,compact),
     series:[{type:'bar',barMaxWidth:32,data:tot.map((v,i)=>({value:v,itemStyle:{color:w.recent.includes(this.d2Months[i])?ink.up:w.previous.includes(this.d2Months[i])?'#9dc8f7':'#dfe3e6',borderRadius:[4,4,0,0]}}))}]},
    table:{caption:'Egresos al mes (D2)',head:['Mes','Egresos','Ventana'],rows:this.d2Months.map((m,i)=>[this.month(m),tot[i]===null?'sin archivo':nf(tot[i]!),w.recent.includes(m)?'Ahora':w.previous.includes(m)?'Antes':''])}});
  }
  // 2. ¿Faltan camas? Camas necesarias para operar al 85 % frente a las camas que hay, por sector, en el último mes con dato.
  const last=this.d1Months.at(-1);
  if(last){
   const need=(r:D1|undefined)=>r&&r.pacientes_dia!==null&&r.camas_con_dato?r.pacientes_dia/(days(last)*.85)-r.camas_con_dato:null;
   const rows=sectors.map(s=>({s,gap:need(d.d1.find(r=>r.period===last&&r.sector===s.key))})).filter(x=>x.gap!==null);
   const region=need(d.d1.find(r=>r.period===last&&r.sector===null));
   if(region!==null&&rows.length){
    const short=rows.filter(r=>r.gap!>0).sort((a,b)=>b.gap!-a.gap!),missing=short.reduce((a,r)=>a+r.gap!,0);
    out.push({key:'camas',question:'¿Faltan camas en la región?',answer:missing>=1?`Faltan ${nf(missing)} camas`:'No faltan camas',tone:missing>=1?'down':'up',
     detail:(short.length?`${short.map(r=>r.s.label+': faltan '+nf(r.gap!)).join('; ')}. `:'')+(rows.some(r=>r.gap!<0)?`${rows.filter(r=>r.gap!<0).map(r=>r.s.label+': sobran '+nf(-r.gap!)).join('; ')}.`:'')+` En el balance regional ${region>0?'faltan '+nf(region):'sobran '+nf(-region)}: la falta en unos sectores convive con camas libres en otros. Datos de ${this.month(last)}.`,
     method:'Camas necesarias = pacientes-día del mes ÷ (días del mes × 85 %), menos las camas reportadas. Positivo: faltan; negativo: sobran.',height:rows.length*44+48,
     chart:bars(rows.map(r=>r.s.label),rows.map(r=>Math.round(r.gap!)),rows.map(r=>r.gap!>0?ink.down:ink.up),v=>(v>0?'faltan ':v<0?'sobran ':'')+nf(Math.abs(v)),'Camas que faltan (+) o sobran (−) para operar al 85 %',{markLine:{silent:true,symbol:'none',lineStyle:{color:ink.muted},label:{show:false},data:[{xAxis:0}]}},v=>(v>0?'+':v<0?'−':'')+nf(Math.abs(v))),
     table:{caption:'Camas que faltan o sobran al 85 % ('+this.month(last)+')',head:['Sector','Camas','Faltan (+) / sobran (−)'],rows:rows.map(r=>[r.s.label,nf(d.d1.find(x=>x.period===last&&x.sector===r.s.key)?.camas_con_dato??0),nf(Math.round(r.gap!))])}});
   }
  }
  // 3. ¿Cuánta capacidad privada está ociosa? Días-cama libres ÷ días del mes = camas vacías en un día promedio.
  const free=this.d1('privado','libres'),beds=this.d1('privado','camas');
  const empty=this.d1Months.map((m,i)=>free[i]===null?null:free[i]!/days(m));const fi=lastIdx(empty);
  if(fi>=0&&beds[fi]){
   out.push({key:'ociosa',question:'¿Cuánta capacidad privada está sin usar?',answer:`${nf(Math.max(0,empty[fi]!))} camas vacías al día`,tone:'neutral',
    detail:`En ${this.month(this.d1Months[fi])}, ${nf(100*Math.max(0,empty[fi]!)/beds[fi]!,0)} % de las ${nf(beds[fi]!)} camas privadas estuvieron vacías en un día promedio: capacidad que se puede llenar con convenios antes de invertir en camas nuevas.`,
    method:'Días-cama disponibles menos pacientes-día del sector privado, dividido entre los días del mes (D1).',height:220,
    chart:{animation:false,grid:{left:8,right:12,top:16,bottom:8,containLabel:true},tooltip:{trigger:'axis',valueFormatter:(v:number|null)=>v==null?'sin dato':nf(v)+' camas'},
     xAxis:{...this.monthAxis(this.d1Months,ink),boundaryGap:false},yAxis:this.valueAxis('',ink,v=>nf(v),{min:0}),
     series:[{type:'line',data:empty.map(v=>v===null?null:Math.round(v)),symbol:'circle',symbolSize:8,itemStyle:{color:token('--dsp-viz-1','#257de0')},lineStyle:{width:2},areaStyle:{opacity:.1},
      label:{show:true,position:'top',color:ink.text,fontSize:12}}]},
    table:{caption:'Camas privadas vacías en un día promedio (D1)',head:['Mes','Camas vacías','Camas privadas'],rows:this.d1Months.map((m,i)=>[this.month(m),empty[i]===null?'sin dato':nf(empty[i]!),beds[i]===null?'sin dato':nf(beds[i]!)])}});
  }
  // 4. ¿Qué especialidades están bajo más presión? Ocupación por servicio en el último mes.
  if(last){
   const svc=d.services.filter(r=>r.period===last&&r.ocupacion!==null).sort((a,b)=>b.ocupacion!-a.ocupacion!).slice(0,10);
   if(svc.length){
    const top=svc[0];
    out.push({key:'servicios',question:'¿Qué especialidades están bajo más presión?',answer:`${this.title(top.name)}: ${nf(top.ocupacion!,0)} % · ${top.egresos===null?'—':nf(top.egresos)} egresos`,tone:top.ocupacion!>=85?'down':'neutral',
     detail:`${this.title(top.name)} tuvo ${top.egresos===null?'—':nf(top.egresos)} egresos con ${top.camas===null?'—':nf(top.camas)} camas. ${svc.filter(r=>r.ocupacion!>=85).length} de ${svc.length} servicios superan el 85 % de ocupación en ${this.month(last)}. Un servicio saturado con estancia corta es una oportunidad para captar pacientes.`,
     method:'Pacientes-día ÷ días-cama disponibles de cada servicio de hospitalización (D1), todos los filtros aplicados.',height:svc.length*34+56,
     chart:bars(svc.map(r=>this.title(r.name)),svc.map(r=>r.ocupacion),svc.map(r=>r.ocupacion!>=85?ink.down:ink.up),v=>nf(v,0)+' %','% de ocupación',{markLine:{silent:true,symbol:'none',lineStyle:{color:ink.muted,type:'dashed'},label:{color:ink.muted,position:'start',formatter:'85 %'},data:[{xAxis:85}]},label:{show:true,position:'right',color:ink.text,fontSize:12,formatter:(p:any)=>{const r=svc[p.dataIndex];return nf(r.ocupacion!,0)+' % · '+(r.egresos===null?'—':nf(r.egresos))+' egresos';}}},v=>nf(v,0)+' %'),
     table:{caption:'Ocupación por servicio ('+this.month(last)+')',head:['Servicio','% ocupación','Camas','Egresos','Estancia media'],rows:svc.map(r=>[this.title(r.name),nf(r.ocupacion!,1)+' %',r.camas===null?'—':nf(r.camas),r.egresos===null?'—':nf(r.egresos),r.permanencia===null?'—':nf(r.permanencia,1)+' días'])}});
   }
  }
  // 6. ¿Dónde está la demanda? Egresos por provincia (promedio mensual) con camas y ocupación.
  const pv=d.provinces.filter(r=>r.egresos!==null&&r.months).slice(0,8);
  if(pv.length>1){
   const all=pv.reduce((a,r)=>a+r.egresos!,0),top=pv[0];
   out.push({key:'provincias',question:'¿Dónde está la demanda?',answer:`${this.title(top.provincia)}: ${nf(top.egresos!/top.months!)} egresos al mes (${nf(100*top.egresos!/all,0)} %)`,tone:'neutral',
    detail:`${this.title(top.provincia)} concentra el ${nf(100*top.egresos!/all,0)} % de los egresos del rango`+(top.ocupacion!==null?` y opera al ${nf(top.ocupacion,0)} % de ocupación.`:'.')+pv.filter(r=>r!==top&&r.ocupacion!==null&&r.ocupacion>=85).map(r=>` ${this.title(r.provincia)} está saturada (${nf(r.ocupacion!,0)} %).`).join(''),
    method:'Egresos por diagnóstico (D2) del rango, promedio mensual; camas y ocupación del último mes de D1.',height:pv.length*34+56,
    chart:bars(pv.map(r=>this.title(r.provincia)),pv.map(r=>Math.round(r.egresos!/r.months!)),[token('--dsp-viz-1','#257de0')],v=>nf(v),'Egresos al mes (promedio)'),
    table:{caption:'Demanda y capacidad por provincia',head:['Provincia','Egresos al mes','Camas','% ocupación'],rows:pv.map(r=>[this.title(r.provincia),nf(r.egresos!/r.months!),r.camas===null?'—':nf(r.camas),r.ocupacion===null?'—':nf(r.ocupacion,1)+' %'])}});
  }
  return out;
 }
 /** Simulador: volumen mensual del paquete (todos los sectores, con filtros) × cuota × precio. */
 private buildPackages(ink:Ink,narrow:boolean){
  const d=this.data!,n=this.d2Months.length;
  this.packRows=this.packages.map(x=>{
   const rows=d.packages.filter(r=>x.codes.includes(r.code));
   if(!n)return {...x,month:null,year:null,priv:null,patients:null,revMonth:null,revYear:null,marketValue:null,privValue:null};
   const month=rows.reduce((a,r)=>a+r.egresos,0)/n,priv=rows.filter(r=>r.sector==='privado').reduce((a,r)=>a+r.egresos,0)/n,patients=month*x.share/100;
   return {...x,month,year:month*12,priv,patients,revMonth:patients*x.price,revYear:patients*x.price*12,marketValue:month*12*x.price,privValue:priv*12*x.price};});
  const rows=this.packRows.filter(r=>r.revYear!==null).sort((a,b)=>b.revYear!-a.revYear!);
  this.packHeight=rows.length*40+64;
  this.packChart={animation:false,grid:{left:8,right:narrow?110:170,top:8,bottom:36,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(ps:any[])=>{const r=rows[ps[0].dataIndex];return `${r.name}<br>${nf(r.patients!,0)} pacientes al mes × ${money(r.price)}<br>${money(r.revMonth!)} al mes · <b>${money(r.revYear!)} al año</b>`;}},
   xAxis:this.valueAxis('Ingreso al año con tu cuota',ink,v=>money(v),narrow?{splitNumber:2}:{splitNumber:4}),
   yAxis:{type:'category',inverse:true,data:rows.map(r=>r.name),axisLabel:{color:ink.text,fontSize:12,width:narrow?100:220,overflow:'truncate'},axisTick:{show:false},axisLine:{show:false}},
   series:[{type:'bar',barMaxWidth:20,itemStyle:{color:token('--dsp-viz-1','#257de0'),borderRadius:[0,4,4,0]},data:rows.map(r=>Math.round(r.revYear!)),
    label:{show:true,position:'right',color:ink.text,fontSize:12,formatter:(p:any)=>{const r=rows[p.dataIndex];return money(r.revYear!)+' · '+nf(r.patients!,0)+' pac./mes';}}}]};
 }
 private title(s:string){return s.toLowerCase().replace(/(^|[\s\-(])\S/g,c=>c.toUpperCase());}
}
