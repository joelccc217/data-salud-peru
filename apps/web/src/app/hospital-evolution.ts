import {Component,Input,OnChanges,OnDestroy,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {NgTemplateOutlet} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {firstValueFrom} from 'rxjs';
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
type Cap={egresos:number|null;camas:number|null;ocupacion:number|null;permanencia:number|null;libres:number|null;pacientes_dia:number|null;camas_con_dato:number|null};
type Filters={provincia:string;sector:string;categoria:string;servicio:string;capitulo:string};
type Market={periods:{D1:string[];D2:string[]};windows:{recent:string[];previous:string[]};chapterNames:Record<string,string>;
 d1:(Cap&{period:string;sector:Sector|null})[];coverage:{kind:'D1'|'D2';period:string;listed:number;reported:number}[];
 diagnoses:{code:string;name:string|null;total:number;recent:number|null;previous:number|null}[];
 services:(Cap&{period:string;code:string;name:string;sector:Sector})[];provinces:(Cap&{period:string;provincia:string;sector:Sector})[];
 packages:{code:string;period:string;sector:Sector;provincia:string;egresos:number}[];
 options:{provincias:string[];categorias:string[];servicios:{code:string;name:string}[]}};
type Package={id:string;name:string;codes:string[];price:number;share:number};
type PackRow=Package&{month:number|null;priv:number|null;change:number|null;patients:number|null;revMonth:number|null;revYear:number|null;marketValue:number|null};
type Assumptions={investment:number;margin:number;occupancy:number;dayRate:number};
type Tile={label:string;value:string;sub:string;key?:boolean};
type Table={caption:string;head:string[];rows:string[][]};
type Ink={text:string;muted:string;grid:string;surface:string;accent:string};

const sectors:{key:Sector;label:string}[]=[{key:'privado',label:'Privado'},{key:'minsa',label:'MINSA y gobierno regional'},{key:'essalud',label:'EsSalud'},{key:'otros',label:'FF. AA., policía y otros'}];
const publicSectors:Sector[]=['minsa','essalud','otros'];
const nf=(v:number,d=0)=>v.toLocaleString('es-PE',{minimumFractionDigits:d,maximumFractionDigits:d});
const money=(v:number)=>Math.abs(v)>=1e6?'S/ '+nf(v/1e6,1)+' M':Math.abs(v)>=1e4?'S/ '+nf(v/1e3,0)+' mil':'S/ '+nf(v,0);
const pct=(a:number|null,b:number|null)=>a===null||b===null||b<=0?null:100*(a-b)/b;
const days=(m:string)=>{const [y,n]=m.split('-').map(Number);return new Date(y,n,0).getDate();};
const PACK_KEY='dsp.mercado.paquetes',ASSUME_KEY='dsp.mercado.supuestos';
/** Paquetes de ejemplo: precio y cuota son supuestos del usuario (no vienen de SUSALUD). */
const defaultPackages:Package[]=[
 {id:'cesarea',name:'Parto por cesárea',codes:['O82'],price:4500,share:10},
 {id:'parto',name:'Parto vaginal',codes:['O80'],price:3000,share:10},
 {id:'apendice',name:'Apendicitis (cirugía de emergencia)',codes:['K35','K36','K37'],price:5000,share:10},
 {id:'vesicula',name:'Vesícula (colecistectomía)',codes:['K80','K81'],price:5000,share:10},
 {id:'hernia',name:'Hernia inguinal',codes:['K40'],price:4000,share:10},
 {id:'fractura',name:'Fractura de cadera o fémur',codes:['S72'],price:8000,share:10}];
const defaultAssumptions:Assumptions={investment:200000,margin:20,occupancy:85,dayRate:700};

/** Mercado hospitalario visto desde una clínica privada: cuánto se puede facturar, cuántas camas hacen falta,
 *  cuándo se recupera la inversión, qué demanda pública se puede captar y dónde. */
@Component({selector:'app-hospital-evolution',standalone:true,imports:[NgTemplateOutlet,FormsModule,MatButtonModule,MatCardModule,MatFormFieldModule,MatSelectModule,MatIconModule,MatProgressBarModule,NgxEchartsDirective,ErrorNotice],
 providers:[provideEchartsCore({echarts})],templateUrl:'./hospital-evolution.html',styles:[':host{display:block;min-width:0;max-width:100%}'],styleUrls:['./market.css','./production-analysis.css']})
export class HospitalEvolution implements OnChanges,OnDestroy{
 private http=inject(HttpClient);private url=inject(UrlState);private seq=0;
 @Input() region='';@Input() regionName='';@Input() from='';@Input() to='';
 data:Market|null=null;busy=false;error='';month=monthLabel;money=money;nf=nf;sectors=sectors;
 filters:Filters=this.readFilters();packages:Package[]=this.read(PACK_KEY,defaultPackages);assume:Assumptions=this.read(ASSUME_KEY,defaultAssumptions);
 packRows:PackRow[]=[];tiles:Tile[]=[];findings:string[]=[];addCode='';
 cashChart:EChartsCoreOption={};overflowChart:EChartsCoreOption={};placeChart:EChartsCoreOption={};overflowHeight=200;placeHeight=200;
 cashTable:Table={caption:'',head:[],rows:[]};overflowTable:Table={caption:'',head:[],rows:[]};placeTable:Table={caption:'',head:[],rows:[]};
 candidates:{code:string;name:string;month:number;change:number|null;value:number}[]=[];
 overflow={beds:0,patients:0,revenue:0,month:''};plan={patients:0,revYear:0,stay:null as number|null,beds:0,investment:0,profit:0,payback:null as number|null,privOcc:null as number|null};
 get d1Months(){return this.data?.periods.D1??[];}
 get d2Months(){return this.data?.periods.D2??[];}
 get activeFilters(){return Object.values(this.filters).filter(Boolean).length;}
 get chapterOptions(){return Object.entries(this.data?.chapterNames??{}).map(([code,name])=>({code,name}));}
 get windowText(){const w=this.data?.windows;if(!w?.recent.length)return '';const r=(a:string[])=>a.length>1?this.month(a[0])+' – '+this.month(a.at(-1)!):this.month(a[0]);return r(w.recent)+' frente a '+r(w.previous);}
 get totals(){const r=this.packRows.filter(x=>x.month!==null),sum=(k:'month'|'priv'|'patients'|'revMonth'|'revYear'|'marketValue')=>r.reduce((a,x)=>a+(x[k]??0),0);
  return {month:sum('month'),priv:sum('priv'),patients:sum('patients'),revMonth:sum('revMonth'),revYear:sum('revYear'),marketValue:sum('marketValue')};}
 private get narrow(){return typeof window!=='undefined'&&window.innerWidth<700;}
 private read<T>(key:string,fallback:T):T{try{const v=JSON.parse(localStorage.getItem(key)??'null');if(v&&typeof v==='object'&&Array.isArray(v)===Array.isArray(fallback))return v;}catch{}return structuredClone(fallback);}
 private save(){try{localStorage.setItem(PACK_KEY,JSON.stringify(this.packages));localStorage.setItem(ASSUME_KEY,JSON.stringify(this.assume));}catch{}}
 private readFilters():Filters{const q=this.url.params();return {provincia:q.get('hprov')??'',sector:q.get('hsec')??'',categoria:q.get('hcat')??'',servicio:q.get('hsvc')??'',capitulo:q.get('hcap')??''};}
 setFilter(){this.url.patch({hprov:this.filters.provincia,hsec:this.filters.sector,hcat:this.filters.categoria,hsvc:this.filters.servicio,hcap:this.filters.capitulo});void this.load();}
 clearFilters(){this.filters={provincia:'',sector:'',categoria:'',servicio:'',capitulo:''};this.setFilter();}
 /** Precio, cuota o supuesto editado: recalcula sin consultar de nuevo. */
 recalc(){for(const x of this.packages){x.price=Math.max(0,Number(x.price)||0);x.share=Math.min(100,Math.max(0,Number(x.share)||0));}
  const a=this.assume;a.investment=Math.max(0,Number(a.investment)||0);a.margin=Math.min(100,Math.max(0,Number(a.margin)||0));a.occupancy=Math.min(100,Math.max(1,Number(a.occupancy)||85));a.dayRate=Math.max(0,Number(a.dayRate)||0);
  this.save();if(this.data)this.build();}
 removePackage(id:string){this.packages=this.packages.filter(x=>x.id!==id);this.recalc();}
 addPackage(code=this.addCode){const d=this.data?.diagnoses.find(x=>x.code===code);if(!d)return;const c=d.code.replace('.','').toUpperCase();
  this.packages=[...this.packages,{id:c+'-'+Date.now(),name:(d.name??c).slice(0,60),codes:[c],price:Math.round(this.avgPrice()/100)*100,share:10}];this.addCode='';this.save();void this.load();}
 resetPackages(){this.packages=structuredClone(defaultPackages);this.assume=structuredClone(defaultAssumptions);this.save();void this.load();}
 avgPrice(){return this.packages.length?this.packages.reduce((a,x)=>a+x.price,0)/this.packages.length:4500;}
 ngOnChanges(){if(this.region&&this.from&&this.to)void this.load();}
 ngOnDestroy(){this.seq++;}
 async load(){
  const seq=++this.seq;this.busy=true;this.error='';
  let p=new HttpParams().set('from',this.from).set('to',this.to).set('region',this.region).set('codigos',[...new Set(this.packages.flatMap(x=>x.codes))].join(','));
  for(const [k,v] of Object.entries(this.filters))if(v)p=p.set(k,v);
  try{const d=await firstValueFrom(this.http.get<Market>('/api/produccion/mercado-hospitalario',{params:p}));if(seq!==this.seq)return;this.data=d;this.build();}
  catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo calcular el mercado hospitalario.';}
  finally{if(seq===this.seq)this.busy=false;}
 }
 private ink():Ink{return {text:token('--mat-sys-on-surface','#18221e'),muted:token('--mat-sys-on-surface-variant','#44474e'),grid:token('--mat-sys-outline-variant','#dfe3e6'),surface:token('--mat-sys-surface','#ffffff'),accent:token('--dsp-viz-1','#257de0')};}
 private monthAxis(months:string[],ink:Ink){return {type:'category',data:months.map((m,i)=>{const [y,n]=m.split('-'),l=this.month(m).split(' ')[0];return i===0||n==='01'?l+'\n'+y:l;}),axisLabel:{color:ink.muted,interval:0,fontSize:12,lineHeight:16},axisTick:{show:false},axisLine:{lineStyle:{color:ink.grid}}};}
 private valueAxis(name:string,ink:Ink,fmt:(v:number)=>string,extra:object={}){return {type:'value',name,nameLocation:'middle',nameGap:30,nameTextStyle:{color:ink.muted,fontSize:12},axisLabel:{color:ink.muted,formatter:fmt,fontSize:12},splitLine:{lineStyle:{color:ink.grid}},axisLine:{show:false},...extra};}
 private hbars(cats:string[],vals:number[],labels:string[],axis:string,ink:Ink):EChartsCoreOption{const n=this.narrow;
  return {animation:false,grid:{left:8,right:n?72:230,top:8,bottom:36,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(ps:any[])=>cats[ps[0].dataIndex]+'<br>'+labels[ps[0].dataIndex]},
   xAxis:this.valueAxis(axis,ink,v=>money(v),{splitNumber:2,axisLabel:{show:false},nameGap:12}),yAxis:{type:'category',inverse:true,data:cats,axisLabel:{color:ink.text,fontSize:12,width:n?96:200,overflow:'truncate'},axisTick:{show:false},axisLine:{show:false}},
   series:[{type:'bar',barMaxWidth:20,itemStyle:{color:ink.accent,borderRadius:[0,4,4,0]},data:vals,label:{show:true,position:'right',color:ink.text,fontSize:12,formatter:(p:any)=>n?money(vals[p.dataIndex]):labels[p.dataIndex]}}]};}
 private lastD1(){return this.d1Months.at(-1)??'';}
 /** Estancia media del grupo en el último mes de D1 que la informa. */
 private stay(sector:Sector|null){for(const m of [...this.d1Months].reverse()){const r=this.data!.d1.find(x=>x.period===m&&x.sector===sector);if(r?.permanencia!=null)return r.permanencia;}return null;}
 /** Desborde: pacientes-día por encima del 85 % de las camas, en camas al día y pacientes-día del mes (solo filas en déficit). */
 private deficit(rows:Cap[],m:string){let beds=0,pd=0;for(const r of rows){if(r.pacientes_dia===null||!r.camas_con_dato)continue;const cap=r.camas_con_dato*days(m)*.85;if(r.pacientes_dia>cap){beds+=(r.pacientes_dia-cap)/days(m);pd+=r.pacientes_dia-cap;}}return {beds,pd};}
 private packMonth(x:Package,m:string,pv?:string){return this.data!.packages.filter(z=>x.codes.includes(z.code)&&z.period===m&&(!pv||z.provincia===pv)).reduce((s,z)=>s+z.egresos,0);}

 private build(){
  const d=this.data!,ink=this.ink(),n=this.d2Months.length,w=d.windows,a=this.assume;
  // 1. Simulador: mercado al mes por paquete (todos los sectores, con filtros) × cuota × precio; tendencia por ventanas.
  this.packRows=this.packages.map(x=>{
   const rows=d.packages.filter(r=>x.codes.includes(r.code));
   if(!n)return {...x,month:null,priv:null,change:null,patients:null,revMonth:null,revYear:null,marketValue:null};
   const month=rows.reduce((s,r)=>s+r.egresos,0)/n,priv=rows.filter(r=>r.sector==='privado').reduce((s,r)=>s+r.egresos,0)/n,patients=month*x.share/100;
   const win=(ms:string[])=>rows.filter(r=>ms.includes(r.period)).reduce((s,r)=>s+r.egresos,0);
   return {...x,month,priv,change:w.recent.length?pct(win(w.recent),win(w.previous)):null,patients,revMonth:patients*x.price,revYear:patients*x.price*12,marketValue:month*12*x.price};});
  const t=this.totals;
  // 2. Plan: camas necesarias con la estancia media privada y la ocupación objetivo; inversión y años para recuperarla.
  const stay=this.stay('privado')??this.stay(null);
  const beds=stay===null?0:Math.ceil(t.patients*stay/(30.4*a.occupancy/100));
  const investment=beds*a.investment,profit=t.revYear*a.margin/100;
  const lastPriv=d.d1.find(r=>r.period===this.lastD1()&&r.sector==='privado');
  this.plan={patients:t.patients,revYear:t.revYear,stay,beds,investment,profit,payback:profit>0&&investment>0?investment/profit:null,privOcc:lastPriv?.ocupacion??null};
  // 3. Desborde público del último mes: pacientes-día que no caben al 85 % → ingreso a la tarifa por día de convenio.
  const m=this.lastD1(),pubStay=this.stay('minsa')??this.stay(null)??5;
  const def=m?this.deficit(d.d1.filter(r=>r.period===m&&r.sector!==null&&publicSectors.includes(r.sector)),m):{beds:0,pd:0};
  this.overflow={beds:def.beds,patients:def.pd/pubStay,revenue:def.pd*a.dayRate,month:m};
  const svc=new Map<string,{name:string;beds:number;pd:number;privOcc:number|null}>();
  for(const r of d.services.filter(x=>x.period===m)){const s=svc.get(r.code)??{name:r.name,beds:0,pd:0,privOcc:null};
   if(publicSectors.includes(r.sector)){const x=this.deficit([r],m);s.beds+=x.beds;s.pd+=x.pd;}else s.privOcc=r.ocupacion;svc.set(r.code,s);}
  const svcRows=[...svc.values()].filter(x=>x.beds>=.5).sort((x,y)=>y.pd-x.pd);
  this.overflowHeight=Math.max(1,svcRows.length)*40+60;
  this.overflowChart=this.hbars(svcRows.map(x=>this.title(x.name)),svcRows.map(x=>Math.round(x.pd*a.dayRate)),svcRows.map(x=>`${money(x.pd*a.dayRate)} al mes · ${nf(x.beds)} camas al día`),'Ingreso al mes si atiendes el desborde',ink);
  this.overflowTable={caption:'Desborde del sector público por servicio ('+(m?this.month(m):'')+')',head:['Servicio','Camas que faltan al día','Pacientes-día al mes','Ingreso al mes','Ocupación privada'],
   rows:svcRows.map(x=>[this.title(x.name),nf(x.beds,1),nf(x.pd),money(x.pd*a.dayRate),x.privOcc===null?'—':nf(x.privOcc,0)+' %'])};
  // 4. Ingreso mensual de tu escenario por paquete (flujo de caja y estacionalidad): 3 paquetes principales + otros.
  const palette=['--dsp-viz-1','--dsp-viz-2','--dsp-viz-3','--dsp-viz-4'].map(c=>token(c,'#257de0'));
  const top=this.packRows.filter(r=>r.month!==null&&r.revYear!>0).sort((x,y)=>y.revYear!-x.revYear!),main=top.slice(0,3),rest=top.slice(3);
  const rev=(r:Package,mm:string)=>this.packMonth(r,mm)*r.share/100*r.price;
  const series=[...main.map(r=>({name:r.name,vals:this.d2Months.map(mm=>rev(r,mm))})),...(rest.length?[{name:'Otros '+rest.length+' paquetes',vals:this.d2Months.map(mm=>rest.reduce((s,r)=>s+rev(r,mm),0))}]:[])];
  const monthTotal=this.d2Months.map((_,i)=>series.reduce((s,x)=>s+x.vals[i],0));
  this.cashChart={animation:false,legend:{top:0,left:0,itemWidth:12,itemHeight:12,textStyle:{color:ink.text,fontSize:13},data:series.map(x=>x.name)},grid:{left:8,right:12,top:this.narrow?96:56,bottom:8,containLabel:true},
   tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number)=>money(v)},xAxis:this.monthAxis(this.d2Months,ink),yAxis:this.valueAxis('',ink,v=>money(v)),
   series:[...series.map((x,i)=>({name:x.name,type:'bar',stack:'r',barMaxWidth:44,data:x.vals.map(v=>Math.round(v)),itemStyle:{color:palette[i],borderColor:ink.surface,borderWidth:1,borderRadius:i===series.length-1?[4,4,0,0]:0}})),
    {name:'Total',type:'line',data:monthTotal,symbol:'none',lineStyle:{opacity:0},tooltip:{show:false},label:{show:!this.narrow,position:'top',color:ink.text,fontSize:12,fontWeight:500,formatter:(p:any)=>money(p.value)}}]};
  this.cashTable={caption:'Ingreso de tu escenario por mes',head:['Mes',...series.map(x=>x.name),'Total'],rows:this.d2Months.map((mm,i)=>[this.month(mm),...series.map(x=>money(x.vals[i])),money(monthTotal[i])])};
  // 5. Dónde ubicarse: tu ingreso posible por provincia + desborde público de esa provincia.
  const provs=[...new Set([...d.packages.map(r=>r.provincia),...d.provinces.map(r=>r.provincia)])];
  const place=provs.map(pv=>{const r=n?this.packages.reduce((s,x)=>s+this.d2Months.reduce((q,mm)=>q+this.packMonth(x,mm,pv),0)/n*x.share/100*x.price*12,0):0;
   const dd=m?this.deficit(d.provinces.filter(z=>z.period===m&&z.provincia===pv&&publicSectors.includes(z.sector)),m):{beds:0,pd:0};
   const priv=d.provinces.find(z=>z.period===m&&z.provincia===pv&&z.sector==='privado');
   return {pv,rev:r,over:dd.pd*a.dayRate*12,beds:dd.beds,privOcc:priv?.ocupacion??null,privBeds:priv?.camas??null};}).filter(x=>x.rev>0||x.over>0).sort((x,y)=>(y.rev+y.over)-(x.rev+x.over));
  this.placeHeight=Math.max(1,place.length)*40+60;
  this.placeChart=this.hbars(place.map(x=>this.title(x.pv)),place.map(x=>Math.round(x.rev+x.over)),place.map(x=>`${money(x.rev+x.over)} al año`+(x.over?` (${money(x.over)} de desborde)`:'')),'Ingreso posible al año',ink);
  this.placeTable={caption:'Ingreso posible por provincia',head:['Provincia','Tus paquetes al año','Desborde público al año','Camas públicas que faltan','Camas privadas hoy','Ocupación privada'],
   rows:place.map(x=>[this.title(x.pv),money(x.rev),money(x.over),nf(x.beds,1),x.privBeds===null?'—':nf(x.privBeds),x.privOcc===null?'—':nf(x.privOcc,0)+' %'])};
  // 6. Diagnósticos candidatos a paquete (no incluidos), valorados al precio promedio de tus paquetes.
  const used=[...new Set(this.packages.flatMap(x=>x.codes))],k=w.recent.length,price=this.avgPrice();
  this.candidates=n?d.diagnoses.filter(x=>!used.some(c=>x.code.replace('.','').toUpperCase().startsWith(c))).map(x=>({code:x.code,name:x.name??'Sin descripción en el catálogo',month:x.total/n,
   change:k?pct(x.recent,x.previous):null,value:x.total/n*12*price})).sort((x,y)=>y.value-x.value).slice(0,12):[];
  // 7. Indicadores financieros y conclusiones.
  this.tiles=[
   {label:'Mercado de tus paquetes',value:money(t.marketValue)+' al año',sub:nf(t.month)+' pacientes al mes, valorados a tus precios'},
   {label:'Tu ingreso estimado',value:money(t.revYear)+' al año',sub:nf(t.patients)+' pacientes al mes · '+money(t.revMonth)+' al mes',key:true},
   {label:'Camas que necesitas',value:stay===null?'—':nf(beds)+' camas',sub:stay===null?'Sin estancia media (D1) en el rango':`estancia privada ${nf(stay,1)} días · ocupación ${nf(a.occupancy)} %`},
   {label:'Inversión estimada',value:money(investment),sub:`${nf(beds)} camas × ${money(a.investment)} por cama`},
   {label:'Recuperas la inversión en',value:this.plan.payback===null?'—':nf(this.plan.payback,1)+' años',sub:`utilidad ${money(profit)} al año (margen ${nf(a.margin)} %)`,key:true},
   {label:'Desborde público captable',value:money(this.overflow.revenue*12)+' al año',sub:m?`${nf(this.overflow.beds)} camas al día (${this.month(m)}) · ${money(a.dayRate)} por día`:'Sin datos de camas (D1)'}];
  this.findings=this.buildFindings(svcRows,place);
 }

 private buildFindings(svc:{name:string;beds:number;pd:number}[],place:{pv:string;rev:number;over:number}[]){
  const out:string[]=[],p=this.plan,t=this.totals,a=this.assume;
  if(t.revYear>0)out.push(`Con tus precios y cuotas, la clínica atendería ${nf(t.patients)} pacientes al mes y facturaría ${money(t.revYear)} al año; necesita ${nf(p.beds)} camas`+(p.payback!==null?` y recupera ${money(p.investment)} en ${nf(p.payback,1)} años con un margen de ${nf(a.margin)} %.`:'.'));
  if(this.overflow.beds>=1)out.push(`El sector público no cubre ${nf(this.overflow.beds)} camas al día (${this.month(this.overflow.month)}). Con un convenio a ${money(a.dayRate)} por día, esa demanda vale ${money(this.overflow.revenue)} al mes`+(svc[0]?`, sobre todo en ${this.title(svc[0].name).toLowerCase()}.`:'.'));
  else if(this.overflow.month)out.push('El sector público no está saturado: no hay desborde de pacientes que captar con convenios.');
  if(p.privOcc!==null)out.push(`Las clínicas privadas ocupan hoy el ${nf(p.privOcc,0)} % de sus camas: `+(p.privOcc<70?'tienen camas libres, así que tus pacientes tendrán que salir de otras clínicas o del desborde público.':'están cerca de su límite, hay espacio para más camas privadas.'));
  const grow=this.packRows.filter(r=>r.change!==null&&r.month!>0).sort((x,y)=>y.change!-x.change!);
  if(grow[0]&&grow[0].change!>0)out.push(`El paquete que más crece es ${grow[0].name.toLowerCase()}: +${nf(grow[0].change!,0)} % (${this.windowText}).`);
  if(place[0]&&!this.filters.provincia)out.push(`${this.title(place[0].pv)} es la provincia con más ingreso posible: ${money(place[0].rev+place[0].over)} al año.`);
  return out;
 }
 title(s:string){return s.toLowerCase().replace(/(^|[\s\-(])\S/g,c=>c.toUpperCase());}
}
