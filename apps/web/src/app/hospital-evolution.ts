import {Component,Input,OnChanges,OnDestroy,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {firstValueFrom} from 'rxjs';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatCardModule} from '@angular/material/card';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatTableModule} from '@angular/material/table';
import {NgxEchartsDirective,provideEchartsCore} from 'ngx-echarts';
import type {EChartsCoreOption} from 'echarts/core';
import {echarts,token} from './charts';
import {monthLabel} from './date-format';
import {ErrorNotice} from './error-notice';

type Grp='mine'|'privado'|'publico'|null;
type D1={period:string;grp:Grp;ingresos:number|null;egresos:number|null;camas:number|null;fallecidos:number|null;ocupacion:number|null;permanencia:number|null;mortalidad:number|null;rotacion:number|null;intervalo:number|null;libres:number|null};
type D1Ipress=Omit<D1,'period'|'grp'>&{code:string;name:string;sector:string;months:number;camas_prom:number|null};
type Dx={code:string;name:string|null;chapter:string;total:number;recent:number|null;previous:number|null;privado:number|null;privado_recent:number|null;privado_previous:number|null;mine:number|null;mine_recent:number|null;mine_previous:number|null};
type Evolution={from:string;to:string;mine:{code:string;name:string|null}|null;periods:{D1:string[];D2:string[]};mineStatus:{D1:Record<string,string>;D2:Record<string,string>};windows:{recent:string[];previous:string[]};chapterNames:Record<string,string>;
 d1:{monthly:D1[];ipress:D1Ipress[];privateMonthly:{period:string;code:string;egresos:number|null;camas:number|null}[]};
 d2:{chapters:{period:string;code:string;region:number;privado:number|null;mine:number|null}[];diagnoses:Dx[];demography:{sexo:number;grupo_edad:number;recent:number|null;previous:number|null;mine_recent:number|null;mine_previous:number|null}[]}};
type Metric='ocupacion'|'permanencia'|'rotacion'|'intervalo';
type Tile={key:string;label:string;unit:string;digits:number;last:number|null;delta:number|null;deltaUnit:string;note:string;chart:EChartsCoreOption};
type DxRow={code:string;name:string;chapter:string;total:number;change:number|null;share:number|null;shareDelta:number|null;gap:number};

const metrics:{key:Metric;label:string;unit:string;digits:number;deltaUnit:string;note:string}[]=[
 {key:'ocupacion',label:'Ocupación de camas',unit:'%',digits:1,deltaUnit:'pp',note:'Pacientes-día ÷ días-cama disponibles'},
 {key:'permanencia',label:'Estancia media',unit:'días',digits:1,deltaUnit:'días',note:'Días de estancia ÷ egresos'},
 {key:'rotacion',label:'Rotación de camas',unit:'egresos por cama',digits:2,deltaUnit:'',note:'Egresos del mes ÷ camas'},
 {key:'intervalo',label:'Intervalo de sustitución',unit:'días',digits:1,deltaUnit:'días',note:'Días que una cama queda libre entre un paciente y otro'}];
// Grupos de edad de SUSALUD (1–15) en cuatro tramos legibles.
const bands:[string,number,number][]=[['0–14 años',1,4],['15–29 años',5,7],['30–59 años',8,13],['60 y más',14,15]];
const pctChange=(now:number|null,before:number|null)=>now===null||before===null||before<=0?null:100*(now-before)/before;
const share=(a:number|null,b:number|null)=>a===null||b===null||b<=0?null:100*a/b;
const nf=(v:number,d=0)=>v.toLocaleString('es-PE',{minimumFractionDigits:d,maximumFractionDigits:d});
const signed=(v:number,d=1)=>(v>0?'+':v<0?'−':'')+nf(Math.abs(v),d);

