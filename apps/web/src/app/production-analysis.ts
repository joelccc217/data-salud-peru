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
import {NgxEchartsDirective,provideEchartsCore} from 'ngx-echarts';
import type {EChartsCoreOption} from 'echarts/core';
import {monthLabel} from './date-format';
import {echarts,token} from './charts';
import {UrlState} from './url-state';
import {ErrorNotice} from './error-notice';
import {LoadingSkeleton} from './loading-skeleton';

type Kind='B2'|'C2'|'D2'|'E';
type Imp={kind:Kind;period:string;region_code:string;region:string;active:boolean};
type Status='reporto'|'NE_0001'|'NE_0002';
type Panorama={totals:{kind:Kind;sector:string;total:string;ipress:number}[];status:{kind:Kind;sector:string;status:Status;ipress:number}[];periods:{kind:Kind;periods:string[]}[]};
type Cross={code:string;name:string;sector:string;categoria:string;distrito:string;status:Partial<Record<Kind,Status>>;consultas:number|null;emergencias:number|null;egresos:number|null;partos:number|null;cesareas:number|null;partos_tipados:number|null;acreditaciones:string|null};
type Summary={total?:string;rank:{code:string;name:string;total:number;cesareas?:number;typed?:number}[];diagnoses?:{code:string;name:string|null;total:number}[];demography?:{sexo:number;grupo_edad:number;total:number}[];byType?:{tipo_parto:number;partos:number;vivos:number|null;muertos:number|null}[];coverage:{period:string;status:Status;ipress:number}[]};

export const services:{kind:Kind;label:string;unit:string;field:'consultas'|'emergencias'|'egresos'|'partos'}[]=[
 {kind:'B2',label:'Consulta ambulatoria',unit:'atendidos',field:'consultas'},
 {kind:'C2',label:'Emergencia',unit:'atendidos',field:'emergencias'},
 {kind:'D2',label:'Hospitalización',unit:'egresos',field:'egresos'},
 {kind:'E',label:'Partos',unit:'partos',field:'partos'}];
export const ageGroups=['<1','1–4','5–9','10–14','15–19','20–24','25–29','30–34','35–39','40–44','45–49','50–54','55–59','60–64','65+'];
const statusLabel:Record<Status,string>={reporto:'Con dato',NE_0001:'NE_0001',NE_0002:'NE_0002'};

@Component({selector:'app-production-analysis',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatSelectModule,MatTableModule,MatProgressBarModule,MatIconModule,MatButtonToggleModule,NgxEchartsDirective,ErrorNotice,LoadingSkeleton],providers:[provideEchartsCore({echarts})],templateUrl:'./production-analysis.html',styleUrls:['./market.css','./production-analysis.css']})
export class ProductionAnalysis implements OnInit,OnDestroy{
 private http=inject(HttpClient);private url=inject(UrlState);private alive=true;private seq=0;private detailSeq=0;
 services=services;ages=ageGroups;month=monthLabel;statusLabel=statusLabel;
 regions:{code:string;name:string}[]=[];periods:string[]=[];region='';from='';to='';sector='PRIVADO';sectors:string[]=[];
 kind:Kind='B2';detailKind:Kind='B2';ipress='';busy=false;detailBusy=false;error='';detailError='';ready=false;
 panorama:Panorama|null=null;cross:Cross[]=[];accreditationMonths=0;summary:Summary|null=null;applied='';
 kpis:{kind:Kind;label:string;unit:string;value:number;regional:number;share:number|null;reported:number;listed:number}[]=[];
 rankRows:(Cross&{value:number|null;share:number|null})[]=[];sectorRows:{sector:string;total:number;share:number}[]=[];
 dxRows:{code:string;name:string;total:number;share:number}[]=[];demoRows:{age:string;men:number|null;women:number|null}[]=[];
 birthRows:{code:string;name:string;total:number;cesareas:number;rate:number}[]=[];
 sectorChart:EChartsCoreOption={};dxChart:EChartsCoreOption={};demoChart:EChartsCoreOption={};birthChart:EChartsCoreOption={};
 rankCols=['name','value','share'];sectorCols=['sector','total','share'];dxCols=['code','name','total','share'];demoCols=['age','men','women'];birthCols=['name','total','cesareas','rate'];
 crossCols=['name','categoria','consultas','emergencias','egresos','partos','cesarea','acreditaciones'];
 get service(){return services.find(s=>s.kind===this.kind)!;}
 get selectedName(){return this.cross.find(c=>c.code===this.ipress)?.name??'';}
 get scopeLabel(){return (this.sector?this.sectorName(this.sector):'Todos los sectores')+' · '+(this.regions.find(r=>r.code===this.region)?.name??'');}
 get demoTotal(){return this.demoRows.reduce((a,r)=>a+(r.men??0)+(r.women??0),0);}
 get detailTotal():number|null{const s=this.summary;if(!s)return null;if(this.detailKind==='E'){const t=(s.byType??[]).reduce((a,x)=>a+x.partos,0);return (s.byType??[]).length?t:null;}return s.rank.length?Number(s.total):null;}
 get cesareanRate(){const t=(this.summary?.byType??[]).filter(x=>x.tipo_parto>0),n=t.reduce((a,x)=>a+x.partos,0);return n?100*(t.find(x=>x.tipo_parto===2)?.partos??0)/n:null;}
 get unspecifiedBirths(){return (this.summary?.byType??[]).find(x=>x.tipo_parto===0)?.partos??0;}
 sectorName(s:string){return s==='PRIVADO'?'Privado':s.charAt(0)+s.slice(1).toLowerCase();}
 bar(v:number|null,max:number){return v&&max>0?100*v/max:0;}
 statusText(v:unknown){return typeof v==='string'&&v in statusLabel?statusLabel[v as Status]:'No listada';}
 rate(c:Cross){return c.partos_tipados?100*(c.cesareas??0)/c.partos_tipados:null;}

