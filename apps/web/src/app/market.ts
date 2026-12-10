import {Component,OnInit,inject} from '@angular/core';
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
import {Accreditations} from './accreditations';
type Cut={id:string;region:string;province:string;district:string;year:number;created_at:string};
type Cell={key:string;label:string;period:string;total:string};
type PivotRow={key:string;label:string;values:Record<string,number>;total:number};
type Rank={code:string;name:string;total:string};
type Result={source:string;total:string;universe:string;privateTotal:string;establishments:number;rank:Rank[];rankLimited:boolean;evolution:{period:string;total:string}[];pivot:Cell[];geography:{category:string;district:string}[];coverage:{first:string|null;last:string|null};financiers:{name:string;detail:string;total:string}[];finKind:string;week:{day:number;total:string;dates:number}[];detail:{period:string;total:string;persons:string|null}[]};
@Component({selector:'app-market',standalone:true,imports:[FormsModule,DecimalPipe,DatePipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatCheckboxModule,MatTableModule,MatTabsModule,MatProgressBarModule,Accreditations],templateUrl:'./market.html'})
export class Market implements OnInit{
 private http=inject(HttpClient);
 cuts:Cut[]=[];selected='';from='';to='';privateOnly=true;category='';district='';search='';group='ipress';grain='mes';fin='producto';finSearch='';code='';tab=0;
 data:Result|null=null;busy=false;error='';seq=0;columns:string[]=[];pivotRows:PivotRow[]=[];pivotTotals:Record<string,number>={};
 rankCols=['name','code','total','share'];finCols=['name','total'];detailCols=['period','total','persons'];finDetailCols=['name','detail','total'];
 groups=[{v:'ipress',n:'IPRESS'},{v:'distrito',n:'Distrito'},{v:'provincia',n:'Provincia'},{v:'categoria',n:'Categoría'},{v:'ambito',n:'Ámbito'}];grains=[{v:'total',n:'Periodo completo'},{v:'mes',n:'Mes'},{v:'trimestre',n:'Trimestre'},{v:'semana',n:'Semana (lunes)'},{v:'dia',n:'Día'}];
 days=['','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo'];
 get pivotColumns(){return ['label',...this.columns,'total'];}
 get cut(){return this.cuts.find(c=>c.id===this.selected);}
 get categories(){return [...new Set(this.data?.geography.map(x=>x.category).filter(Boolean)??[])].sort();}
 get districts(){return [...new Set(this.data?.geography.map(x=>x.district).filter(Boolean)??[])].sort();}
 get topTwo(){return this.percent((this.data?.rank.slice(0,2)??[]).reduce((a,b)=>a+Number(b.total),0),this.data?.total??0);}
 get finRows(){const m=new Map<string,number>();for(const r of this.data?.financiers??[]){const name=r.name||'Sin nombre';m.set(name,(m.get(name)??0)+Number(r.total));}return [...m].map(([name,total])=>({name,total})).filter(x=>x.name.toLowerCase().includes(this.finSearch.toLowerCase())).sort((a,b)=>b.total-a.total);}
 get finDetails(){return (this.data?.financiers??[]).filter(r=>(r.name+' '+r.detail).toLowerCase().includes(this.finSearch.toLowerCase()));}
 get maxMonth(){return Math.max(1,...(this.data?.evolution??[]).map(x=>Number(x.total)));}
 get maxRank(){return Math.max(1,Number(this.data?.rank[0]?.total??0));}
 percent(a:unknown,b:unknown){return Number(b)>0?100*Number(a)/Number(b):0;}
 ratio(a:unknown,b:unknown){return this.percent(a,b);}
 async ngOnInit(){try{this.cuts=await firstValueFrom(this.http.get<Cut[]>('/api/acreditaciones/imports'));this.selected=this.cuts[0]?.id??'';this.changeCut();}catch{this.error='No se pudieron consultar los cortes';}}
 changeCut(){this.from=this.cut?this.cut.year+'-01':'';this.to=this.cut?this.cut.year+'-12':'';this.category='';this.district='';this.code='';void this.load();}
 changeScope(){this.code='';void this.load();}
 selectIpress(r:Rank){this.code=r.code;this.group='ipress';this.grain='mes';this.tab=2;void this.load();}
 clearIpress(){this.code='';void this.load();}
 async load(){
 const seq=++this.seq;this.error='';this.busy=true;if(!this.selected){this.busy=false;return;}
 const params=new HttpParams().set('private',String(this.privateOnly)).set('from',this.from).set('to',this.to).set('category',this.category).set('district',this.district).set('search',this.search).set('group',this.group).set('grain',this.grain).set('fin',this.fin).set('code',this.code);
 try{const d=await firstValueFrom(this.http.get<Result>('/api/market/'+this.selected,{params}));if(seq!==this.seq)return;this.data=d;this.makePivot(d.pivot);}catch(e:any){if(seq===this.seq){this.error=e.error?.message??'No se pudo consultar el mercado';this.data=null;}}finally{if(seq===this.seq)this.busy=false;}
 }
 makePivot(cells:Cell[]){const m=new Map<string,PivotRow>();this.columns=[...new Set(cells.map(c=>c.period))].sort();this.pivotTotals={};for(const c of cells){const r=m.get(c.key)??{key:c.key,label:c.label,values:{},total:0};const n=Number(c.total);r.values[c.period]=n;r.total+=n;m.set(c.key,r);this.pivotTotals[c.period]=(this.pivotTotals[c.period]??0)+n;}this.pivotRows=[...m.values()].sort((a,b)=>b.total-a.total);}
 export(){const quote=(v:unknown)=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';const csv=[['Código/Grupo','Nombre',...this.columns,'Total'],...this.pivotRows.map(r=>[r.key,r.label,...this.columns.map(c=>r.values[c]??''),r.total])].map(row=>row.map(quote).join(';')).join('\r\n');const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='acreditaciones-'+this.selected+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}