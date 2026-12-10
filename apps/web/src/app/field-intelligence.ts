import {Component,OnInit,OnDestroy,ElementRef,ViewChild,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DatePipe,DecimalPipe,KeyValuePipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
type Match={kind:string;code:string;name:string;row:number;version:string;details:Record<string,string>};
@Component({selector:'app-field-intelligence',standalone:true,imports:[FormsModule,DatePipe,DecimalPipe,KeyValuePipe,MatButtonModule,MatCardModule,MatIconModule,MatProgressBarModule],templateUrl:'./field-intelligence.html',styleUrls:['./field-intelligence.css']})
export class FieldIntelligence implements OnInit,OnDestroy{
 private http=inject(HttpClient);@ViewChild('video',{static:true}) video!:ElementRef<HTMLVideoElement>;
 pharmacies:any[]=[];visits:any[]=[];observations:any[]=[];comparison:any[]=[];
 pharmacyId='';visitId='';pharmacyName='';district='Iquitos';address='';adding=false;
 productQuery='';products:any[]=[];productDetails:any=null;code='';resolved='';matches:Match[]=[];selected:Match|null=null;manualName='';presentation='';units:number|null=null;price:number|null=null;availability='disponible';
 busy=false;camera=false;error='';message='';private controls:{stop:()=>void;switchTorch?:(on:boolean)=>Promise<void>}|null=null;private epoch=0;torch=false;private alive=true;
 ngOnInit(){void this.run(()=>this.loadPharmacies());}
 ngOnDestroy(){this.alive=false;this.stop();}
 private get<T>(path:string,params:Record<string,string>={}){return firstValueFrom(this.http.get<T>('/api/campo/'+path,{params:new HttpParams({fromObject:params})}));}
 private post<T>(path:string,body:unknown){return firstValueFrom(this.http.post<T>('/api/campo/'+path,body));}
 private async run(fn:()=>Promise<void>){if(this.busy)return;this.busy=true;this.error='';try{await fn();}catch(e:any){this.error=e.error?.message??e.message??'No se pudo completar';}finally{this.busy=false;}}
 private async loadPharmacies(){this.pharmacies=await this.get<any[]>('pharmacies');}
 addPharmacy(){return this.run(async()=>{const p=await this.post<any>('pharmacies',{name:this.pharmacyName,district:this.district,address:this.address});await this.loadPharmacies();this.pharmacyId=p.id;this.adding=false;this.pharmacyName='';this.address='';await this.loadVisits();});}
 private async loadVisits(){this.visitId='';this.observations=[];this.visits=this.pharmacyId?await this.get<any[]>('visits',{pharmacyId:this.pharmacyId}):[];}
 changePharmacy(){this.stop();return this.run(()=>this.loadVisits());}
 newVisit(){return this.run(async()=>{const v=await this.post<any>('visits',{pharmacyId:this.pharmacyId});await this.loadVisits();this.visitId=v.id;this.message='Visita iniciada. Ya puedes registrar productos.';});}
 selectVisit(){return this.run(()=>this.loadObservations());}
 private async loadObservations(){this.observations=this.visitId?await this.get<any[]>('observations',{visitId:this.visitId}):[];}
 reset(){this.resolved='';this.matches=[];this.selected=null;this.manualName='';this.presentation='';this.units=null;this.price=null;this.comparison=[];this.availability='disponible';}
 choose(m:Match){this.selected=m;this.presentation=m.details['PRESENTACION']??m.details['Presentac']??'';const v=m.details['UNIDADENVASE']??m.details['Fracciones']??'';this.units=/^\d+$/.test(v)&&Number(v)>0?Number(v):null;}
 search(){this.stop();const input=this.code.trim();this.reset();this.message='';return this.run(async()=>{const x=await this.post<{code:string;matches:Match[]}>('lookup',{code:input});this.resolved=x.code;this.code=x.code;this.matches=x.matches;if(x.matches.length===1)this.choose(x.matches[0]);else if(x.matches.length>1&&x.matches.filter(m=>m.kind==='gtin').length===1)this.choose(x.matches.find(m=>m.kind==='gtin')!);await this.loadComparison();});}
 searchProducts(){return this.run(async()=>{this.productDetails=null;this.products=await this.get<any[]>('products',{q:this.productQuery});});}
 useProduct(p:any){this.productDetails=p;if(p.kind!=='cum'){this.code=p.code;void this.search();}}
 private async loadComparison(){this.comparison=await this.get<any[]>('compare',{code:this.resolved});}
 save(){return this.run(async()=>{await this.post('observations',{visitId:this.visitId,code:this.resolved,name:this.manualName,kind:this.selected?.kind,row:this.selected?.row,version:this.selected?.version,presentation:this.presentation,units:this.units,price:this.price,availability:this.availability});await this.loadObservations();await this.loadComparison();this.message='Observación guardada. Puedes escanear el siguiente producto.';});}
 get canSave(){return !!this.visitId&&!!this.resolved&&!!(this.selected||(!this.matches.length&&this.manualName.trim()))&&(this.price===null||this.price>=0)&&(this.units===null||(Number.isInteger(this.units)&&this.units>0));}
 get identified(){return this.observations.filter(o=>o.source!=='manual').length;}
 get canTorch(){return !!this.controls?.switchTorch;}
 stop(){this.epoch++;this.camera=false;this.torch=false;try{this.controls?.stop();}catch{}this.controls=null;const v=this.video?.nativeElement;const stream=v?.srcObject;if(stream instanceof MediaStream)stream.getTracks().forEach(t=>t.stop());if(v)v.srcObject=null;}
 async start(){if(this.camera||this.busy)return;this.stop();this.error='';this.camera=true;const epoch=this.epoch;
 try{if(!window.isSecureContext||!navigator.mediaDevices)throw new Error('La cámara requiere HTTPS y permiso del navegador. Usa entrada manual si no está disponible.');
 const {BrowserMultiFormatReader}=await import('@zxing/browser');if(epoch!==this.epoch||!this.alive)return;
 const reader=new BrowserMultiFormatReader();
 const controls=await reader.decodeFromConstraints({video:{facingMode:{ideal:'environment'}},audio:false},this.video.nativeElement,(result,_error,c)=>{
 if(result&&epoch===this.epoch&&this.alive){c.stop();this.code=result.getText();this.stop();void this.search();}
 });
 if(epoch!==this.epoch||!this.alive){controls.stop();return;}this.controls=controls;
 }catch(e:any){if(epoch===this.epoch){this.stop();this.error=e.message??'No se pudo abrir la cámara';}}}
 async light(){try{await this.controls?.switchTorch?.(!this.torch);this.torch=!this.torch;}catch{this.error='Linterna no disponible';}}
 async photo(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file||this.busy)return;this.stop();this.error='';if(file.size>12*1024*1024){this.error='Imagen demasiado grande (máximo 12 MB)';return;}const url=URL.createObjectURL(file);this.busy=true;try{const {BrowserMultiFormatReader}=await import('@zxing/browser');const result=await new BrowserMultiFormatReader().decodeFromImageUrl(url);if(this.alive)this.code=result.getText();}catch{this.error='No se detectó un código en la fotografía';}finally{URL.revokeObjectURL(url);this.busy=false;}if(this.alive&&!this.error)await this.search();}
}