/** Evolución hospitalaria (D1 + D2) de la vista estratégica: mi IPRESS frente a otros privados y al sector público. */
@Component({selector:'app-hospital-evolution',standalone:true,imports:[MatButtonToggleModule,MatCardModule,MatProgressBarModule,MatTableModule,NgxEchartsDirective,ErrorNotice],providers:[provideEchartsCore({echarts})],templateUrl:'./hospital-evolution.html',styles:[':host{display:block;min-width:0;max-width:100%}'],styleUrls:['./market.css','./production-analysis.css']})
export class HospitalEvolution implements OnChanges,OnDestroy{
 private http=inject(HttpClient);private seq=0;
 @Input() region='';@Input() from='';@Input() to='';@Input() mineCode='';@Input() mineName='';
 data:Evolution|null=null;busy=false;error='';month=monthLabel;
 insights:string[]=[];tiles:Tile[]=[];monthRows:{label:string;unit:string;values:(number|null)[];digits:number}[]=[];
 scatter:EChartsCoreOption={};ipressRows:(D1Ipress&{group:string})[]=[];
 chapterChart:EChartsCoreOption={};chapterRows:{code:string;name:string;total:number;change:number|null;share:number|null;shareDelta:number|null}[]=[];
 dxRows:DxRow[]=[];dxMode:'oportunidad'|'crecen'|'caen'='oportunidad';ageRows:{band:string;prev:number|null;recent:number|null;minePrev:number|null;mineRecent:number|null}[]=[];
 ipressCols=['name','sector','camas','ocupacion','permanencia','rotacion','egresos'];chapterCols=['name','total','change','share','shareDelta'];
 dxCols=['code','name','total','change','share','shareDelta'];ageCols=['band','prev','recent','minePrev','mineRecent'];
 get d1Months(){return this.data?.periods.D1??[];}
 get d2Months(){return this.data?.periods.D2??[];}
 get hasMine(){return !!this.data?.mine;}
 get mineLabel(){return this.mineName||this.data?.mine?.name||'Mi IPRESS';}
 get windowText(){const w=this.data?.windows;if(!w?.recent.length)return '';const r=(a:string[])=>a.length>1?this.month(a[0])+' – '+this.month(a.at(-1)!):this.month(a[0]);return r(w.recent)+' frente a '+r(w.previous);}
 get mineMissing(){const d=this.data;if(!d?.mine)return {D1:[] as string[],D2:[] as string[]};return {D1:d.periods.D1.filter(p=>d.mineStatus.D1[p]!=='reporto'),D2:d.periods.D2.filter(p=>d.mineStatus.D2[p]!=='reporto')};}
 get dxShown(){
  const r=this.dxRows.filter(d=>d.total>0);
  if(this.dxMode==='oportunidad')return r.filter(d=>d.gap>0).sort((a,b)=>b.gap-a.gap).slice(0,15);
  const c=r.filter(d=>d.change!==null);return (this.dxMode==='crecen'?c.filter(d=>d.change!>0).sort((a,b)=>b.change!-a.change!):c.filter(d=>d.change!<0).sort((a,b)=>a.change!-b.change!)).slice(0,15);
 }
 ngOnChanges(){if(this.region&&this.from&&this.to)void this.load();}
 ngOnDestroy(){this.seq++;}
 async load(){
  const seq=++this.seq;this.busy=true;this.error='';
  const p=new HttpParams().set('from',this.from).set('to',this.to).set('region',this.region).set('ipress',this.mineCode);
  try{const d=await firstValueFrom(this.http.get<Evolution>('/api/produccion/evolucion-hospitalaria',{params:p}));if(seq!==this.seq)return;this.data=d;this.build();}
  catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo calcular la evolución hospitalaria.';}
  finally{if(seq===this.seq)this.busy=false;}
 }

