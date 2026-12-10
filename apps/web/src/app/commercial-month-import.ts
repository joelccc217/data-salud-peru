import {Component,OnInit,inject} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DatePipe,DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatTableModule} from '@angular/material/table';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {monthLabel} from './date-format';
type Cut={id:string;year:number;region:string;province:string;district:string;created_at:string};
type Preview={total:number;expected:number;rows:number;duplicate:boolean;replaces:boolean;fingerprint:string};
type History={id:string;month:string;filename:string;total:string;active:boolean;created_at:string;actor:string;bytes:number};
@Component({selector:'app-commercial-month-import',standalone:true,imports:[FormsModule,DatePipe,DecimalPipe,MatButtonModule,MatCardModule,MatCheckboxModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatTableModule,MatProgressBarModule],templateUrl:'./commercial-month-import.html'})
export class CommercialMonthImport implements OnInit{
 private http=inject(HttpClient);cuts:Cut[]=[];cut='';month='';file:File|null=null;preview:Preview|null=null;encoded='';confirmed=false;replace=false;busy=false;error='';message='';history:History[]=[];reason='';deactivating='';monthLabel=monthLabel;
 cols=['month','filename','total','actor','date','active','actions'];
 get selected(){return this.cuts.find(c=>c.id===this.cut);}
 get months(){return Array.from({length:12},(_,i)=>this.selected?.year+'-'+String(i+1).padStart(2,'0'));}
 invalidate(){this.preview=null;this.encoded='';this.confirmed=false;this.replace=false;this.error='';}
 async ngOnInit(){this.busy=true;try{this.cuts=await firstValueFrom(this.http.get<Cut[]>('/api/acreditaciones/imports'));this.cut=this.cuts[0]?.id??'';await this.changeCut();}catch{this.error='No se pudieron consultar los cortes.';}finally{this.busy=false;}}
 async changeCut(){this.invalidate();this.month='';this.history=[];this.deactivating='';await this.loadHistory();}
 async loadHistory(){if(!this.cut)return;try{this.history=await firstValueFrom(this.http.get<History[]>('/api/commercial-months/'+this.cut+'/history'));}catch{this.error='No se pudo consultar el historial.';}}
 choose(e:Event){this.invalidate();this.file=(e.target as HTMLInputElement).files?.[0]??null;}
 async inspect(){if(!this.file||!this.month||!this.cut)return;this.invalidate();this.busy=true;this.message='';
 try{if(this.file.size>2097152)throw new Error('Máximo 2 MB');const file=this.file;this.encoded=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});this.preview=await firstValueFrom(this.http.post<Preview>('/api/commercial-months/'+this.cut+'/preview',{month:this.month,filename:file.name,content:this.encoded,confirmed:false}));}
 catch(e:any){this.error=e.error?.message??e.message??'No se pudo leer el archivo.';}finally{this.busy=false;}}
 async save(){if(!this.preview||!this.file||!this.confirmed||this.preview.duplicate||(this.preview.replaces&&!this.replace))return;this.busy=true;this.error='';
 try{await firstValueFrom(this.http.post('/api/commercial-months/'+this.cut+'/import',{month:this.month,filename:this.file.name,content:this.encoded,confirmed:this.confirmed,replace:this.replace,fingerprint:this.preview.fingerprint}));this.invalidate();this.file=null;this.message='Reporte mensual guardado.';await this.loadHistory();}catch(e:any){this.error=e.error?.message??'No se pudo guardar.';}finally{this.busy=false;}}
 async download(h:History){try{const b=await firstValueFrom(this.http.get('/api/commercial-month-files/'+h.id,{responseType:'blob'}));const url=URL.createObjectURL(b);const a=document.createElement('a');a.href=url;a.download=h.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{this.error='No se pudo descargar.';}}
 async deactivate(){if(!this.deactivating||this.reason.trim().length<3)return;this.busy=true;try{await firstValueFrom(this.http.post('/api/commercial-month-files/'+this.deactivating+'/deactivate',{reason:this.reason.trim()}));this.deactivating='';this.reason='';this.message='Reporte desactivado; el mes queda sin datos.';await this.loadHistory();}catch(e:any){this.error=e.error?.message??'No se pudo desactivar.';}finally{this.busy=false;}}
}