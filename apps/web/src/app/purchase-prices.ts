import {Component,OnInit,inject,input} from '@angular/core';
import {HttpClient,HttpParams,HttpHeaders} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe,DatePipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatIconModule} from '@angular/material/icon';
import {ErrorNotice} from './error-notice';
import {displayDate,monthLabel} from './date-format';
import {clearHttpCache} from './http-cache';

type Gap={soles:number;pct:number}|null;
type Kairos={key:string;product:string;laboratory:string|null;molecule:string|null;action:string|null;otc:boolean;presentation:string|null;pvf:number|null;pps:number|null;shown_on:string|null;alert:string|null;captured_on:string};
type Item={supplier:string;code:string;product:string;line:string|null;molecule:string|null;category:string|null;masterpack:number|null;prescription:boolean|null;min_expiry:string|null;captured_on:string;
 price:number|null;cash_price:number|null;list_price:number|null;listDiscount:Gap;cashSaving:Gap;tier:{desde:number;precio:number;ahorro:Gap}|null;
 bonus:{requerida:number;bonificada:number;costo:number|null;ahorro:Gap}|null;change:{prev:number;prev_on:string;soles:number;pct:number|null}|null;
 kairos:{key:string;product:string;laboratory:string|null;presentation:string|null;pvf:number|null;pps:number|null;shown_on:string|null}|null;vsPvf:Gap;vsPps:Gap;candidates:string[];alert:string|null};
type Data={suppliers:{code:string;name:string;last_on:string|null;lists:number}[];kairos:Kairos[];items:Item[];files:{id:string;filename:string;loaded_by:string;loaded_at:string;bytes:number;lists:{source:string;supplier:string|null;captured_on:string;records:number}[]}[]};
type Focus='todos'|'vinculados'|'sin-vinculo'|'bonificacion'|'cambio';

/** Precios de compra por proveedor frente a la referencia Kairos: cuánto se ahorra frente al PVF y qué margen deja frente al PPS, en soles y %. */
@Component({selector:'app-purchase-prices',standalone:true,imports:[FormsModule,DecimalPipe,DatePipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatProgressBarModule,MatIconModule,ErrorNotice],
 templateUrl:'./purchase-prices.html',styleUrls:['./market.css','./production-analysis.css','./ipress-profile.css','./purchase-prices.css']})
export class PurchasePrices implements OnInit{
 admin=input(false);
 private http=inject(HttpClient);
 date=displayDate;
 data:Data|null=null;busy=false;error='';message='';
 supplier='';query='';focus:Focus='todos';
 file:File|null=null;pv:any=null;
 kmap=new Map<string,Kairos>();
 ngOnInit(){void this.load();}
 expiry(m:string|null){return m?monthLabel(m):'—';}
 supplierName(code:string){return this.data?.suppliers.find(s=>s.code===code)?.name??code;}
 private match(text:(string|null)[]){const q=this.query.trim().toLowerCase();return !q||text.some(t=>t?.toLowerCase().includes(q));}
 get items(){
  const f=this.focus;
  return (this.data?.items??[]).filter(i=>(!this.supplier||i.supplier===this.supplier)&&this.match([i.product,i.code,i.molecule,i.line,i.kairos?.product??null])
   &&(f==='todos'||(f==='vinculados'&&!!i.kairos)||(f==='sin-vinculo'&&!i.kairos)||(f==='bonificacion'&&!!i.bonus)||(f==='cambio'&&!!i.change?.soles)));
 }
 get kairos(){return (this.data?.kairos??[]).filter(k=>this.match([k.product,k.laboratory,k.molecule,k.presentation]));}
 /** Indicadores sobre los productos del proveedor elegido; promedios por presentación, siempre con cuántas entran. */
 get kpis(){
  const all=(this.data?.items??[]).filter(i=>!this.supplier||i.supplier===this.supplier);
  const avg=(xs:Gap[])=>{const v=xs.filter((x):x is {soles:number;pct:number}=>!!x);return {n:v.length,soles:v.length?v.reduce((a,x)=>a+x.soles,0)/v.length:null,pct:v.length?v.reduce((a,x)=>a+x.pct,0)/v.length:null};};
  const linked=all.filter(i=>i.kairos),changed=all.filter(i=>i.change?.soles);
  return {total:all.length,linked:linked.length,pvf:avg(all.map(i=>i.vsPvf)),pps:avg(all.map(i=>i.vsPps)),bonus:avg(all.map(i=>i.bonus?.ahorro??null)),
   up:changed.filter(i=>i.change!.soles>0).length,down:changed.filter(i=>i.change!.soles<0).length,changed:changed.length,
   last:all.reduce((a,i)=>i.captured_on>a?i.captured_on:a,'')};
 }
 linkedTo(key:string){return (this.data?.items??[]).filter(i=>i.kairos?.key===key).map(i=>this.supplierName(i.supplier)+' '+i.code);}
 candidates(i:Item){return i.candidates.map(k=>this.kmap.get(k)).filter((k):k is Kairos=>!!k);}
 others(i:Item){const s=new Set(i.candidates);return (this.data?.kairos??[]).filter(k=>!s.has(k.key));}
 kLabel(k:Kairos){return [k.product,k.presentation,k.laboratory].filter(Boolean).join(' · ');}
 setFocus(f:Focus){this.focus=this.focus===f?'todos':f;}

 private async run(fn:()=>Promise<void>){if(this.busy)return;this.busy=true;this.error='';try{await fn();}catch(e:any){this.error=e.error?.message??e.message??'No se pudo completar la operación';}finally{this.busy=false;}}
 load(){return this.run(async()=>{this.data=await firstValueFrom(this.http.get<Data>('/api/precios'));this.kmap=new Map(this.data.kairos.map(k=>[k.key,k]));});}
 private async refresh(){clearHttpCache();this.data=await firstValueFrom(this.http.get<Data>('/api/precios'));this.kmap=new Map(this.data.kairos.map(k=>[k.key,k]));}

 choose(e:Event){this.file=(e.target as HTMLInputElement).files?.[0]??null;this.pv=null;this.message='';if(this.file)void this.preview();}
 private upload(action:string,params:HttpParams){return firstValueFrom(this.http.post<any>('/api/precios/'+action,this.file,{params,headers:new HttpHeaders({'Content-Type':'application/octet-stream'})}));}
 preview(){if(!this.file)return;return this.run(async()=>{if(this.file!.size>8*1048576)throw new Error('Máximo 8 MB');this.pv=await this.upload('preview',new HttpParams().set('filename',this.file!.name));});}
 confirm(){if(!this.file||!this.pv)return;return this.run(async()=>{
  const r=await this.upload('import',new HttpParams().set('filename',this.file!.name).set('fingerprint',this.pv.fingerprint));
  this.message=['Carga confirmada',r.kairos?r.kairos+' presentaciones Kairos':'',...r.suppliers.map((s:any)=>s.records+' productos de '+this.supplierName(s.code))].filter(Boolean).join(' · ')+'.';
  this.pv=null;this.file=null;await this.refresh();});}
 remove(id:string,name:string){if(!confirm('¿Eliminar la carga '+name+'? Los precios vuelven a los de la carga anterior.'))return;return this.run(async()=>{await firstValueFrom(this.http.post('/api/precios/archivos/'+id+'/eliminar',{}));await this.refresh();});}
 link(i:Item,key:string|null){return this.run(async()=>{await firstValueFrom(this.http.post('/api/precios/vinculo',{proveedor:i.supplier,codigo:i.code,kairos:key}));await this.refresh();});}
}