 private colors(){return {mine:token('--mat-sys-primary','#006c4c'),privado:token('--mat-sys-tertiary','#3d6373'),publico:token('--mat-sys-outline','#74777f'),text:token('--mat-sys-on-surface-variant','#44474e'),grid:token('--mat-sys-outline-variant','#c4c6d0'),error:token('--mat-sys-error','#ba1a1a')};}
 private series(grp:Grp,key:keyof D1){const by=new Map(this.data!.d1.monthly.filter(r=>r.grp===grp).map(r=>[r.period,r[key] as number|null]));return this.d1Months.map(m=>by.get(m)??null);}
 /** Cuota de mi IPRESS en egresos o camas de todos los privados, mes a mes (hueco si mi IPRESS no reportó). */
 private privShare(key:'egresos'|'camas'){
  const d=this.data!;return this.d1Months.map(m=>{if(d.mineStatus.D1[m]!=='reporto')return null;const rows=d.d1.privateMonthly.filter(r=>r.period===m);
   const mine=rows.find(r=>r.code===d.mine!.code)?.[key]??null,all=rows.reduce((a,r)=>a+(r[key]??0),0);return share(mine,all);});
 }
 private rank(m:string){const d=this.data!,rows=d.d1.privateMonthly.filter(r=>r.period===m&&r.egresos!==null).sort((a,b)=>b.egresos!-a.egresos!);const i=rows.findIndex(r=>r.code===d.mine?.code);return i<0?null:{pos:i+1,of:rows.length};}
 private line(name:string,data:(number|null)[],color:string,style:'solid'|'dashed'|'dotted'='solid'){return {name,type:'line',data,connectNulls:false,symbolSize:6,itemStyle:{color},lineStyle:{color,width:style==='solid'?2.5:1.5,type:style}};}
 private mini(series:object[],unit:string,digits:number):EChartsCoreOption{
  const c=this.colors();
  return {animation:false,grid:{left:4,right:8,top:8,bottom:4,containLabel:true},tooltip:{trigger:'axis',valueFormatter:(v:number|null)=>v==null?'sin dato':nf(v,digits)+' '+unit},
   xAxis:{type:'category',data:this.d1Months.map(m=>this.month(m).slice(0,3)),axisLabel:{color:c.text},axisTick:{show:false}},
   yAxis:{type:'value',scale:true,splitNumber:3,axisLabel:{color:c.text,formatter:(v:number)=>nf(v,digits>1?1:0)},splitLine:{lineStyle:{color:c.grid}}},series};
 }
 private first(a:(number|null)[]){const i=a.findIndex(v=>v!==null);return i<0?null:{i,v:a[i]!};}
 private last(a:(number|null)[]){for(let i=a.length-1;i>=0;i--)if(a[i]!==null)return {i,v:a[i]!};return null;}

