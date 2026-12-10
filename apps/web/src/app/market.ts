import {Component,OnInit,OnDestroy,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe,DatePipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatTableModule} from '@angular/material/table';
import {MatTabsModule} from '@angular/material/tabs';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatSortModule,Sort} from '@angular/material/sort';
import {CommercialEvolution} from './commercial-evolution';
import {displayDate,parseDate,monthLabel} from './date-format';
type Cut={id:string;region:string;province:string;district:string;year:number;created_at:string};
type Fact={iafas:string;label:string;unit:string;total:string;reviewed:boolean;included:boolean};
type UnitRow={unit:string;total:number;share:number;cumulative:number;funders:number};
type MatrixRow={name:string;total:number;values:Record<string,number>};
type Timeline={months:{month:string;total:string}[];rank:{code:string;name:string;total:string}[];coverage:{first:string|null;last:string|null};from:string;to:string};
@Component({selector:'app-market',standalone:true,imports:[FormsModule,DecimalPipe,DatePipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatCheckboxModule,MatTableModule,MatTabsModule,MatProgressBarModule,MatSortModule,CommercialEvolution],templateUrl:'./market.html',styleUrl:'./market.css'})
export class Market implements OnInit,OnDestroy{
 private http=inject(HttpClient);private seq=0;private timeSeq=0;
 cuts:Cut[]=[];selected='';tab=0;facts:Fact[]=[];units:string[]=[];funders:string[]=[];chosenFunders:string[]=[];chosenUnits:string[]=[];selectedUnit='';busy=false;error='';ready=false;
 showExcluded=false;excludedTotal=0;fullTotal=0;
 unitRows:UnitRow[]=[];matrix:MatrixRow[]=[];total=0;unreviewed=0;unclassified=0;
 funderRows:{name:string;total:number;share:number}[]=[];labelRows:{name:string;total:number;status:string}[]=[];
 unitCols=['unit','total','share','cumulative','funders'];funderCols=['name','total','share'];labelCols=['name','total','status'];rankCols=['name','total','share'];monthCols=['month','total'];
 sort:Sort={active:'total',direction:'desc'};
 from='';to='';privateOnly=true;timeline:Timeline|null=null;timeBusy=false;timeError='';date=displayDate;month=monthLabel;
 get availableUnits(){return this.units.filter(u=>this.facts.some(r=>r.unit===u&&(this.showExcluded||r.included)));}
 toggleExcluded(){this.chosenUnits=this.availableUnits;this.rebuild();}
 get cut(){return this.cuts.find(x=>x.id===this.selected);}
 get matrixCols(){return ['name',...this.chosenUnits.map((_,i)=>'u'+i),'total'];}
 get timeTotal(){return this.timeline?.months.reduce((a,b)=>a+Number(b.total),0)??0;}
 get unitTotal(){return this.unitRows.find(x=>x.unit===this.selectedUnit)?.total??0;}
 percent(a:number,b:number){return b>0?100*a/b:0;}
 async ngOnInit(){try{this.cuts=await firstValueFrom(this.http.get<Cut[]>('/api/acreditaciones/imports'));this.selected=this.cuts[0]?.id??'';await this.changeCut();}catch{this.error='No se pudieron consultar los cortes.';}}
 ngOnDestroy(){this.seq++;this.timeSeq++;}
 async changeCut(){const seq=++this.seq;this.timeSeq++;this.timeline=null;this.timeBusy=false;this.timeError='';this.ready=false;this.facts=[];this.error='';this.selectedUnit='';this.chosenFunders=[];this.chosenUnits=[];this.rebuild();if(!this.cut)return;
 this.from='01-01-'+this.cut.year;this.to='31-12-'+this.cut.year;this.busy=true;
 try{const d=await firstValueFrom(this.http.get<{rows:Fact[];units:string[]}>('/api/business-market/'+this.selected+'/units'));if(seq!==this.seq)return;this.facts=d.rows;this.units=d.units;this.funders=[...new Set(d.rows.map(r=>r.iafas))].sort((a,b)=>a.localeCompare(b,'es'));this.chosenUnits=this.availableUnits;this.ready=true;this.rebuild();}
 catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo consultar el mercado.';}finally{if(seq===this.seq){this.busy=false;if(this.tab===2)void this.loadTimeline();}}
 }
 changeTab(index:number){this.tab=index;if(index===2&&!this.timeline&&!this.timeBusy)void this.loadTimeline();}
 rebuild(){
 const all=this.facts.filter(r=>!this.chosenFunders.length||this.chosenFunders.includes(r.iafas));
 this.fullTotal=all.reduce((a,b)=>a+Number(b.total),0);this.excludedTotal=all.filter(r=>!r.included).reduce((a,b)=>a+Number(b.total),0);
 const rows=all.filter(r=>this.showExcluded||r.included);
 this.total=rows.reduce((a,b)=>a+Number(b.total),0);this.unreviewed=all.filter(x=>!x.reviewed).reduce((a,b)=>a+Number(b.total),0);this.unclassified=all.filter(x=>['Sin clasificar','Por clasificar'].includes(x.unit)).reduce((a,b)=>a+Number(b.total),0);
 const m=new Map<string,{total:number;funders:Set<string>}>();
 for(const x of rows){const v=m.get(x.unit)??{total:0,funders:new Set<string>()};v.total+=Number(x.total);if(Number(x.total)>0)v.funders.add(x.iafas);m.set(x.unit,v);}
 let cumulative=0;this.unitRows=[...m].map(([unit,v])=>({unit,total:v.total,share:this.percent(v.total,this.total),cumulative:0,funders:v.funders.size})).sort((a,b)=>b.total-a.total).map(r=>({...r,cumulative:cumulative+=r.share}));
 if(!this.unitRows.some(x=>x.unit===this.selectedUnit))this.selectedUnit=this.unitRows.find(x=>!['Sin clasificar','Por clasificar'].includes(x.unit))?.unit??this.unitRows[0]?.unit??'';
 const mm=new Map<string,MatrixRow>();for(const x of rows){const r=mm.get(x.iafas)??{name:x.iafas,total:0,values:Object.create(null)};r.total+=Number(x.total);r.values[x.unit]=(r.values[x.unit]??0)+Number(x.total);mm.set(x.iafas,r);}this.matrix=[...mm.values()];this.sortMatrix(this.sort);this.selectUnit(this.selectedUnit);
 }
 selectUnit(unit:string){this.selectedUnit=unit;const rows=this.facts.filter(r=>r.unit===unit&&(this.showExcluded||r.included)&&(!this.chosenFunders.length||this.chosenFunders.includes(r.iafas)));const m=new Map<string,number>(),l=new Map<string,{total:number;reviewed:boolean}>();for(const r of rows){m.set(r.iafas,(m.get(r.iafas)??0)+Number(r.total));const v=l.get(r.label)??{total:0,reviewed:true};v.total+=Number(r.total);v.reviewed=v.reviewed&&r.reviewed;l.set(r.label,v);}this.funderRows=[...m].map(([name,total])=>({name,total,share:this.percent(total,this.unitTotal)})).sort((a,b)=>b.total-a.total);this.labelRows=[...l].map(([name,v])=>({name,total:v.total,status:v.reviewed?'Revisado':'Provisional'})).sort((a,b)=>b.total-a.total);}
 sortMatrix(s:Sort){this.sort=s;const key=s.direction?s.active:'total',dir=s.direction==='asc'?1:-1,col=key.startsWith('u')?this.chosenUnits[Number(key.slice(1))]:undefined;this.matrix=[...this.matrix].sort((a,b)=>{if(key==='name')return dir*a.name.localeCompare(b.name,'es');const x=col?a.values[col]:a.total,y=col?b.values[col]:b.total;if(x===undefined)return y===undefined?0:1;if(y===undefined)return -1;return dir*(x-y);});}
 changeColumns(){this.sortMatrix({active:'total',direction:'desc'});}
 async loadTimeline(){const seq=++this.timeSeq;this.timeError='';this.timeline=null;this.timeBusy=false;if(!this.cut)return;const from=parseDate(this.from),to=parseDate(this.to);if(!from||!to||from>to||!from.startsWith(this.cut.year+'-')||!to.startsWith(this.cut.year+'-')){this.timeError='Usa DD-MM-AAAA y selecciona un rango válido dentro del año del corte.';return;}this.timeBusy=true;
 try{const d=await firstValueFrom(this.http.get<Timeline>('/api/business-market/'+this.selected+'/timeline',{params:new HttpParams().set('from',from).set('to',to).set('private',String(this.privateOnly))}));if(seq===this.timeSeq)this.timeline=d;}catch(e:any){if(seq===this.timeSeq)this.timeError=e.error?.message??'No se pudo consultar la evolución.';}finally{if(seq===this.timeSeq)this.timeBusy=false;}}
 setYear(){if(!this.cut)return;this.from='01-01-'+this.cut.year;this.to='31-12-'+this.cut.year;void this.loadTimeline();}
 exportMatrix(){const quote=(v:unknown)=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';const csv=[['IAFAS',...this.chosenUnits,'Total subcoberturas'],...this.matrix.map(r=>[r.name,...this.chosenUnits.map(c=>r.values[c]??''),r.total])].map(r=>r.map(quote).join(';')).join('\r\n');const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='mercado-'+this.selected+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}