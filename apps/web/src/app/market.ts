import {Component,Input,OnInit,OnDestroy,TemplateRef,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatTableModule} from '@angular/material/table';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatDialog,MatDialogModule,MatDialogRef} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {NgxEchartsDirective,provideEchartsCore} from 'ngx-echarts';
import type {EChartsCoreOption} from 'echarts/core';
import {displayDate,parseDate,monthLabel} from './date-format';
import {echarts,token} from './charts';
import {UrlState} from './url-state';
import {GlobalFilters,regionCode,isMonth} from './filters';
import {ErrorNotice} from './error-notice';
import {LoadingSkeleton} from './loading-skeleton';
type Cut={id:string;region:string;province:string;district:string;year:number;created_at:string};
type Fact={iafas:string;label:string;unit:string;total:string;reviewed:boolean;included:boolean;month?:string};
type Monthly={months:{month:string;total:string}[];rows:Fact[]};
type Rank={name:string;total:number;share:number;count:number;status:string;cumulative?:number};
type Group={id:string;name:string;included:boolean};
type Timeline={months:{month:string;total:string}[];rank:{code:string;name:string;total:string}[];coverage:{first:string|null;last:string|null};from:string;to:string};
/** Unidad de negocio ↔ servicio de producción SUSALUD con el que se compara. */
const productionKinds:Record<string,string>={'Consulta externa':'B1','Emergencia':'C1','Hospitalización':'D1','Maternidad':'E','Procedimientos':'G'};
const sum=(rows:Fact[])=>rows.reduce((a,b)=>a+Number(b.total),0);
@Component({selector:'app-market',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatCheckboxModule,MatTableModule,MatProgressBarModule,MatDialogModule,MatIconModule,MatButtonToggleModule,NgxEchartsDirective,ErrorNotice,LoadingSkeleton],providers:[provideEchartsCore({echarts})],templateUrl:'./market.html',styleUrl:'./market.css'})
export class Market implements OnInit,OnDestroy{
 @Input() admin=false;
 private http=inject(HttpClient);private dialog=inject(MatDialog);private url=inject(UrlState);private filters=inject(GlobalFilters);private alive=true;private restoring=false;private loadedCut='';private seq=0;private monthlySeq=0;private timeSeq=0;private dialogRef?:MatDialogRef<unknown>;
 cuts:Cut[]=[];selected='';annual:Fact[]=[];monthly:Monthly|null=null;mode:'annual'|'monthly'='annual';from='';to='';appliedFrom='';appliedTo='';months:string[]=[];selectedMonth='';monthlyError='';monthlyFailed=false;monthlyBusy=false;
 selectedUnit='';selectedFunder='';selectedLabel='';chosenFunders:string[]=[];funders:string[]=[];showExcluded=false;busy=false;error='';ready=false;
 unitRows:Rank[]=[];funderRows:Rank[]=[];labelRows:Rank[]=[];focusRows:Fact[]=[];matrixRows:{name:string;total:number;values:Record<string,number>}[]=[];matrixUnits:string[]=[];matrixVisible:string[]=[];monthlyRows:{month:string;total:number|null;available:boolean}[]=[];
 total=0;fullTotal=0;excludedTotal=0;unitTotal=0;focusTotal=0;topThree=0;visibleFunderCount=0;
 unitCols=['name','total','share'];detailCols=['name','total','share'];focusCols=['month','iafas','label','total','status'];matrixSort='total';matrixAsc=false;
 date=displayDate;month=monthLabel;
 ipFrom='';ipTo='';privateOnly=true;timeline:Timeline|null=null;timeBusy=false;timeError='';timeFailed=false;ipCols=['name','total','share'];ipMonthCols=['month','total'];
 groupOptions:Group[]=[];groupRevision=0;groupDraft='';groupPrevious='';groupLabel='';groupBusy=false;groupError='';groupSaved=false;
 get cut(){return this.cuts.find(c=>c.id===this.selected);}
 get availableMonths(){return this.monthly?.months.length??0;}
 get matrixCols(){return ['name',...this.matrixVisible.map((_,i)=>'u'+i),'total'];}
 get timeTotal(){return this.timeline?.months.reduce((a,b)=>a+Number(b.total),0)??0;}
 get focusTitle(){return [this.selectedUnit,this.selectedFunder,this.selectedLabel,this.selectedMonth?this.month(this.selectedMonth):''].filter(Boolean).join(' / ');}
 get sourceText(){return this.mode==='annual'?'Acumulado del corte '+(this.cut?.year??''):'Reportes mensuales · '+this.appliedFrom+' al '+this.appliedTo+(this.selectedMonth?' · '+this.month(this.selectedMonth):'');}
 monthlyChart:EChartsCoreOption={};matrixMax=0;
 cutLabel(c:Cut){const scope=[c.region,c.province,c.district].filter(Boolean).join(' › ');const twin=this.cuts.some(x=>x.id!==c.id&&x.region===c.region&&x.province===c.province&&x.district===c.district&&x.year===c.year);return scope+' · '+c.year+(twin?' · carga '+new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(c.created_at)).replace(/\//g,'-'):'');}
 bar(r:Rank,rows:Rank[]){const max=rows[0]?.total??0;return max>0?100*r.total/max:0;}
 heat(v:number|undefined){return v===undefined||!this.matrixMax?0:Math.round(100*v/this.matrixMax)/100;}
 chartMonth(e:{name?:string;dataIndex?:number}){const m=this.monthlyRows[e.dataIndex??-1];if(m?.available)this.selectMonth(m.month);}
 private buildMonthlyChart(){const primary=token('--mat-sys-primary','#005cbb'),muted=token('--mat-sys-outline-variant','#c4c6d0'),text=token('--mat-sys-on-surface-variant','#44474e'),selected=token('--mat-sys-tertiary','#343dff');
 const fmt=new Intl.NumberFormat('es-PE');
 this.monthlyChart={animation:false,grid:{left:8,right:8,top:16,bottom:4,containLabel:true},
  tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:(p:any)=>{const m=this.monthlyRows[p[0].dataIndex];return m.month?this.month(m.month)+'<br>'+(!m.available?'Sin reporte':m.total===null?'Sin registro':fmt.format(m.total)+' acreditaciones'):'';}},
  xAxis:{type:'category',data:this.monthlyRows.map(m=>this.month(m.month)),axisLabel:{color:text},axisTick:{show:false}},
  yAxis:{type:'value',axisLabel:{color:text,formatter:(v:number)=>fmt.format(v)},splitLine:{lineStyle:{color:muted}}},
  series:[{type:'bar',barMaxWidth:36,cursor:'pointer',data:this.monthlyRows.map(m=>({value:m.total,itemStyle:{color:this.mode==='monthly'&&this.selectedMonth===m.month?selected:primary}}))}]};}
 percent(a:number,b:number){return b>0?100*a/b:0;}
 /** Sin corte en la URL: el de la región y año globales (primero el de alcance regional), si existe. */
 private preferredCut(){const g=this.filters.state(),year=Number((g.to||g.from).slice(0,4));
  const fit=this.cuts.filter(c=>(!g.region||regionCode(c.region)===g.region)&&(!year||c.year===year));
  return fit.find(c=>!c.province)??fit[0]??(g.region?this.cuts.find(c=>regionCode(c.region)===g.region):undefined);}
 /** desde/hasta en la URL van como AAAA-MM (filtro global); se aceptan también enlaces antiguos DD-MM-AAAA. */
 private dayFrom(v:string|null|undefined){return isMonth(v)?'01-'+v.slice(5)+'-'+v.slice(0,4):v;}
 private dayTo(v:string|null|undefined){if(!isMonth(v))return v;const d=new Date(Date.UTC(Number(v.slice(0,4)),Number(v.slice(5)),0)).getUTCDate();return d+'-'+v.slice(5)+'-'+v.slice(0,4);}
 ficha(code:string){return this.filters.ipressHref(code);}
 follow(e:MouseEvent,href:string){this.url.follow(e,href);}
 /** Meses del año del corte para los selectores de Evolución mensual: desde = día 1, hasta = último día. */
 get yearMonths(){const y=this.cut?.year;if(!y)return [];return Array.from({length:12},(_,i)=>{const m=String(i+1).padStart(2,'0');return {label:this.month(y+'-'+m),from:'01-'+m+'-'+y,to:new Date(Date.UTC(y,i+1,0)).getUTCDate()+'-'+m+'-'+y};});}
 /** Elegir un mes aplica el rango al instante; si quedan invertidos se intercambian. */
 changeMonths(){const a=parseDate(this.from),b=parseDate(this.to);if(a&&b&&a>b){const ms=this.yearMonths,at=(iso:string)=>ms[Number(iso.slice(5,7))-1];this.from=at(b).from;this.to=at(a).to;}void this.loadMonthly();}
 productionKind(unit:string){return productionKinds[unit];}
 productionHref(k:string){return '/produccion?'+this.filters.query({servicio:k,fin:null});}
 changePrivate(){this.filters.set({sector:this.privateOnly?'PRIVADO':''});void this.loadTimeline();}
 async ngOnInit(){await this.loadCuts();}
 /** Abre el corte y filtros de la URL (enlace compartido o recarga); si el corte ya no existe, usa el más reciente. */
 async loadCuts(){this.busy=true;this.error='';
 try{this.cuts=await firstValueFrom(this.http.get<Cut[]>('/api/acreditaciones/imports'));if(!this.alive)return;const q=this.url.params(),want=q.get('corte');this.selected=this.cuts.some(c=>c.id===want)?want!:this.preferredCut()?.id??this.cuts[0]?.id??'';await this.changeCut(want&&want!==this.selected?undefined:q);}
 catch{if(this.alive)this.error='No se pudieron consultar los cortes.';}finally{if(!this.selected)this.busy=false;}}
 /** Actualizar y Reintentar conservan la selección actual. */
 refresh(){return this.cuts.length?this.changeCut(this.url.params()):this.loadCuts();}
 private syncUrl(){const cut=this.cut;if(!this.alive||this.restoring||!this.ready||!cut)return;
 const month=(v:string)=>parseDate(v)?.slice(0,7)??null,desde=this.appliedFrom&&this.appliedFrom!=='01-01-'+cut.year?month(this.appliedFrom):null,hasta=this.appliedTo&&this.appliedTo!=='31-12-'+cut.year?month(this.appliedTo):null;
 // El rango solo pasa a global si el usuario lo acotó: el año completo por defecto no debe ensanchar otras vistas.
 this.filters.set({region:regionCode(cut.region)||this.filters.state().region,iafas:this.chosenFunders,...(desde&&hasta?{from:desde,to:hasta}:{})});
 this.url.patch({corte:this.selected,modo:this.mode==='monthly'?'mensual':null,mes:this.mode==='monthly'?this.selectedMonth:null,desde,hasta,unidad:this.selectedUnit,iafas:this.selectedFunder,sub:this.selectedLabel,fin:this.chosenFunders,excl:this.showExcluded});}
 /** Descarta valores de la URL que no existen en el corte (enlace antiguo o editado a mano). */
 private validateSelection(){let again=false;
 if(this.selectedUnit&&!this.unitRows.some(r=>r.name===this.selectedUnit)){this.selectedUnit='';this.selectedFunder='';this.selectedLabel='';again=true;}
 else{if(this.selectedFunder&&!this.funderRows.some(r=>r.name===this.selectedFunder)){this.selectedFunder='';again=true;}if(this.selectedLabel&&!this.labelRows.some(r=>r.name===this.selectedLabel)){this.selectedLabel='';again=true;}}
 if(again)this.rebuild();}
 ngOnDestroy(){this.alive=false;this.seq++;this.monthlySeq++;this.timeSeq++;this.dialogRef?.close();}
  /** Los datos anteriores siguen visibles (atenuados) hasta que llega la respuesta; q restaura filtros desde la URL. */
 async changeCut(q?:URLSearchParams){const seq=++this.seq;this.monthlySeq++;this.monthlyBusy=false;this.error='';this.monthlyError='';this.monthlyFailed=false;
 const cut=this.cut;if(!cut){this.ready=false;this.busy=false;return;}this.busy=true;
 try{const d=await firstValueFrom(this.http.get<{rows:Fact[]}>('/api/business-market/'+this.selected+'/units'));if(seq!==this.seq)return;
 const inYear=(v:string|null|undefined,fallback:string)=>v&&parseDate(v)?.startsWith(cut.year+'-')?v:fallback;
 this.annual=d.rows;this.loadedCut=this.selected;this.monthly=null;this.months=[];this.appliedFrom=this.appliedTo='';this.mode='annual';this.selectedMonth='';this.timeline=null;
 const g=this.filters.state();this.from=inYear(this.dayFrom(q?.get('desde')??g.from),'01-01-'+cut.year);this.to=inYear(this.dayTo(q?.get('hasta')??g.to),'31-12-'+cut.year);if(g.sector!==null)this.privateOnly=g.sector==='PRIVADO';this.ipFrom=this.from;this.ipTo=this.to;
 this.chosenFunders=q?.has('fin')?q.getAll('fin'):g.iafas;this.showExcluded=q?.get('excl')==='1';this.selectedUnit=q?.get('unidad')??'';this.selectedFunder=q?.get('iafas')??'';this.selectedLabel=q?.get('sub')??'';
 const month=q?.get('modo')==='mensual'?q.get('mes')??'':null;this.restoring=month!==null;
 this.ready=true;this.busy=false;this.rebuild();this.validateSelection();await this.loadMonthly();
 if(seq===this.seq&&month!==null&&this.availableMonths){this.mode='monthly';this.selectedMonth=this.monthly!.months.some(m=>m.month===month)?month:'';this.rebuild();}}
 catch(e:any){if(seq===this.seq){if(this.loadedCut!==this.selected)this.ready=false;this.error=e.error?.message??'No se pudo consultar el mercado.';}}finally{if(seq===this.seq){this.busy=false;if(this.restoring){this.restoring=false;if(!this.error)this.syncUrl();}}}}
 async loadMonthly(){const seq=++this.monthlySeq;this.monthlyError='';this.monthlyFailed=false;this.monthlyBusy=false;const cut=this.cut,a=parseDate(this.from),b=parseDate(this.to);
 if(!cut||!a||!b||a>b||!a.startsWith(cut.year+'-')||!b.startsWith(cut.year+'-')||!a.endsWith('-01')||Number(b.slice(8))!==new Date(Date.UTC(cut.year,Number(b.slice(5,7)),0)).getUTCDate()){this.monthlyFailed=false;this.monthlyError='Selecciona meses completos dentro del año (DD-MM-AAAA).';return;}
 this.monthlyBusy=true;
 try{const d=await firstValueFrom(this.http.get<Monthly>('/api/commercial-months/'+this.selected+'/series',{params:new HttpParams().set('from',a).set('to',b)}));if(seq!==this.monthlySeq)return;
 this.monthly=d;this.appliedFrom=displayDate(a);this.appliedTo=displayDate(b);this.months=Array.from({length:Number(b.slice(5,7))-Number(a.slice(5,7))+1},(_,i)=>cut.year+'-'+String(Number(a.slice(5,7))+i).padStart(2,'0'));if(!d.months.some(m=>m.month===this.selectedMonth))this.selectedMonth='';this.rebuild();}
 catch(e:any){if(seq===this.monthlySeq){this.monthlyFailed=true;this.monthlyError=e.error?.message??'No se pudo consultar el evolutivo.';}}finally{if(seq===this.monthlySeq)this.monthlyBusy=false;}}
 changeMode(mode:'annual'|'monthly'){this.mode=mode;this.selectedMonth='';this.rebuild();}
 clearDetail(rebuild=true){this.selectedFunder='';this.selectedLabel='';if(rebuild)this.rebuild();}
 reset(){this.chosenFunders=[];this.showExcluded=false;this.selectedUnit='';this.selectedMonth='';this.clearDetail();}
 selectUnit(name:string){this.selectedUnit=name;this.clearDetail();}
 selectFunder(name:string){this.selectedFunder=this.selectedFunder===name?'':name;this.rebuild();}
 selectLabel(name:string){this.selectedLabel=this.selectedLabel===name?'':name;this.rebuild();}
 selectMonth(month:string){if(!this.monthly?.months.some(m=>m.month===month))return;const old=this.mode==='monthly'?this.selectedMonth:'';this.mode='monthly';this.selectedMonth=old===month?'':month;this.rebuild();}
 private filter(rows:Fact[]){return rows.filter(r=>(this.showExcluded||r.included)&&(!this.chosenFunders.length||this.chosenFunders.includes(r.iafas)));}
 private rank(rows:Fact[],key:'unit'|'iafas'|'label',denom:number):Rank[]{const m=new Map<string,{total:number;funders:Set<string>;reviewed:boolean}>();for(const r of rows){const k=r[key],v=m.get(k)??{total:0,funders:new Set<string>(),reviewed:true};v.total+=Number(r.total);if(Number(r.total)>0)v.funders.add(r.iafas);v.reviewed=v.reviewed&&r.reviewed;m.set(k,v);}return [...m].map(([name,v])=>({name,total:v.total,share:this.percent(v.total,denom),count:v.funders.size,status:v.reviewed?'Revisado':'Provisional'})).sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,'es'));}
 rebuild(){
 const source=this.mode==='annual'?this.annual:(this.monthly?.rows??[]);
 this.funders=[...new Set(source.map(r=>r.iafas))].sort((a,b)=>a.localeCompare(b,'es'));this.chosenFunders=this.chosenFunders.filter(f=>this.funders.includes(f));
 const period=source.filter(r=>!this.selectedMonth||r.month===this.selectedMonth);
 const all=period.filter(r=>!this.chosenFunders.length||this.chosenFunders.includes(r.iafas));this.fullTotal=sum(all);this.excludedTotal=sum(all.filter(r=>!r.included));
 const base=this.filter(period);this.total=sum(base);this.visibleFunderCount=new Set(base.filter(r=>Number(r.total)>0).map(r=>r.iafas)).size;let cumulative=0;this.unitRows=this.rank(base,'unit',this.total).map(r=>({...r,cumulative:cumulative+=r.share}));this.topThree=this.unitRows.slice(0,3).reduce((a,b)=>a+b.share,0);
 if(!this.selectedUnit){this.selectedUnit=this.unitRows[0]?.name??'';this.clearDetail(false);}
 const unit=base.filter(r=>r.unit===this.selectedUnit);this.unitTotal=sum(unit);
 // Retain drilldown when a selected month lacks the combination; never substitute another service.
 const forFunders=unit.filter(r=>!this.selectedLabel||r.label===this.selectedLabel),forLabels=unit.filter(r=>!this.selectedFunder||r.iafas===this.selectedFunder);
 this.funderRows=this.rank(forFunders,'iafas',sum(forFunders));this.labelRows=this.rank(forLabels,'label',sum(forLabels));
 this.focusRows=unit.filter(r=>(!this.selectedFunder||r.iafas===this.selectedFunder)&&(!this.selectedLabel||r.label===this.selectedLabel)).sort((a,b)=>Number(b.total)-Number(a.total));this.focusTotal=sum(this.focusRows);
 const monthFacts=this.filter(this.monthly?.rows??[]).filter(r=>r.unit===this.selectedUnit&&(!this.selectedFunder||r.iafas===this.selectedFunder)&&(!this.selectedLabel||r.label===this.selectedLabel));
 const m=new Map<string,number>();for(const r of monthFacts){if(r.month)m.set(r.month,(m.get(r.month)??0)+Number(r.total));}
 this.monthlyRows=this.months.map(month=>({month,total:m.get(month)??null,available:!!this.monthly?.months.some(x=>x.month===month)}));
 const mx=new Map<string,{name:string;total:number;values:Record<string,number>}>();for(const r of base){const v=mx.get(r.iafas)??{name:r.iafas,total:0,values:Object.create(null)};v.total+=Number(r.total);v.values[r.unit]=(v.values[r.unit]??0)+Number(r.total);mx.set(r.iafas,v);}this.matrixRows=[...mx.values()];this.matrixMax=Math.max(0,...this.matrixRows.flatMap(x=>Object.values(x.values)));this.buildMonthlyChart();this.matrixUnits=this.unitRows.map(r=>r.name);this.matrixVisible=[...this.matrixUnits];this.sortMatrix(this.matrixSort,false);this.syncUrl();
 }
 sortMatrix(key:string,toggle=true){if(toggle)this.matrixAsc=this.matrixSort===key?!this.matrixAsc:false;this.matrixSort=key;const dir=this.matrixAsc?1:-1;this.matrixRows=[...this.matrixRows].sort((a,b)=>key==='name'?dir*a.name.localeCompare(b.name,'es'):dir*((key==='total'?a.total:a.values[key]??-1)-(key==='total'?b.total:b.values[key]??-1)));}
 open(t:TemplateRef<unknown>){this.dialogRef=this.dialog.open(t,{width:'1120px',maxWidth:'96vw',maxHeight:'92dvh',restoreFocus:true});}
 openIpress(t:TemplateRef<unknown>){this.open(t);void this.loadTimeline();}
 async loadTimeline(){const seq=++this.timeSeq;this.timeline=null;this.timeError='';this.timeFailed=false;this.timeBusy=false;const cut=this.cut,a=parseDate(this.ipFrom),b=parseDate(this.ipTo);if(!cut||!a||!b||a>b||!a.startsWith(cut.year+'-')||!b.startsWith(cut.year+'-')){this.timeError='Rango inválido dentro del año del corte.';return;}this.timeBusy=true;
 try{const d=await firstValueFrom(this.http.get<Timeline>('/api/business-market/'+this.selected+'/timeline',{params:new HttpParams().set('from',a).set('to',b).set('private',String(this.privateOnly))}));if(seq===this.timeSeq)this.timeline=d;}catch(e:any){if(seq===this.timeSeq){this.timeFailed=true;this.timeError=e.error?.message??'No se pudo consultar IPRESS.';}}finally{if(seq===this.timeSeq)this.timeBusy=false;}}
 async openClassification(t:TemplateRef<unknown>){if(!this.admin||!this.selectedLabel)return;this.groupLabel=this.selectedLabel;this.groupOptions=[];this.groupDraft='';this.groupPrevious='';this.groupError='';this.groupSaved=false;this.groupBusy=true;this.open(t);
 try{const d=await firstValueFrom(this.http.get<{groups:Group[];revision:number;rows:{label:string;group:string}[]}>('/api/commercial-groups',{params:new HttpParams().set('cut',this.selected)}));this.groupOptions=d.groups;this.groupRevision=d.revision;this.groupPrevious=this.groupDraft=d.rows.find(r=>r.label===this.groupLabel)?.group??'';if(!this.groupDraft)this.groupError='Etiqueta no encontrada en el catálogo.';}catch{this.groupError='No se pudo consultar la clasificación.';}finally{this.groupBusy=false;}}
 async saveClassification(){if(!this.admin||!this.groupDraft||this.groupBusy)return;this.groupBusy=true;this.groupError='';
 try{await firstValueFrom(this.http.post('/api/commercial-groups',{revision:this.groupRevision,groups:this.groupOptions,changes:[{label:this.groupLabel,unit:this.groupDraft}]}));this.groupSaved=true;this.dialogRef?.close();const unit=this.groupOptions.find(g=>g.id===this.groupDraft)?.name??'';const q=this.url.params();q.set('unidad',unit);q.set('sub',this.groupLabel);q.delete('iafas');await this.changeCut(q);}
 catch(e:any){this.groupError=e.error?.message??'No se pudo guardar la clasificación.';}finally{this.groupBusy=false;}}
 exportMatrix(){this.downloadCsv([['IAFAS',...this.matrixVisible,'Total visible'],...this.matrixRows.map(r=>[r.name,...this.matrixVisible.map(u=>r.values[u]??''),r.total])],'matriz-mercado.csv');}
 private downloadCsv(lines:unknown[][],filename:string){const quote=(v:unknown)=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';const url=URL.createObjectURL(new Blob(['\uFEFF',lines.map(r=>r.map(quote).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 exportFocus(){const lines=[['Corte','Fuente','Periodo','Unidad','IAFAS','Subcobertura','Acreditaciones','Clasificación'],...this.focusRows.map(r=>[this.selected,this.sourceText,r.month?this.month(r.month):'Acumulado',r.unit,r.iafas,r.label,r.total,r.reviewed?'Revisado':'Provisional'])];this.downloadCsv(lines,'detalle-mercado.csv');}
}