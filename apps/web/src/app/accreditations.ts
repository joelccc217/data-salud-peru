import {displayDate,monthLabel,parseDate} from './date-format';
import {Component, Input, OnInit, inject} from '@angular/core';
import {HttpClient, HttpParams} from '@angular/common/http';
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
import {MatPaginatorModule,PageEvent} from '@angular/material/paginator';
import {MatSortModule,Sort} from '@angular/material/sort';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatTabsModule} from '@angular/material/tabs';
import {MatIconModule} from '@angular/material/icon';
type Summary={kind:string;filename:string;rows:number;total:number;declared:number|null};
type Snapshot={id:string;region:string;province:string;district:string;year:number;filters:Record<string,string>;data_as_of:string;created_at:string;summaries:Summary[];warnings:string[]};
type Payload={scope:{region:string;province:string;district:string;year:number};filters:Record<string,string>;dataAsOf:string;files:{name:string;content:string}[]};
type Preview={summaries:Summary[];warnings:string[];fingerprint:string;duplicate:boolean};
const filterFields:{key:string;label:string;options?:string[]}[]=[
 {key:'genero',label:'Género',options:['FEMENINO','MASCULINO']},{key:'ambito',label:'Ámbito',options:['PRIVADOS','PUBLICOS']},
 {key:'institucion',label:'Institución'},{key:'iafas',label:'IAFAS'},{key:'transaccion',label:'Transacción'},
 {key:'nivel',label:'Nivel'},{key:'categoria',label:'Categoría'},{key:'unidad_ejecutora',label:'Unidad ejecutora'}];
