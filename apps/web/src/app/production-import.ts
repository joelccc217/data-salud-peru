import {Component,ElementRef,OnInit,ViewChild,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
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
import {ProductionCoverage,type Target} from './production-coverage';
type Config={departments:{code:string;name:string}[];defaultRegions:string[];kinds:{kind:string;label:string;totalLabel:string}[];maxBytes:number};
type Region={code:string;name:string;rows:number;facts:number;total:number;warnings:string[];ipress:number;reported:number;ne0001:number;ne0002:number;private:number};
type Preview={kind:string;label:string;totalLabel:string;period:string;filename:string;bytes:number;rowsRead:number;rowsMatched:number;warnings:string[];fingerprint:string;regions:Region[];replaces:string[];alreadyLoaded:string[]};
@Component({selector:'app-production-import',standalone:true,imports:[FormsModule,DatePipe,DecimalPipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatTableModule,MatProgressBarModule,MatExpansionModule,ProductionCoverage],templateUrl:'./production-import.html'})
export class ProductionImport implements OnInit{
 private http=inject(HttpClient);
 config:Config|null=null;regions:string[]=['16'];kind='';file:File|null=null;preview:Preview|null=null;history:any[]=[];
 @ViewChild('coverage') coverage?:ProductionCoverage;@ViewChild('inputFile') inputFile?:ElementRef<HTMLInputElement>;@ViewChild('form',{read:ElementRef}) form?:ElementRef<HTMLElement>;
 target:Target|null=null;
 busy=false;error='';message='';deactivating='';reason='';monthLabel=monthLabel;
 regionCols=['region','ipress','status','facts','total'];cols=['period','kind','region','total','ipress','file','date','active','actions'];
 async ngOnInit(){try{this.config=await firstValueFrom(this.http.get<Config>('/api/produccion/config'));this.regions=this.config.defaultRegions;await this.loadHistory();}catch(e:any){this.error=e.error?.message??'No se pudo consultar la configuración';}}
 get allRegions(){return !!this.config&&this.regions.length===this.config.departments.length;}
 kindLabel(k:string){return this.config?.kinds.find(x=>x.kind===k)?.label??'';}
 totalLabel(k:string){return this.config?.kinds.find(x=>x.kind===k)?.totalLabel??'';}
 regionNames(codes:string[]){return codes.map(c=>this.config?.departments.find(d=>d.code===c)?.name??c).join(', ');}
 // Elegir archivo ya previsualiza: un clic menos.
 choose(e:Event){this.file=(e.target as HTMLInputElement).files?.[0]??null;this.invalidate();if(this.file&&this.regions.length)this.inspect();}
 /** Celda faltante de la matriz: fija tipo, región y mes esperado, y abre el selector de archivo en el mismo clic. */
 prepare(t:Target){
  this.target=t;this.kind=t.kind;this.regions=[t.region];this.file=null;this.invalidate();this.error='';
  this.form?.nativeElement.scrollIntoView({behavior:'smooth',block:'start'});
  const i=this.inputFile?.nativeElement;if(i){i.value='';i.click();}
 }
 invalidate(){this.preview=null;this.message='';}
 all(){this.regions=this.config?.departments.map(d=>d.code)??[];this.invalidate();}
 private params(){let p=new HttpParams().set('filename',this.file!.name).set('regions',this.regions.join(','));if(this.kind)p=p.set('kind',this.kind);return p;}
 async inspect(){
  if(!this.file||!this.regions.length)return;this.busy=true;this.error='';this.preview=null;
  try{if(this.config&&this.file.size>this.config.maxBytes)throw new Error('El archivo supera el máximo permitido; usa el .csv.gz original o la importación por terminal.');
   this.preview=await firstValueFrom(this.http.post<Preview>('/api/produccion/preview',this.file,{params:this.params(),headers:{'Content-Type':'application/octet-stream'}}));}
  catch(e:any){this.error=e.error?.message??e.message??'No se pudo leer el archivo';}finally{this.busy=false;}
 }
 async save(){
  if(!this.preview||!this.file)return;this.busy=true;this.error='';
  try{const r=await firstValueFrom(this.http.post<{imports:{region:string}[];skipped:{region:string}[]}>('/api/produccion/import',this.file,{params:this.params().set('fingerprint',this.preview.fingerprint),headers:{'Content-Type':'application/octet-stream'}}));
   this.message=`Importado: ${r.imports.map(i=>i.region).join(', ')}.`+(r.skipped.length?` Ya estaban cargados: ${r.skipped.map(s=>s.region).join(', ')}.`:'');
   this.file=null;this.preview=null;this.target=null;await this.loadHistory();}
  catch(e:any){this.error=e.error?.message??'No se pudo importar';}finally{this.busy=false;}
 }
 async loadHistory(){this.history=await firstValueFrom(this.http.get<any[]>('/api/produccion/imports'));this.coverage?.load();}
 async setActive(h:any,active:boolean){
  this.busy=true;this.error='';
  try{await firstValueFrom(this.http.post('/api/produccion/imports/'+h.id+'/status',{active,reason:active?'Restaurado desde Centro de datos':this.reason.trim()}));this.deactivating='';await this.loadHistory();}
  catch(e:any){this.error=e.error?.message??'No se pudo cambiar el estado';}finally{this.busy=false;}
 }
}
