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
import {monthLabel} from './date-format';
import {UrlState} from './url-state';
import {GlobalFilters} from './filters';
import {services} from './production-analysis';
import {ErrorNotice} from './error-notice';
import {MacroContext} from './macro-context';

type Kind=typeof services[number]['kind'];
type Panorama={totals:{kind:Kind;sector:string;total:string;ipress:number}[];status:{kind:Kind;sector:string;status:string;ipress:number}[];periods:{kind:Kind;periods:string[]}[]};
type Beds={sector:string;ipress:number;camas:number|null;ocupacion:number|null;permanencia:number|null;egresos:number|null};
type Indicators={beds:Beds[];coverage:{sector:string;ipress:number;consultas:string;acreditaciones:string}[];accreditation:{total:string;ipress:number;months:number}};
/** Ocupación objetivo para estimar camas necesarias; referencia habitual de gestión hospitalaria. */
export const TARGET_OCCUPANCY=85;

/** Inicio: indicadores clave de la región, rango y sector globales; cada cifra enlaza a su vista de detalle ya filtrada. */
@Component({selector:'app-home-summary',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatSelectModule,MatTableModule,MatProgressBarModule,MatIconModule,ErrorNotice,MacroContext],templateUrl:'./home-summary.html',styleUrls:['./market.css','./production-analysis.css','./ipress-profile.css']})
export class HomeSummary implements OnInit,OnDestroy{
 private http=inject(HttpClient);private url=inject(UrlState);filters=inject(GlobalFilters);private seq=0;private alive=true;
 month=monthLabel;target=TARGET_OCCUPANCY;
 regions:{code:string;name:string}[]=[];periodsByRegion=new Map<string,string[]>();region='';from='';to='';sector='PRIVADO';sectors:string[]=[];
 busy=false;error='';ready=false;empty=false;
 tiles:{kind:Kind;label:string;unit:string;value:number|null;share:number|null;reported:number;listed:number}[]=[];
 accreditation:Indicators['accreditation']|null=null;
 coverageRows:{sector:string;ipress:number;consultas:number;acreditaciones:number;ratio:number}[]=[];
 bedRows:(Beds&{needed:number|null;gap:number|null})[]=[];
 topIpress:{code:string;name:string;distrito:string;value:number|null;acreditaciones:number|null}[]=[];topKind:Kind='B1';
 topDx:{code:string;name:string;total:number}[]=[];
 coverageCols=['sector','ipress','consultas','acreditaciones','ratio'];bedCols=['sector','camas','ocupacion','needed','gap'];
 get periods(){return this.periodsByRegion.get(this.region)??[];}
 get applied(){return this.from===this.to?this.month(this.from):this.month(this.from)+' – '+this.month(this.to);}
 get scope(){return (this.sector?this.sectorName(this.sector):'Todos los sectores')+' · '+(this.regions.find(r=>r.code===this.region)?.name??'');}
 sectorName(s:string){return s==='PRIVADO'?'Privado':s.charAt(0)+s.slice(1).toLowerCase();}
 /** Enlaces a las vistas de detalle con los filtros vigentes. */
 production(k:Kind){return '/produccion?'+this.filters.query({servicio:k,fin:null});}
 ficha(code:string){return this.filters.ipressHref(code);}
 morbidity(dx:string){return '/morbilidad?'+this.filters.query({dx,fin:null});}
 market(){return '/mercado?'+this.filters.query();}
 follow(e:MouseEvent,href:string){this.url.follow(e,href);}

 async ngOnInit(){this.busy=true;this.error='';
  try{const imps=(await firstValueFrom(this.http.get<{period:string;region_code:string;region:string;active:boolean}[]>('/api/produccion/imports'))).filter(i=>i.active);if(!this.alive)return;
   for(const i of imps){const ps=this.periodsByRegion.get(i.region_code)??[];if(!ps.includes(i.period))ps.push(i.period);this.periodsByRegion.set(i.region_code,ps);}
   for(const ps of this.periodsByRegion.values())ps.sort();
   this.regions=[...new Map(imps.map(i=>[i.region_code,{code:i.region_code,name:i.region}])).values()].sort((a,b)=>a.name.localeCompare(b.name,'es'));
   if(!this.regions.length){this.empty=true;return;}
   const g=this.filters.state();this.region=this.regions.find(r=>r.code===g.region)?.code??this.regions.find(r=>r.code==='16')?.code??this.regions[0].code;
   if(g.sector!==null)this.sector=g.sector;this.fitRange(g.from,g.to);await this.load();}
  catch(e:any){if(this.alive)this.error=e.error?.message??'No se pudo consultar el resumen.';}finally{if(this.alive&&!this.ready)this.busy=false;}}
 ngOnDestroy(){this.alive=false;this.seq++;}
 /** Ajusta el rango a los meses cargados de la región; si ninguno cae dentro, el último mes. */
 private fitRange(a:string,b:string){const ps=this.periods,inside=a&&b?ps.filter(p=>p>=a&&p<=b):[];this.from=inside[0]??ps.at(-1)??'';this.to=inside.at(-1)??ps.at(-1)??'';}
 changeRegion(){this.fitRange(this.from,this.to);void this.load();}
 changeRange(){if(this.from>this.to)[this.from,this.to]=[this.to,this.from];void this.load();}