const MAX_FILE_MB=15;
type Fact=Record<string,string|number|null>;
const reports:Record<string,{label:string;columns:string[]}>={
 mensual:{label:'IPRESS por mes',columns:['codigo','ipress','ambito','periodo','acreditaciones','acreditados']},
 diaria:{label:'IPRESS por día',columns:['codigo','ipress','ambito','categoria','region','provincia','distrito','fecha','acreditaciones']},
 transaccion:{label:'Sistema de transacción',columns:['codigo','ipress','ambito','transaccion','periodo','acreditaciones']},
 producto:{label:'IAFAS y productos',columns:['codigo_iafas','iafas','producto','acreditaciones']},
 subcobertura:{label:'IAFAS y subcoberturas',columns:['codigo_iafas','iafas','subcobertura','acreditaciones']},
 autoridad:{label:'Autoridad sanitaria',columns:['autoridad','ipress','acreditaciones','acreditados']},
 ejecutora:{label:'Unidad ejecutora',columns:['codigo','region','ejecutora','ipress','acreditaciones','acreditados']},
 nivel:{label:'Nivel de establecimiento',columns:['region','nivel','acreditaciones','acreditados']},
 region:{label:'Resumen regional',columns:['region','periodo','acreditaciones']}
};
@Component({selector:'app-accreditations',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatCheckboxModule,MatTableModule,MatPaginatorModule,MatSortModule,MatProgressBarModule,MatTabsModule,MatIconModule],templateUrl:'./accreditations.html'})
export class Accreditations implements OnInit {
 date=displayDate;month=monthLabel;
 @Input() admin=false;
 @Input() uploadOnly=false;
 private http=inject(HttpClient);
 reports=reports; reportKeys=Object.keys(reports);
 labels:Record<string,string>={codigo:'Código IPRESS',ipress:'IPRESS',ambito:'Ámbito',periodo:'Mes',fecha:'Fecha',categoria:'Categoría',region:'Región',provincia:'Provincia',distrito:'Distrito',transaccion:'Transacción',nivel:'Nivel',autoridad:'Autoridad sanitaria',ejecutora:'Unidad ejecutora',codigo_iafas:'Código IAFAS',iafas:'IAFAS',producto:'Producto',subcobertura:'Subcobertura',acreditaciones:'Acreditaciones',acreditados:'Acreditados'};
 region='LORETO';province='MAYNAS';district='';year=new Date().getFullYear();asOf=displayDate(new Date(Date.now()-5*3600000).toISOString().slice(0,10));
 filterFields=filterFields;filters:Record<string,string>={};
 filterText(f:Record<string,string>|undefined){const e=Object.entries(f??{});return e.length?e.map(([k,v])=>(filterFields.find(x=>x.key===k)?.label??k)+': '+v).join(', '):'Sin filtros';}
 files:File[]=[]; preview:Preview|null=null; payload:Payload|null=null;confirmed=false;
 snapshots:Snapshot[]=[];selected='';kind='mensual';search='';period='';privateOnly=true;
 rows:Fact[]=[];count=0;total='0';page=0;size=25;sort='acreditaciones';direction='desc';
 busy=false;loading=false;message='';error='';queryError='';request=0;
 get snapshot(){return this.snapshots.find(s=>s.id===this.selected);}
 get columns(){return reports[this.kind].columns;}
 get canPrivate(){return ['mensual','diaria','transaccion'].includes(this.kind);}
 get canPeriod(){return ['mensual','diaria','transaccion','region'].includes(this.kind);}
 async ngOnInit(){await this.reload();}
 invalidate(){this.preview=null;this.payload=null;this.confirmed=false;this.message='';this.error='';}
 choose(event:Event){this.invalidate();this.files=Array.from((event.target as HTMLInputElement).files??[]);}
 private async encode(file:File):Promise<string>{return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});}
 async inspect(){
  this.invalidate();this.busy=true;
  try{
   if(this.files.length!==9)throw new Error('Selecciona exactamente nueve Excel.');
   if(this.files.some(f=>f.size>MAX_FILE_MB*1048576))throw new Error('Cada archivo debe pesar como máximo '+MAX_FILE_MB+' MB.');
   const dataAsOf=parseDate(this.asOf);if(!dataAsOf)throw new Error('Usa DD-MM-AAAA en la fecha de corte.');
   const filters=Object.fromEntries(Object.entries(this.filters).filter(([,v])=>v&&v.trim()));
   const payload={scope:{region:this.region,province:this.province,district:this.district,year:Number(this.year)},filters,dataAsOf,files:await Promise.all(this.files.map(async f=>({name:f.name,content:await this.encode(f)})))};
   this.preview=await firstValueFrom(this.http.post<Preview>('/api/acreditaciones/preview',payload));this.payload=payload;
  }catch(e:any){this.error=e.error?.message??e.message??'No se pudo leer la carga.';}finally{this.busy=false;}
 }
 async save(){
  if(!this.preview||!this.payload||!this.confirmed||this.preview.duplicate)return;
  this.busy=true;this.error='';
  try{const result=await firstValueFrom(this.http.post<{id:string}>('/api/acreditaciones/import',{...this.payload,fingerprint:this.preview.fingerprint}));this.invalidate();this.files=[];this.message='Importación confirmada. Los archivos originales se conservaron.';await this.reload(result.id);}
  catch(e:any){this.error=e.error?.message??'No se pudo guardar la carga.';}finally{this.busy=false;}
 }
 async reload(id?:string){try{this.snapshots=await firstValueFrom(this.http.get<Snapshot[]>('/api/acreditaciones/imports'));this.selected=id??this.snapshots[0]?.id??'';this.page=0;await this.query();}catch(e:any){this.queryError=e.error?.message??'No se pudo consultar el historial.';}}
 changeReport(){this.period='';this.sort='acreditaciones';this.direction='desc';this.page=0;void this.query();}
 apply(){this.page=0;void this.query();}
 paginate(e:PageEvent){this.page=e.pageIndex;this.size=e.pageSize;void this.query();}
 changeSort(e:Sort){this.sort=e.direction?e.active:'acreditaciones';this.direction=e.direction||'desc';this.apply();}
 async query(){
  const seq=++this.request;this.queryError='';this.rows=[];this.count=0;this.total='0';
  if(!this.selected){this.loading=false;return;}if(this.canPeriod&&this.period&&!/^(0[1-9]|1[0-2])-\d{4}$/.test(this.period)){this.loading=false;this.queryError='Usa MM-AAAA para el filtro mensual.';return;}this.loading=true;
  const params=new HttpParams().set('kind',this.kind).set('search',this.search).set('private',String(this.canPrivate&&this.privateOnly)).set('period',this.canPeriod&&/^\d{2}-\d{4}$/.test(this.period)?this.period.slice(3)+'-'+this.period.slice(0,2):'').set('page',this.page).set('size',this.size).set('sort',this.sort).set('direction',this.direction);
  try{const result=await firstValueFrom(this.http.get<{rows:Fact[];count:number;total:string}>('/api/acreditaciones/imports/'+this.selected+'/facts',{params}));if(seq===this.request){this.rows=result.rows;this.count=result.count;this.total=result.total;}}
  catch(e:any){if(seq===this.request)this.queryError=e.error?.message??'No se pudo consultar el reporte.';}finally{if(seq===this.request)this.loading=false;}
 }
}