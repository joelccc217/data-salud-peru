import {Component,ElementRef,OnInit,ViewChild,computed,effect,inject,signal,untracked} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DatePipe,DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatTableModule} from '@angular/material/table';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatExpansionModule} from '@angular/material/expansion';
import {monthLabel} from './date-format';
import {MatIconModule} from '@angular/material/icon';
import {ProductionCoverage,type Target} from './production-coverage';
import {ProductionUploads,type Upload} from './production-uploads';
type Config={departments:{code:string;name:string}[];defaultRegions:string[];kinds:{kind:string;label:string;totalLabel:string}[];maxBytes:number};
@Component({selector:'app-production-import',standalone:true,imports:[FormsModule,DatePipe,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatTableModule,MatProgressBarModule,MatExpansionModule,MatIconModule,ProductionCoverage],templateUrl:'./production-import.html'})
export class ProductionImport implements OnInit{
 private http=inject(HttpClient);readonly uploads=inject(ProductionUploads);
 config:Config|null=null;regions:string[]=['16'];kind='';history:any[]=[];
 @ViewChild('coverage') coverage?:ProductionCoverage;@ViewChild('inputFile') inputFile?:ElementRef<HTMLInputElement>;@ViewChild('form',{read:ElementRef}) form?:ElementRef<HTMLElement>;
 target:Target|null=null;
 busy=false;error='';note='';links='';deactivating='';reason='';monthLabel=monthLabel;dragging=false;
 /** Archivo cuyo detalle se muestra: el elegido o, si hay uno solo, ese. */
 readonly selectedId=signal<number|null>(null);
 readonly selected=computed(()=>{const l=this.uploads.items();return l.find(i=>i.id===this.selectedId())??(l.length===1?l[0]:undefined);});
 readonly counts=computed(()=>{const l=this.uploads.items();return {total:l.length,done:l.filter(i=>i.status==='done').length,ready:l.filter(i=>i.status==='ready').length};});
 regionCols=['region','ipress','status','facts','total'];queueCols=['file','detected','total','state','actions'];cols=['period','kind','region','total','ipress','file','date','active','actions'];
 constructor(){
  // Cada corte importado (aunque el usuario haya ido a otra pantalla y vuelto) refresca matriz e historial sin F5.
  effect(()=>{const v=this.uploads.version();if(!v||!this.config)return;untracked(()=>{const y=this.uploads.lastYear();if(y&&this.coverage&&this.coverage.year!==y)this.coverage.year=y;this.loadHistory();});});
 }
 async ngOnInit(){try{this.config=await firstValueFrom(this.http.get<Config>('/api/produccion/config'));this.regions=this.config.defaultRegions;await this.loadHistory();}catch(e:any){this.error=e.error?.message??'No se pudo consultar la configuración';}}
 get allRegions(){return !!this.config&&this.regions.length===this.config.departments.length;}
 kindLabel(k:string){return this.config?.kinds.find(x=>x.kind===k)?.label??'';}
 totalLabel(k:string){return this.config?.kinds.find(x=>x.kind===k)?.totalLabel??'';}
 regionNames(codes:string[]){return codes.map(c=>this.config?.departments.find(d=>d.code===c)?.name??c).join(', ');}
 // Elegir o soltar archivos ya los previsualiza (uno o varios): no hay botón intermedio.
 choose(e:Event){const i=e.target as HTMLInputElement;this.add([...i.files??[]]);i.value='';}
 drop(e:DragEvent){e.preventDefault();this.dragging=false;this.add([...e.dataTransfer?.files??[]]);}
 private add(files:File[]){
  if(!files.length)return;if(!this.regions.length){this.error='Elige al menos una región';return;}this.error='';
  const t=this.target;this.uploads.add(files,this.regions,this.kind,t?{kind:t.kind,period:t.period}:undefined);
  this.target=null;this.selectedId.set(null);
 }
 /**
  * Celda faltante de la matriz: si se conoce el nombre del archivo en SUSALUD, el servidor lo descarga en el mismo clic;
  * si no, abre el selector de archivo con tipo, región y mes ya fijados.
  */
 async prepare(t:Target){
  this.error='';
  const pick=()=>{this.target=t;this.kind=t.kind;this.regions=[t.region];this.form?.nativeElement.scrollIntoView({behavior:'smooth',block:'start'});const i=this.inputFile?.nativeElement;if(i){i.value='';i.click();}};
  try{if(await this.fetch([t]))return;}catch{}
  pick();
 }
 /** Descarga de SUSALUD los meses pedidos. Devuelve cuántos se encolaron; avisa qué tablas no tienen nombre conocido. */
 async fetch(ts:Target[]){
  if(!ts.length)return 0;this.error='';this.note='';
  const r=await firstValueFrom(this.http.post<{links:{kind:string;period:string;url:string}[];unknown:string[]}>('/api/produccion/susalud/enlaces',{items:ts.map(t=>({kind:t.kind,period:t.period}))}));
  if(r.links.length){this.regions=[ts[0].region];this.uploads.addLinks(r.links,this.regions);this.selectedId.set(null);this.form?.nativeElement.scrollIntoView({behavior:'smooth',block:'start'});}
  if(r.unknown.length&&ts.length>1)this.note=`No se conoce aún el nombre del archivo en SUSALUD de ${r.unknown.join(', ')}: pega un enlace de esa tabla (o sube un archivo con su nombre original) y desde entonces se descargará sola.`;
  return r.links.length;
 }
 async fetchMissing(ts:Target[]){try{await this.fetch(ts);}catch(e:any){this.error=e.error?.message??'No se pudieron preparar las descargas';}}
 /** Enlaces pegados (uno por línea o separados por espacios). */
 addLinks(){
  const urls=this.links.split(/\s+/).map(x=>x.trim()).filter(Boolean);if(!urls.length)return;
  if(!this.regions.length){this.error='Elige al menos una región';return;}
  this.uploads.addLinks(urls.map(url=>({url})),this.regions);this.links='';this.selectedId.set(null);
 }
 all(){this.regions=this.config?.departments.map(d=>d.code)??[];}
 status(u:Upload){
  switch(u.status){
   case 'waiting':return 'En espera';case 'uploading':return u.url?'Pidiendo a SUSALUD':'Subiendo';
   case 'analyzing':{const w=u.url?'Descargando y analizando':'Analizando';return u.ahead?`${w} (${u.ahead} antes en el servidor)`:w;}
   case 'ready':return 'Listo para importar';case 'queued':return 'En cola para importar';
   case 'importing':return u.ahead?`Importando (${u.ahead} antes en el servidor)`:'Importando';
   case 'done':return 'Importado';case 'skipped':return 'Omitido';default:return 'Error';
  }
 }
 mismatch(u:Upload){const p=u.preview,x=u.expected;return !!(p&&x&&(x.kind!==p.kind||x.period!==p.period));}
 total(u:Upload){return u.preview?.regions.reduce((a,r)=>a+r.total,0)??null;}
 async loadHistory(){try{this.history=await firstValueFrom(this.http.get<any[]>('/api/produccion/imports'));}catch(e:any){this.error=e.error?.message??'No se pudo consultar el historial';}this.coverage?.load();}
 async setActive(h:any,active:boolean){
  this.busy=true;this.error='';
  try{await firstValueFrom(this.http.post('/api/produccion/imports/'+h.id+'/status',{active,reason:active?'Restaurado desde Centro de datos':this.reason.trim()}));this.deactivating='';await this.loadHistory();}
  catch(e:any){this.error=e.error?.message??'No se pudo cambiar el estado';}finally{this.busy=false;}
 }
}
