import {Component,Input,OnChanges,OnDestroy,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatTableModule} from '@angular/material/table';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {parseDate,monthLabel} from './date-format';
type Row={month:string;iafas:string;unit:string;included:boolean;total:string};
type Result={groups:{id:string;name:string;included:boolean}[];months:{month:string;total:string}[];rows:Row[]};
type Pivot={unit:string;values:Record<string,number>;total:number};
@Component({selector:'app-commercial-evolution',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCheckboxModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatTableModule,MatProgressBarModule],templateUrl:'./commercial-evolution.html'})
export class CommercialEvolution implements OnChanges,OnDestroy{
 @Input() cutId='';@Input() year=2026;
 private http=inject(HttpClient);private seq=0;
 from='';to='';appliedFrom='';appliedTo='';busy=false;error='';data:Result|null=null;showExcluded=false;funders:string[]=[];selectedFunders:string[]=[];units:string[]=[];selectedUnits:string[]=[];months:string[]=[];available=new Set<string>();rows:Pivot[]=[];monthLabel=monthLabel;
 get cols(){return ['unit',...this.months,'total'];}
 ngOnChanges(){this.from='01-01-'+this.year;this.to='31-12-'+this.year;this.selectedFunders=[];this.selectedUnits=[];void this.load();}
 ngOnDestroy(){this.seq++;}
 async load(){const seq=++this.seq;this.error='';this.data=null;this.busy=false;const a=parseDate(this.from),b=parseDate(this.to);
 if(!a||!b||a>b||!a.startsWith(this.year+'-')||!b.startsWith(this.year+'-')||!a.endsWith('-01')||Number(b.slice(8))!==new Date(Date.UTC(this.year,Number(b.slice(5,7)),0)).getUTCDate()){this.error='Selecciona meses completos, con fechas DD-MM-AAAA dentro del año del corte.';return;}
 if(!this.cutId)return;this.busy=true;
 try{const d=await firstValueFrom(this.http.get<Result>('/api/commercial-months/'+this.cutId+'/series',{params:new HttpParams().set('from',a).set('to',b)}));if(seq!==this.seq)return;this.data=d;this.appliedFrom=this.from;this.appliedTo=this.to;this.available=new Set(d.months.map(m=>m.month));this.months=Array.from({length:Number(b.slice(5,7))-Number(a.slice(5,7))+1},(_,i)=>this.year+'-'+String(Number(a.slice(5,7))+i).padStart(2,'0'));this.funders=[...new Set(d.rows.map(r=>r.iafas))].sort();this.selectedFunders=this.selectedFunders.filter(x=>this.funders.includes(x));this.rebuild();}
 catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo consultar la evolución.';}finally{if(seq===this.seq)this.busy=false;}}
 rebuild(){if(!this.data)return;this.units=this.data.groups.filter(g=>this.showExcluded||g.included).map(g=>g.name);this.selectedUnits=this.selectedUnits.filter(u=>this.units.includes(u));const m=new Map<string,Pivot>();for(const r of this.data.rows){if(!this.units.includes(r.unit)||(this.selectedUnits.length&&!this.selectedUnits.includes(r.unit))||(this.selectedFunders.length&&!this.selectedFunders.includes(r.iafas)))continue;const p=m.get(r.unit)??{unit:r.unit,values:Object.create(null),total:0};const n=Number(r.total);p.values[r.month]=(p.values[r.month]??0)+n;p.total+=n;m.set(r.unit,p);}this.rows=[...m.values()].sort((a,b)=>b.total-a.total);}
}