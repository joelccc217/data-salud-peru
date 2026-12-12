import {Component,EventEmitter,Input,OnChanges,Output,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {firstValueFrom} from 'rxjs';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatSelectModule} from '@angular/material/select';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatButtonModule} from '@angular/material/button';
import {GlobalFilters,departments} from './filters';
import {monthLabel} from './date-format';

type Kind={kind:string;label:string;totalLabel:string};
type Cell={kind:string;period:string;region_code:string;total:string;ipress_reported:number;ipress_not_reported:number};
type Coverage={year:number;latest:string|null;years:number[];cells:Cell[]};
/** Estado de un mes para una tabla: cargado, falta (ya publicado por SUSALUD) o aún no publicado (no cuenta en el avance). */
type State='ok'|'miss'|'future';
export type Target={kind:string;period:string;region:string};

const MONTHS=['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
/** SUSALUD publica la producción con unos dos meses de rezago: lo posterior se marca como aún no publicado. */
const LAG=2;
/** Años ofrecidos aunque no tengan cortes: permite empezar a cargar años anteriores (SUSALUD publica desde años atrás). */
const FIRST_YEAR=2020;
function shift(ym:string,n:number){const [y,m]=ym.split('-').map(Number),d=new Date(Date.UTC(y,m-1+n,1));return d.toISOString().slice(0,7);}

/**
 * Matriz de avance de la producción SUSALUD: una fila por tabla (B1…G) y una columna por mes del año elegido,
 * para la región de los filtros globales. Una celda faltante prepara la carga de esa tabla y mes.
 */
@Component({selector:'app-production-coverage',standalone:true,imports:[FormsModule,MatButtonModule,MatFormFieldModule,MatSelectModule,MatIconModule,MatProgressBarModule],templateUrl:'./production-coverage.html'})
export class ProductionCoverage implements OnChanges{
 private http=inject(HttpClient);private filters=inject(GlobalFilters);
 @Input() kinds:Kind[]=[];@Input() defaultRegion='16';@Input() disabled=false;
 @Output() prepare=new EventEmitter<Target>();
 /** Descargar de SUSALUD todos los meses faltantes de la región y año a la vista. */
 @Output() fetchMissing=new EventEmitter<Target[]>();
 readonly regions=Object.entries(departments).map(([code,name])=>({code,name}));
 readonly months=MONTHS;
 year=new Date().getFullYear();years:number[]=[this.year];region='';data:Coverage|null=null;error='';loading=false;
 rows:{kind:Kind;cells:{period:string;state:State;cell?:Cell}[];done:number;due:number;pct:number}[]=[];
 columns:{period:string;done:number;due:number;state:State}[]=[];
 done=0;due=0;pct=0;published='';regionName='';

 ngOnChanges(){if(!this.region)this.region=this.filters.state().region||this.defaultRegion;this.load();}
 setRegion(code:string){this.region=code;this.filters.set({region:code});this.build();}
 async load(){
  this.loading=true;this.error='';
  try{this.data=await firstValueFrom(this.http.get<Coverage>('/api/produccion/cobertura',{params:new HttpParams().set('year',this.year)}));
   const now=new Date().getFullYear();
   this.years=[...new Set([...Array.from({length:now-FIRST_YEAR+1},(_,i)=>now-i),this.year,...this.data.years])].sort((a,b)=>b-a);this.build();}
  catch(e:any){this.error=e.error?.message??'No se pudo consultar el avance de carga';}finally{this.loading=false;}
 }
 private build(){
  const d=this.data;if(!d)return;
  // Último mes publicado: el más reciente cargado (en cualquier región) o, si es posterior, hoy menos el rezago habitual.
  const lagged=shift(new Date().toISOString().slice(0,7),-LAG);this.published=d.latest&&d.latest>lagged?d.latest:lagged;
  this.regionName=departments[this.region]??this.region;
  const periods=MONTHS.map((_,i)=>`${this.year}-${String(i+1).padStart(2,'0')}`);
  const mine=new Map(d.cells.filter(c=>c.region_code===this.region).map(c=>[c.kind+'|'+c.period,c]));
  this.rows=this.kinds.map(kind=>{
   const cells=periods.map(period=>{const cell=mine.get(kind.kind+'|'+period);return {period,cell,state:(cell?'ok':period>this.published?'future':'miss') as State};});
   const done=cells.filter(c=>c.state==='ok').length,due=cells.filter(c=>c.state!=='future').length;
   return {kind,cells,done,due,pct:due?Math.round(100*done/due):0};
  });
  this.columns=periods.map((period,i)=>{const s=this.rows.map(r=>r.cells[i]),done=s.filter(c=>c.state==='ok').length;
   return {period,done,due:s.filter(c=>c.state!=='future').length,state:(period>this.published?'future':done===s.length?'ok':'miss') as State};});
  this.done=this.rows.reduce((a,r)=>a+r.done,0);this.due=this.rows.reduce((a,r)=>a+r.due,0);
  this.pct=this.due?Math.round(100*this.done/this.due):0;
 }
 label(period:string){return monthLabel(period);}
 title(r:{kind:Kind},c:{period:string;state:State;cell?:Cell}){
  const base=`${r.kind.kind} · ${monthLabel(c.period)} · ${this.regionName}: `;
  if(c.cell)return base+`cargado, ${Number(c.cell.total).toLocaleString('es-PE')} ${r.kind.totalLabel.toLowerCase()}, IPRESS con dato ${c.cell.ipress_reported} / sin dato ${c.cell.ipress_not_reported}`;
  return base+(c.state==='miss'?'falta cargar. Clic para descargarlo de SUSALUD':'aún no publicado por SUSALUD');
 }
 pick(kind:string,period:string){this.prepare.emit({kind,period,region:this.region});}
 missing():Target[]{return this.rows.flatMap(r=>r.cells.filter(c=>c.state==='miss').map(c=>({kind:r.kind.kind,period:c.period,region:this.region})));}
}