 private build(){
  const d=this.data!,c=this.colors(),mine=this.hasMine;
  // Minigráficos D1: mi IPRESS, otros privados y sector público con la misma escala de meses.
  this.tiles=[];this.monthRows=[];
  if(this.d1Months.length){
   for(const m of metrics){
    const s={mine:this.series('mine',m.key),privado:this.series('privado',m.key),publico:this.series('publico',m.key)};
    const main=mine?s.mine:s.privado,f=this.first(main),l=this.last(main);
    const series=[...(mine?[this.line(this.mineLabel,s.mine,c.mine)]:[]),this.line(mine?'Otros privados':'Privados',s.privado,c.privado,mine?'dashed':'solid'),this.line('Sector público',s.publico,c.publico,'dotted')];
    this.tiles.push({key:m.key,label:m.label,unit:m.unit,digits:m.digits,last:l?.v??null,delta:f&&l&&l.i>f.i?l.v-f.v:null,deltaUnit:m.deltaUnit,note:m.note,chart:this.mini(series,m.unit,m.digits)});
    if(mine)this.monthRows.push({label:m.label+' · '+this.mineLabel,unit:m.unit,values:s.mine,digits:m.digits});
    this.monthRows.push({label:m.label+' · '+(mine?'otros privados':'privados'),unit:m.unit,values:s.privado,digits:m.digits},{label:m.label+' · sector público',unit:m.unit,values:s.publico,digits:m.digits});
   }
   if(mine){
    const eg=this.privShare('egresos'),ca=this.privShare('camas'),f=this.first(eg),l=this.last(eg);
    this.tiles.push({key:'cuota',label:'Cuota en privados',unit:'% de egresos',digits:1,last:l?.v??null,delta:f&&l&&l.i>f.i?l.v-f.v:null,deltaUnit:'pp',note:'Egresos y camas de '+this.mineLabel+' ÷ total privado',
     chart:this.mini([this.line('% de egresos',eg,c.mine),this.line('% de camas',ca,c.privado,'dashed')],'%',1)});
    const free=this.series('mine','libres'),fl=this.last(free),ff=this.first(free);
    this.tiles.push({key:'libres',label:'Días-cama libres',unit:'días-cama',digits:0,last:fl?.v??null,delta:ff&&fl&&fl.i>ff.i?fl.v-ff.v:null,deltaUnit:'',note:'Capacidad ociosa de '+this.mineLabel+' (días-cama disponibles − pacientes-día)',
     chart:{...this.mini([],'días-cama',0),series:[{name:'Días-cama libres',type:'bar',barMaxWidth:18,itemStyle:{color:c.mine},data:free}]}});
    this.monthRows.push({label:'Cuota de egresos privados · '+this.mineLabel,unit:'%',values:eg,digits:1},{label:'Cuota de camas privadas · '+this.mineLabel,unit:'%',values:ca,digits:1},{label:'Días-cama libres · '+this.mineLabel,unit:'días-cama',values:free,digits:0});
   }
   this.monthRows.push({label:'Días-cama libres · sector público',unit:'días-cama',values:this.series('publico','libres'),digits:0});
  }
  // Mapa de eficiencia: ocupación frente a estancia media de cada IPRESS en el rango (tamaño = camas promedio).
  const group=(r:D1Ipress)=>r.code===d.mine?.code?'mine':r.sector==='PRIVADO'?'privado':'publico';
  const names={mine:this.mineLabel,privado:mine?'Otros privados':'Privados',publico:'Sector público'};
  this.ipressRows=d.d1.ipress.map(r=>({...r,group:group(r)})).sort((a,b)=>(a.group==='mine'?-1:b.group==='mine'?1:0)||(b.camas_prom??0)-(a.camas_prom??0));
  const pts=(g:string)=>this.ipressRows.filter(r=>r.group===g&&r.ocupacion!==null&&r.permanencia!==null).map(r=>({value:[r.ocupacion,r.permanencia,r.camas_prom??0],name:r.name}));
  const maxBeds=Math.max(1,...this.ipressRows.map(r=>r.camas_prom??0));
  const privStay=d.d1.ipress.filter(r=>r.sector==='PRIVADO'&&r.permanencia!==null).map(r=>r.permanencia!).sort((a,b)=>a-b),medStay=privStay.length?privStay[Math.floor(privStay.length/2)]:null;
  this.scatter={animation:false,legend:{top:0,textStyle:{color:c.text}},grid:{left:8,right:24,top:36,bottom:8,containLabel:true},
   tooltip:{trigger:'item',formatter:(p:any)=>`${p.name}<br>Ocupación ${nf(p.value[0],1)} %<br>Estancia ${nf(p.value[1],1)} días<br>${nf(p.value[2],1)} camas`},
   xAxis:{type:'value',name:'Ocupación %',nameLocation:'middle',nameGap:26,scale:true,axisLabel:{color:c.text},splitLine:{lineStyle:{color:c.grid}}},
   yAxis:{type:'value',name:'Estancia media (días)',nameLocation:'middle',nameGap:34,scale:true,axisLabel:{color:c.text},splitLine:{lineStyle:{color:c.grid}}},
   series:(['publico','privado','mine'] as const).map((g,i)=>({name:names[g],type:'scatter',data:pts(g),symbolSize:(v:number[])=>8+22*Math.sqrt((v[2]||0)/maxBeds),
    itemStyle:g==='publico'?{color:'transparent',borderColor:c.publico,borderWidth:2}:{color:c[g],opacity:g==='mine'?1:.8,borderColor:g==='mine'?c.text:undefined},
    ...(i===0?{markLine:{silent:true,symbol:'none',label:{color:c.text,formatter:'{b}',position:'insideEndTop'},lineStyle:{color:c.error,type:'dashed'},
     data:[{name:'85 %',xAxis:85},...(medStay!==null?[{name:'Mediana privada',yAxis:medStay}]:[])]}}:{})}))};
  // D2: capítulos (región) mes a mes y cuota de mi IPRESS en egresos privados por ventana.
  const w=d.windows,inW=(p:string,a:string[])=>a.includes(p);
  const byChap=new Map<string,{total:number;rec:number;prev:number;pRec:number;pPrev:number;mRec:number;mPrev:number}>();
  for(const r of d.d2.chapters){const x=byChap.get(r.code)??{total:0,rec:0,prev:0,pRec:0,pPrev:0,mRec:0,mPrev:0};x.total+=r.region;
   if(inW(r.period,w.recent)){x.rec+=r.region;x.pRec+=r.privado??0;x.mRec+=r.mine??0;}if(inW(r.period,w.previous)){x.prev+=r.region;x.pPrev+=r.privado??0;x.mPrev+=r.mine??0;}byChap.set(r.code,x);}
  const hasW=w.recent.length>0;
  this.chapterRows=[...byChap.entries()].map(([code,x])=>{const sR=mine?share(x.mRec,x.pRec):null,sP=mine?share(x.mPrev,x.pPrev):null;
   return {code,name:d.chapterNames[code]??'Código fuera de CIE-10',total:x.total,change:hasW?pctChange(x.rec,x.prev):null,share:sR,shareDelta:sR!==null&&sP!==null?sR-sP:null};}).sort((a,b)=>b.total-a.total);
  const top=this.chapterRows.slice(0,6),palette=[c.mine,c.privado,c.publico,token('--mat-sys-secondary','#4c6358'),token('--mat-sys-error','#ba1a1a'),token('--mat-sys-inverse-primary','#68dbad')];
  this.chapterChart={animation:false,legend:{top:0,type:'scroll',textStyle:{color:c.text}},grid:{left:8,right:16,top:36,bottom:4,containLabel:true},tooltip:{trigger:'axis',valueFormatter:(v:number|null)=>v==null?'sin archivo':nf(v)+' egresos'},
   xAxis:{type:'category',data:this.d2Months.map(m=>this.month(m)),axisLabel:{color:c.text}},yAxis:{type:'value',axisLabel:{color:c.text,formatter:(v:number)=>nf(v)},splitLine:{lineStyle:{color:c.grid}}},
   series:top.map((t,i)=>{const by=new Map(d.d2.chapters.filter(r=>r.code===t.code).map(r=>[r.period,r.region]));return this.line(t.name,this.d2Months.map(m=>by.get(m)??null),palette[i%palette.length]);})};
  // Diagnósticos: brecha = egresos privados recientes que mi IPRESS no capta, ponderada por la tendencia regional.
  this.dxRows=d.d2.diagnoses.map(x=>{const change=hasW?pctChange(x.recent,x.previous):null,sR=mine?share(x.mine_recent??0,x.privado_recent):null,sP=mine?share(x.mine_previous??0,x.privado_previous):null;
   const missed=Math.max(0,(x.privado_recent??0)-(mine?x.mine_recent??0:0));
   return {code:x.code,name:x.name??'Sin descripción en el catálogo',chapter:x.chapter,total:x.total,change,share:sR,shareDelta:sR!==null&&sP!==null?sR-sP:null,gap:missed*Math.max(.5,Math.min(2,1+(change??0)/100))};});
  // Perfil por edad: % de egresos de cada tramo en cada ventana (región y mi IPRESS).
  const sum=(k:'recent'|'previous'|'mine_recent'|'mine_previous',a:number,b:number)=>d.d2.demography.filter(r=>r.grupo_edad>=a&&r.grupo_edad<=b).reduce((s,r)=>s+(r[k]??0),0);
  const tot=(k:'recent'|'previous'|'mine_recent'|'mine_previous')=>sum(k,1,15);
  this.ageRows=hasW?bands.map(([band,a,b])=>({band,prev:share(sum('previous',a,b),tot('previous')),recent:share(sum('recent',a,b),tot('recent')),
   minePrev:mine?share(sum('mine_previous',a,b),tot('mine_previous')):null,mineRecent:mine?share(sum('mine_recent',a,b),tot('mine_recent')):null})):[];
  this.insights=this.buildInsights();
 }

