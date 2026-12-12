import {Component,Input,OnChanges,OnDestroy,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {NgTemplateOutlet} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatCardModule} from '@angular/material/card';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {NgxEchartsDirective,provideEchartsCore} from 'ngx-echarts';
import type {EChartsCoreOption} from 'echarts/core';
import {echarts,token} from './charts';
import {monthLabel} from './date-format';
import {ErrorNotice} from './error-notice';

type Sector='privado'|'minsa'|'essalud'|'otros';
type D1={period:string;sector:Sector|null;egresos:number|null;camas:number|null;ocupacion:number|null;permanencia:number|null;libres:number|null};
type Market={periods:{D1:string[];D2:string[]};windows:{recent:string[];previous:string[]};chapterNames:Record<string,string>;
 d1:D1[];d2:{period:string;sector:Sector;egresos:number}[];coverage:{kind:'D1'|'D2';period:string;listed:number;reported:number}[];
 chapters:{period:string;code:string;egresos:number}[];diagnoses:{code:string;name:string|null;chapter:string;total:number;recent:number|null;previous:number|null}[];
 demography:{grupo_edad:number;recent:number|null;previous:number|null}[]};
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

/** Mercado hospitalario de la región (D1 + D2): volumen, capacidad, estacionalidad y diagnósticos que cambian. No compara IPRESS. */
@Component({selector:'app-hospital-evolution',standalone:true,imports:[NgTemplateOutlet,MatCardModule,MatProgressBarModule,NgxEchartsDirective,ErrorNotice],providers:[provideEchartsCore({echarts})],
 templateUrl:'./hospital-evolution.html',styles:[':host{display:block;min-width:0;max-width:100%}'],styleUrls:['./market.css','./production-analysis.css']})
export class HospitalEvolution implements OnChanges,OnDestroy{
 private http=inject(HttpClient);private seq=0;
 @Input() region='';@Input() regionName='';@Input() from='';@Input() to='';
 data:Market|null=null;busy=false;error='';month=monthLabel;
 tiles:Tile[]=[];findings:string[]=[];
 volumeChart:EChartsCoreOption={};occupancyChart:EChartsCoreOption={};heatChart:EChartsCoreOption={};changeChart:EChartsCoreOption={};ageChart:EChartsCoreOption={};
 heatHeight=320;changeHeight=420;
 tables:Record<'volume'|'occupancy'|'heat'|'change'|'age',Table>={volume:emptyTable(),occupancy:emptyTable(),heat:emptyTable(),change:emptyTable(),age:emptyTable()};
 get d1Months(){return this.data?.periods.D1??[];}
 get d2Months(){return this.data?.periods.D2??[];}
 get hasWindows(){return !!this.data?.windows.recent.length;}
 get windowText(){const w=this.data?.windows;if(!w?.recent.length)return '';const r=(a:string[])=>a.length>1?this.month(a[0])+' – '+this.month(a.at(-1)!):this.month(a[0]);return r(w.recent)+' frente a '+r(w.previous);}
 ngOnChanges(){if(this.region&&this.from&&this.to)void this.load();}
 ngOnDestroy(){this.seq++;}
 async load(){
  const seq=++this.seq;this.busy=true;this.error='';
  const p=new HttpParams().set('from',this.from).set('to',this.to).set('region',this.region);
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
    {name:'Ahora (sube)',type:'scatter',symbolSize:12,itemStyle:{color:ink.up},data:rows.map(r=>r.now>r.before?r.now:null),label:{show:true,position:'right',distance:8,color:ink.text,fontSize:12,formatter:(p:any)=>pctText(rows[p.dataIndex].change)}},
    {name:'Ahora (baja)',type:'scatter',symbolSize:12,itemStyle:{color:ink.down},data:rows.map(r=>r.now<r.before?r.now:null),label:{show:true,position:'left',distance:8,color:ink.text,fontSize:12,formatter:(p:any)=>pctText(rows[p.dataIndex].change)}}]}:{};
  this.tables.change={caption:'Diagnósticos que más cambian, egresos al mes ('+this.windowText+')',head:['Diagnóstico','Antes','Ahora','Variación'],rows:rows.map(r=>[r.label,nf(r.before),nf(r.now),pctText(r.change)])};
  // 5. Perfil por edad: % de egresos de cada tramo antes y ahora (dos tonos del mismo azul).
  const share=(key:'recent'|'previous',a:number,b:number)=>{const all=d.demography.reduce((s,r)=>s+(r[key]??0),0);return all?100*d.demography.filter(r=>r.grupo_edad>=a&&r.grupo_edad<=b).reduce((s,r)=>s+(r[key]??0),0)/all:null;};
  const age=bands.map(([b,lo,hi])=>({b,prev:share('previous',lo,hi),now:share('recent',lo,hi)}));
  this.ageChart=k?{animation:false,legend:this.legend(ink),grid:{left:8,right:56,top:40,bottom:36,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number|null)=>v==null?'—':nf(v,1)+' %'},
   xAxis:this.valueAxis('% de egresos',ink,v=>nf(v)+' %'),yAxis:{type:'category',inverse:true,data:age.map(a=>a.b),axisLabel:{color:ink.text,fontSize:12},axisTick:{show:false}},
   series:[{name:'Antes',type:'bar',barMaxWidth:14,barGap:'20%',itemStyle:{color:'#9dc8f7',borderRadius:[0,4,4,0]},data:age.map(a=>a.prev),label:{show:true,position:'right',color:ink.muted,fontSize:12,formatter:(p:any)=>nf(p.value,1)+' %'}},
    {name:'Ahora',type:'bar',barMaxWidth:14,itemStyle:{color:'#1757ac',borderRadius:[0,4,4,0]},data:age.map(a=>a.now),label:{show:true,position:'right',color:ink.text,fontSize:12,formatter:(p:any)=>nf(p.value,1)+' %'}}]}:{};
  this.tables.age={caption:'% de egresos por tramo de edad ('+this.windowText+')',head:['Edad','Antes','Ahora'],rows:age.map(a=>[a.b,a.prev===null?'—':nf(a.prev,1)+' %',a.now===null?'—':nf(a.now,1)+' %'])};
  this.findings=this.buildFindings(occ);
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
  tile('Participación privada',this.d1Months,this.d1Months.map((_,i)=>priv[i]===null||!egr[i]?null:100*priv[i]!/egr[i]!),'%',1,'pp','de los egresos');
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
}
