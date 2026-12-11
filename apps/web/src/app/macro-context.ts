import {Component,OnDestroy,effect,inject,input} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatIconModule} from '@angular/material/icon';
import {NgxEchartsDirective,provideEchartsCore} from 'ngx-echarts';
import type {EChartsCoreOption} from 'echarts/core';
import {echarts,token} from './charts';
import {monthLabel,displayDate} from './date-format';
import {ErrorNotice} from './error-notice';
import {UrlState} from './url-state';

type Series={code:string;label:string;unit:string;topic:string;bcrp_name:string|null;last_fetch_at:string|null;last_error:string|null;last_period:string|null;values:{period:string;value:number}[]};
type Tile=Series&{current:{period:string;value:number}|null;yoy:number|null;yoyLabel:string;lagged:boolean;inRange:{period:string;value:number}[];chart:EChartsCoreOption};
const shift=(p:string,m:number)=>{const [y,mo]=p.split('-').map(Number),d=new Date(Date.UTC(y,mo-1+m,1));return d.toISOString().slice(0,7);};

/** Contexto económico del BCRP para el rango global: último valor, variación anual y evolución mensual de cada serie. */
@Component({selector:'app-macro-context',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatIconModule,NgxEchartsDirective,ErrorNotice],providers:[provideEchartsCore({echarts})],templateUrl:'./macro-context.html',styleUrls:['./market.css','./production-analysis.css']})
export class MacroContext implements OnDestroy{
 private http=inject(HttpClient);private url=inject(UrlState);private seq=0;
 from=input.required<string>();to=input.required<string>();
 /** En Centro de datos: muestra todas las series (también sin dato) y los controles de administración. */
 manage=input(false);
 month=monthLabel;
 tiles:Tile[]=[];admin=false;busy=false;error='';notice='';updated='';
 add={code:'',label:'',unit:''};adding=false;
 constructor(){effect(()=>{const f=this.from(),t=this.to();if(f&&t)void this.load(f,t);});}
 ngOnDestroy(){this.seq++;}
 /** En Inicio solo se muestran las series con valor; las demás se administran en Centro de datos. */
 get visible(){return this.manage()?this.tiles:this.tiles.filter(t=>t.current);}
 get hidden(){return this.tiles.length-this.visible.length;}
 follow(e:MouseEvent,href:string){this.url.follow(e,href);}
 async load(from=this.from(),to=this.to()){const seq=++this.seq;this.busy=true;this.error='';
  try{const r=await firstValueFrom(this.http.get<{admin:boolean;series:Series[]}>('/api/macro',{params:new HttpParams().set('from',from).set('to',to)}));
   if(seq!==this.seq)return;this.admin=r.admin;this.tiles=r.series.map(s=>this.tile(s,from,to));
   const last=r.series.map(s=>s.last_fetch_at).filter(Boolean).sort().at(-1);this.updated=last?displayDate(last.slice(0,10)):'';}
  catch(e:any){if(seq===this.seq)this.error=e.error?.message??'No se pudo consultar el contexto económico.';}
  finally{if(seq===this.seq)this.busy=false;}}
 /** Valor al cierre del rango (o el último publicado si el BCRP aún no llega a ese mes) y su variación frente a 12 meses antes. */
 private tile(s:Series,from:string,to:string):Tile{
  const byP=new Map(s.values.map(v=>[v.period,v.value])),upTo=s.values.filter(v=>v.period<=to),current=upTo.at(-1)??null;
  const prev=current?byP.get(shift(current.period,-12)):undefined,pct=s.unit.includes('%');
  const yoy=current&&prev!==undefined?(pct?current.value-prev:prev?100*(current.value/prev-1):null):null;
  const inRange=s.values.filter(v=>v.period>=from&&v.period<=to);
  // Eje de meses completo: un mes sin dato queda como hueco, no como cero.
  const axis:string[]=[];for(let p=from;p<=to;p=shift(p,1))axis.push(p);
  const color=token('--mat-sys-primary','#006a60');
  const chart:EChartsCoreOption={animation:false,grid:{left:4,right:4,top:6,bottom:4,containLabel:false},
   tooltip:{trigger:'axis',valueFormatter:(v:number)=>v==null?'—':v.toLocaleString('es-PE',{maximumFractionDigits:2})},
   xAxis:{type:'category',data:axis.map(monthLabel),show:false},yAxis:{type:'value',scale:true,show:false},
   series:[{type:'line',data:axis.map(p=>byP.get(p)??null),connectNulls:false,showSymbol:axis.length<=2,lineStyle:{color,width:2},itemStyle:{color}}]};
  return {...s,current,yoy,yoyLabel:pct?'pp vs. 12 meses antes':'% vs. 12 meses antes',lagged:!!current&&current.period<to,inRange,chart};
 }
 async sync(){this.busy=true;this.notice='';this.error='';
  try{const r=await firstValueFrom(this.http.post<{results:{code:string;ok:boolean;error?:string}[]}>('/api/macro/sync',{}));
   const bad=r.results.filter(x=>!x.ok);this.notice=bad.length?`${bad.length} serie(s) con error: ${bad.map(b=>b.code+' ('+b.error+')').join('; ')}`:'Series del BCRP actualizadas.';await this.load();}
  catch(e:any){this.error=e.error?.message??'No se pudo actualizar desde el BCRP.';this.busy=false;}}
 async addSeries(){this.adding=true;this.notice='';this.error='';
  try{const r=await firstValueFrom(this.http.post<{code:string;bcrp_name:string;values:number}>('/api/macro/series',{code:this.add.code,label:this.add.label,unit:this.add.unit}));
   this.notice=`${r.code} agregada: «${r.bcrp_name}», ${r.values} meses.`;this.add={code:'',label:'',unit:''};await this.load();}
  catch(e:any){this.error=e.error?.message??'No se pudo agregar la serie.';}finally{this.adding=false;}}
 async remove(code:string){this.busy=true;
  try{await firstValueFrom(this.http.post(`/api/macro/series/${encodeURIComponent(code)}/desactivar`,{}));await this.load();}
  catch(e:any){this.error=e.error?.message??'No se pudo quitar la serie.';this.busy=false;}}
}