 /** Frases automáticas: solo con cifras presentes; un mes sin dato no entra en ninguna comparación. */
 private buildInsights(){
  const d=this.data!,out:string[]=[],mine=this.hasMine,name=this.mineLabel;
  if(this.d1Months.length){
   const occ=this.series(mine?'mine':'privado','ocupacion'),pub=this.series('publico','ocupacion'),oth=this.series('privado','ocupacion'),f=this.first(occ),l=this.last(occ);
   if(l){const m=this.month(this.d1Months[l.i]),o=oth[l.i];
    out.push(`Ocupación de ${mine?name:'los privados'} en ${m}: ${nf(l.v,1)} %`+(f&&l.i>f.i?` (${signed(l.v-f.v)} pp desde ${this.month(this.d1Months[f.i])})`:'')+(mine&&o!==null?`; otros privados ${nf(o,1)} %.`:'.'));}
   const pl=this.last(pub);
   if(pl){const m=this.d1Months[pl.i],free=mine?this.series('mine','libres')[pl.i]:null;
    out.push(pl.v>=85?`Sector público al ${nf(pl.v,1)} % de ocupación en ${this.month(m)}: hay demanda que se desborda`+(free!==null&&free>0?`, y ${name} tuvo ${nf(free)} días-cama libres ese mes (convenios SIS, EsSalud o aseguradoras).`:'.')
     :`Sector público al ${nf(pl.v,1)} % de ocupación en ${this.month(m)}: todavía bajo el umbral de saturación del 85 %.`);}
   if(mine){const eg=this.privShare('egresos'),f2=this.first(eg),l2=this.last(eg);
    if(l2){const r=this.rank(this.d1Months[l2.i]);out.push(`${name} tiene el ${nf(l2.v,1)} % de los egresos privados en ${this.month(this.d1Months[l2.i])}`+(f2&&l2.i>f2.i?` (${signed(l2.v-f2.v)} pp desde ${this.month(this.d1Months[f2.i])})`:'')+(r?`, puesto ${r.pos} de ${r.of}.`:'.'));}
    const st=this.series('mine','permanencia'),so=this.series('privado','permanencia'),ls=this.last(st);
    if(ls&&so[ls.i]!==null){const diff=ls.v-so[ls.i]!;if(Math.abs(diff)>=.3)out.push(`Estancia media de ${name}: ${nf(ls.v,1)} días, ${signed(diff)} frente a otros privados en ${this.month(this.d1Months[ls.i])}.`);}}
  }
  if(d.windows.recent.length){
   const grow=this.chapterRows.filter(r=>r.change!==null&&r.total>=30).sort((a,b)=>b.change!-a.change!);
   if(grow[0]&&grow[0].change!>0)out.push(`En la región crece más ${grow[0].name.toLowerCase()}: ${signed(grow[0].change!,0)} % de egresos (${this.windowText}).`);
   const fall=grow.at(-1);if(fall&&fall!==grow[0]&&fall.change!<0)out.push(`Cae ${fall.name.toLowerCase()}: ${signed(fall.change!,0)} %.`);
   if(mine){const o=[...this.dxRows].filter(x=>x.gap>0).sort((a,b)=>b.gap-a.gap)[0];
    if(o)out.push(`Mayor oportunidad: ${o.code} ${o.name.toLowerCase()}, `+(o.share!==null?`${name} capta el ${nf(o.share,1)} % de los egresos privados`:'sin egresos de '+name)+(o.change!==null?` y la región varía ${signed(o.change,0)} %.`:'.'));}
  }
  return out.slice(0,6);
 }
 fmt(v:number|null,d=1){return v===null?'—':nf(v,d);}
 pct(v:number|null,d=1){return v===null?'—':nf(v,d)+' %';}
 delta(v:number|null,unit:string,d=1){return v===null?'':signed(v,d)+(unit?' '+unit:'');}
}