 async ngOnInit(){await this.init();}
 /** Región, rango, sector, servicio e IPRESS se leen de la URL (recarga o enlace compartido). */
 async init(){
  this.busy=true;this.error='';const q=this.url.params();
  try{
   const imports=(await firstValueFrom(this.http.get<Imp[]>('/api/produccion/imports'))).filter(i=>i.active);
   const rs=new Map<string,string>();for(const i of imports)rs.set(i.region_code,i.region);
   this.regions=[...rs.entries()].map(([code,name])=>({code,name})).sort((a,b)=>a.name.localeCompare(b.name,'es'));
   const region=q.get('region');this.region=this.regions.find(r=>r.code===region)?.code??this.regions.find(r=>r.code==='16')?.code??this.regions[0]?.code??'';
   this.periods=[...new Set(imports.map(i=>i.period))].sort();
   const from=q.get('desde')??'',to=q.get('hasta')??'';this.from=this.to=this.periods.at(-1)??'';
   if(this.periods.includes(from)&&this.periods.includes(to)){this.from=from<=to?from:to;this.to=from<=to?to:from;}
   const sector=q.get('sector');if(sector)this.sector=sector==='todos'?'':sector;
   const kind=q.get('servicio');if(services.some(s=>s.kind===kind))this.kind=kind as Kind;
   if(this.region)await this.load(q.get('ipress')??'');
  }catch(e:any){if(this.alive)this.error=e.error?.message??'No se pudo consultar la producción cargada.';}
  finally{if(!this.region)this.busy=false;}
 }
 retry(){return this.regions.length?this.load(this.ipress):this.init();}
 private syncUrl(){if(this.alive&&this.ready)this.url.patch({region:this.region,desde:this.from,hasta:this.to,sector:this.sector||'todos',servicio:this.kind,ipress:this.ipress});}
 ngOnDestroy(){this.alive=false;this.seq++;this.detailSeq++;}
 changeRange(){if(this.from&&this.to&&this.from>this.to)[this.from,this.to]=[this.to,this.from];void this.load();}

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
   this.sectors=[...new Set(pan.totals.map(t=>t.sector).concat(pan.status.map(s=>s.sector)))].sort((a,b)=>a==='PRIVADO'?-1:b==='PRIVADO'?1:a.localeCompare(b,'es'));
   this.applied=this.from===this.to?this.month(this.from):this.month(this.from)+' – '+this.month(this.to);
   this.buildOverview();this.ready=true;this.busy=false;this.syncUrl();await this.loadDetail();
  }catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo consultar la producción.';}
  finally{if(seq===this.seq)this.busy=false;}
 }
 selectKind(k:Kind){this.kind=k;this.buildOverview();this.syncUrl();void this.loadDetail();}
 selectIpress(code:string){this.ipress=this.ipress===code?'':code;this.syncUrl();void this.loadDetail();}

 private buildOverview(){
  const pan=this.panorama!;const inSector=(s:string)=>!this.sector||s===this.sector;
  this.kpis=services.map(s=>{
   const t=pan.totals.filter(x=>x.kind===s.kind),regional=t.reduce((a,x)=>a+Number(x.total),0),value=t.filter(x=>inSector(x.sector)).reduce((a,x)=>a+Number(x.total),0);
   const st=pan.status.filter(x=>x.kind===s.kind&&inSector(x.sector));
   const loaded=pan.periods.some(x=>x.kind===s.kind);
   return {kind:s.kind,label:s.label,unit:s.unit,value:loaded?value:NaN,regional,share:loaded&&regional?100*value/regional:null,reported:st.filter(x=>x.status==='reporto').reduce((a,x)=>a+x.ipress,0),listed:st.reduce((a,x)=>a+x.ipress,0)};});
  const kpi=this.kpis.find(k=>k.kind===this.kind)!,field=this.service.field;
  this.rankRows=this.cross.map(c=>({...c,value:c[field],share:c[field]!==null&&kpi.regional?100*(c[field] as number)/kpi.regional:null}))
   .sort((a,b)=>(b.value??-1)-(a.value??-1)||a.name.localeCompare(b.name,'es'));
  const sectors=pan.totals.filter(x=>x.kind===this.kind).map(x=>({sector:x.sector,total:Number(x.total),share:kpi.regional?100*Number(x.total)/kpi.regional:0})).sort((a,b)=>b.total-a.total);
  this.sectorRows=sectors;
  const primary=token('--mat-sys-primary','#006c4c'),muted=token('--mat-sys-outline','#74777f'),text=token('--mat-sys-on-surface-variant','#44474e'),grid=token('--mat-sys-outline-variant','#c4c6d0');
  const fmt=new Intl.NumberFormat('es-PE');
  this.sectorChart={animation:false,grid:{left:8,right:24,top:8,bottom:4,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number)=>fmt.format(v)+' '+this.service.unit},
   xAxis:{type:'value',axisLabel:{color:text,formatter:(v:number)=>fmt.format(v)},splitLine:{lineStyle:{color:grid}}},
   yAxis:{type:'category',inverse:true,data:sectors.map(s=>this.sectorName(s.sector)),axisLabel:{color:text,width:150,overflow:'truncate'},axisTick:{show:false}},
   series:[{type:'bar',barMaxWidth:18,data:sectors.map(s=>({value:s.total,itemStyle:{color:s.sector===this.sector||!this.sector?primary:muted}}))}]};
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
  if(this.detailKind==='E'){
   this.birthRows=s.rank.map(r=>({code:r.code,name:r.name,total:r.total,cesareas:r.cesareas??0,rate:r.typed?100*(r.cesareas??0)/r.typed:0}));
   const top=this.birthRows.slice(0,12);
   this.birthChart={animation:false,grid:{left:8,right:32,top:8,bottom:4,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},valueFormatter:(v:number)=>v.toFixed(1)+' %'},
    xAxis:{type:'value',max:100,axisLabel:{color:text,formatter:'{value} %'},splitLine:{lineStyle:{color:grid}}},
    yAxis:{type:'category',inverse:true,data:top.map(r=>r.name),axisLabel:{color:text,width:180,overflow:'truncate'},axisTick:{show:false}},
    series:[{type:'bar',barMaxWidth:16,itemStyle:{color:primary},data:top.map(r=>Math.round(r.rate*10)/10)}]};
   return;
  }
  const total=Number(s.total)||0;
  this.dxRows=(s.diagnoses??[]).map(d=>({code:d.code,name:d.name??'Sin nombre en catálogo',total:d.total,share:total?100*d.total/total:0}));
  const top=this.dxRows.slice(0,12);
  this.dxChart={animation:false,grid:{left:8,right:24,top:8,bottom:4,containLabel:true},tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(p:any)=>{const d=top[p[0].dataIndex];return d.code+' · '+d.name+'<br>'+fmt.format(d.total)+' '+this.service.unit;}},
   xAxis:{type:'value',axisLabel:{color:text,formatter:(v:number)=>fmt.format(v)},splitLine:{lineStyle:{color:grid}}},
   yAxis:{type:'category',inverse:true,data:top.map(d=>d.code),axisLabel:{color:text},axisTick:{show:false}},
   series:[{type:'bar',barMaxWidth:16,itemStyle:{color:primary},data:top.map(d=>d.total)}]};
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
  const head=['Código','IPRESS','Sector','Categoría','Distrito','Consultas','Emergencias','Egresos','Partos','Cesáreas','Acreditaciones','Estado B2','Estado C2','Estado D2','Estado E'];
  const lines=[head,...this.cross.map(c=>[c.code,c.name,c.sector,c.categoria,c.distrito,c.consultas,c.emergencias,c.egresos,c.partos,c.cesareas,c.acreditaciones,c.status.B2,c.status.C2,c.status.D2,c.status.E])];
  const quote=(v:unknown)=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';
  const url=URL.createObjectURL(new Blob(['﻿',lines.map(r=>r.map(quote).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=`produccion-${this.region}-${this.from}-${this.to}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
}