 async load(){const seq=++this.seq;this.busy=true;this.error='';
  this.filters.set({region:this.region,from:this.from,to:this.to,sector:this.sector});
  const p=new HttpParams().set('region',this.region).set('from',this.from).set('to',this.to);
  try{
   const [pan,ind,cross]=await Promise.all([
    firstValueFrom(this.http.get<Panorama>('/api/produccion/panorama',{params:p})),
    firstValueFrom(this.http.get<Indicators>('/api/indicadores',{params:p})),
    firstValueFrom(this.http.get<{rows:{code:string;name:string;distrito:string;values:Partial<Record<Kind,number>>;acreditaciones:string|null}[]}>('/api/produccion/cruce',{params:p.set('sector',this.sector)}))]);
   if(seq!==this.seq)return;
   const inSector=(s:string)=>!this.sector||s===this.sector;
   this.sectors=[...new Set(pan.totals.map(t=>t.sector).concat(pan.status.map(s=>s.sector)))].sort((a,b)=>a==='PRIVADO'?-1:b==='PRIVADO'?1:a.localeCompare(b,'es'));
   const loaded=services.filter(s=>pan.periods.some(x=>x.kind===s.kind));
   this.tiles=loaded.map(s=>{const t=pan.totals.filter(x=>x.kind===s.kind),regional=t.reduce((a,x)=>a+Number(x.total),0),value=t.filter(x=>inSector(x.sector)).reduce((a,x)=>a+Number(x.total),0);
    const st=pan.status.filter(x=>x.kind===s.kind&&inSector(x.sector));
    return {kind:s.kind,label:s.label,unit:s.unit,value,share:this.sector&&regional?100*value/regional:null,reported:st.filter(x=>x.status==='reporto').reduce((a,x)=>a+x.ipress,0),listed:st.reduce((a,x)=>a+x.ipress,0)};});
   this.accreditation=ind.accreditation;
   this.coverageRows=ind.coverage.map(c=>({sector:c.sector,ipress:c.ipress,consultas:Number(c.consultas),acreditaciones:Number(c.acreditaciones),ratio:Number(c.consultas)/Number(c.acreditaciones)}));
   // Camas necesarias para atender la misma demanda (pacientes-día) con la ocupación objetivo; brecha = necesarias − disponibles.
   this.bedRows=ind.beds.map(b=>{const needed=b.camas!=null&&b.ocupacion!=null?b.camas*b.ocupacion/this.target:null;return {...b,needed,gap:needed===null||b.camas==null?null:needed-b.camas};});
   this.topKind=loaded.find(s=>s.kind==='B1')?.kind??loaded[0]?.kind??'B1';
   this.topIpress=cross.rows.map(r=>({code:r.code,name:r.name,distrito:r.distrito,value:r.values?.[this.topKind]==null?null:Number(r.values[this.topKind]),acreditaciones:r.acreditaciones===null?null:Number(r.acreditaciones)}))
    .filter(r=>r.value!==null).sort((a,b)=>b.value!-a.value!).slice(0,8);
   this.ready=true;this.busy=false;
   this.topDx=[];
   if(loaded.some(s=>s.kind==='B2')){const d=await firstValueFrom(this.http.get<{diagnoses?:{code:string;name:string|null;total:number}[]}>('/api/produccion/resumen',{params:p.set('kind','B2').set('sector',this.sector)}));
    if(seq===this.seq)this.topDx=(d.diagnoses??[]).slice(0,8).map(x=>({code:x.code,name:x.name??'Sin nombre en catálogo',total:x.total}));}
  }catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo consultar el resumen.';}
  finally{if(seq===this.seq)this.busy=false;}}
 get topUnit(){return services.find(s=>s.kind===this.topKind)?.unit??'';}
 get topLabel(){return services.find(s=>s.kind===this.topKind)?.label??'';}
}
