import {Component, Input, OnChanges, OnDestroy, inject} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatTableModule} from '@angular/material/table';
import {MatSortModule,Sort} from '@angular/material/sort';
import {MatPaginatorModule,PageEvent} from '@angular/material/paginator';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatIconModule} from '@angular/material/icon';
type Kind='producto'|'subcobertura';
type Row={kind:Kind;name:string;detail:string;total:string};
type Ranked={name:string;total:number;share:number;rank:number};
type Detail={detail:string;total:number;share:number};
type MatrixRow={name:string;total:number;values:Record<string,number>};
const normalize=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
@Component({selector:'app-financiers',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatTableModule,MatSortModule,MatPaginatorModule,MatProgressBarModule,MatIconModule],templateUrl:'./financiers.html',styleUrl:'./financiers.css'})
export class Financiers implements OnChanges,OnDestroy{
 @Input() cutId=''; @Input() view:'profile'|'matrix'='profile';
 private http=inject(HttpClient); private seq=0;
 busy=false;error='';rows:Row[]=[];kind:Kind='subcobertura';selected='';search='';detailSearch='';
 allRanking:Ranked[]=[];rankRows:Ranked[]=[];details:Detail[]=[];products:Detail[]=[];subcoverages:Detail[]=[];
 universe=0;selectedTotal=0;productTotal=0;subcoverageTotal=0;detailOptions:string[]=[];chosen:string[]=[];matrix:MatrixRow[]=[];
 rankPage=0;rankSize=10;matrixPage=0;matrixSize=25;matrixSort:Sort={active:'total',direction:'desc'};
 rankCols=['rank','name','total','share'];detailCols=['detail','total','share'];
 get rankPageRows(){return this.rankRows.slice(this.rankPage*this.rankSize,(this.rankPage+1)*this.rankSize);}
 get matrixPageRows(){return this.matrix.slice(this.matrixPage*this.matrixSize,(this.matrixPage+1)*this.matrixSize);}
 get matrixCols(){return ['name',...this.chosen.map((_,i)=>'c'+i),'total'];}
 get filteredDetails(){return this.details.filter(d=>normalize(d.detail).includes(normalize(this.detailSearch)));}
 get topThree(){return this.details.slice(0,3).reduce((a,b)=>a+b.share,0);}
 get selectedRank(){return this.allRanking.find(r=>r.name===this.selected);}
 percent(a:number,b:number){return b>0?a/b*100:0;}
 ngOnChanges(){void this.load();}
 ngOnDestroy(){this.seq++;}
 async load(){
  const seq=++this.seq;this.rows=[];this.error='';this.selected='';this.search='';this.detailSearch='';this.rebuild(true);
  if(!this.cutId){this.busy=false;return;}this.busy=true;
  try{const x=await firstValueFrom(this.http.get<{rows:Row[]}>('/api/market/'+this.cutId+'/financiers'));if(seq!==this.seq)return;this.rows=x.rows;this.rebuild(true);}
  catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo consultar los financiadores.';}
  finally{if(seq===this.seq)this.busy=false;}
 }
 changeKind(){this.detailSearch='';this.matrixSort={active:'total',direction:'desc'};this.rebuild(true);}
 rebuild(resetColumns=false){
  const r=this.rows.filter(x=>x.kind===this.kind),m=new Map<string,number>(),opts=new Map<string,number>();
  for(const x of r){const n=Number(x.total);m.set(x.name,(m.get(x.name)??0)+n);opts.set(x.detail,(opts.get(x.detail)??0)+n);}
  this.universe=[...m.values()].reduce((a,b)=>a+b,0);
  this.allRanking=[...m].map(([name,total])=>({name,total,share:this.percent(total,this.universe),rank:0})).sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,'es')).map((x,i)=>({...x,rank:i+1}));
  if(!m.has(this.selected))this.selected=this.allRanking[0]?.name??'';
  this.detailOptions=[...opts].sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
  if(resetColumns){
   const exact=['consulta ambulatoria','chequeo odontologico','emergencia medica'];
   const preferred=this.kind==='subcobertura'?[...new Set([...exact.flatMap(label=>this.detailOptions.filter(x=>normalize(x)===label)),...this.detailOptions.filter(x=>/consulta ambulatoria|chequeo|emergencia medica/.test(normalize(x)))])].slice(0,5):[];
   this.chosen=preferred.length?preferred:this.detailOptions.slice(0,5);
  }
  this.rankPage=0;this.matrixPage=0;this.filter();this.profile();
 }
 filter(){const q=normalize(this.search);this.rankRows=this.allRanking.filter(x=>normalize(x.name).includes(q));this.rankPage=0;if(!this.rankRows.some(r=>r.name===this.selected)){this.selected=this.rankRows[0]?.name??'';this.detailSearch='';this.profile();}this.buildMatrix();}
 choose(name:string){this.selected=name;this.detailSearch='';this.profile();}
 profile(){
  const get=(kind:Kind):Detail[]=>{const rr=this.rows.filter(x=>x.kind===kind&&x.name===this.selected),t=rr.reduce((a,b)=>a+Number(b.total),0);return rr.map(x=>({detail:x.detail,total:Number(x.total),share:this.percent(Number(x.total),t)})).sort((a,b)=>b.total-a.total||a.detail.localeCompare(b.detail,'es'));};
  this.products=get('producto');this.subcoverages=get('subcobertura');
  this.productTotal=this.products.reduce((a,b)=>a+b.total,0);this.subcoverageTotal=this.subcoverages.reduce((a,b)=>a+b.total,0);
  this.details=this.kind==='producto'?this.products:this.subcoverages;
  this.selectedTotal=this.kind==='producto'?this.productTotal:this.subcoverageTotal;
 }
 buildMatrix(){
  const byName=new Map<string,MatrixRow>(this.rankRows.map(r=>[r.name,{name:r.name,total:r.total,values:Object.create(null) as Record<string,number>}]));
  for(const r of this.rows){if(r.kind!==this.kind||!this.chosen.includes(r.detail))continue;const x=byName.get(r.name);if(x)x.values[r.detail]=Number(r.total);}
  this.matrix=[...byName.values()];this.sortMatrix(this.matrixSort);
 }
 sortMatrix(sort:Sort){
  this.matrixSort=sort;const dir=sort.direction==='asc'?1:-1,active=sort.direction?sort.active:'total';
  const column=active.startsWith('c')?this.chosen[Number(active.slice(1))]:undefined;
  this.matrix.sort((a,b)=>{if(active==='name')return dir*a.name.localeCompare(b.name,'es');const x=column?a.values[column]:a.total,y=column?b.values[column]:b.total;if(x===undefined)return y===undefined?a.name.localeCompare(b.name,'es'):1;if(y===undefined)return -1;return dir*(x-y)||a.name.localeCompare(b.name,'es');});this.matrixPage=0;
 }
 changeColumns(){this.matrixSort={active:'total',direction:'desc'};this.buildMatrix();}
 rankPaginate(e:PageEvent){this.rankPage=e.pageIndex;this.rankSize=e.pageSize;}
 matrixPaginate(e:PageEvent){this.matrixPage=e.pageIndex;this.matrixSize=e.pageSize;}
 download(){
  const lines:unknown[][]=this.view==='matrix'?[['IAFAS',...this.chosen,'Total del reporte'],...this.matrix.map(r=>[r.name,...this.chosen.map(c=>r.values[c]??''),r.total])]:[['IAFAS','Tipo de reporte','Clasificación','Acreditaciones','Participación %'],...this.filteredDetails.map(d=>[this.selected,this.kind,d.detail,d.total,d.share.toFixed(2)])];
  const quote=(v:unknown)=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';
  const url=URL.createObjectURL(new Blob(['\uFEFF',lines.map(r=>r.map(quote).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='iafas-'+this.kind+'-'+this.cutId+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
}