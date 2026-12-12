import {Injectable,computed,inject,signal} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {firstValueFrom} from 'rxjs';
import {MatSnackBar} from '@angular/material/snack-bar';
import {clearHttpCache} from './http-cache';
import {UrlState} from './url-state';
import {monthLabel} from './date-format';

export type RegionPreview={code:string;name:string;rows:number;facts:number;total:number;warnings:string[];ipress:number;reported:number;ne0001:number;ne0002:number;private:number};
export type Preview={kind:string;label:string;totalLabel:string;period:string;filename:string;bytes:number;rowsRead:number;rowsMatched:number;warnings:string[];fingerprint:string;staged:string;regions:RegionPreview[];replaces:string[];alreadyLoaded:string[]};
type JobState={status:'queued'|'running'|'done'|'error';ahead:number;result?:any;message?:string};
/** Estado de un archivo en la cola de carga. */
export type UploadStatus='waiting'|'uploading'|'analyzing'|'ready'|'queued'|'importing'|'done'|'skipped'|'error';
export type Upload={id:number;name:string;file?:File;url?:string;regions:string[];kind:string;expected?:{kind:string;period:string};status:UploadStatus;ahead:number;preview?:Preview;message?:string;imported?:string[]};

const ACTIVE:UploadStatus[]=['waiting','uploading','analyzing','queued','importing'];
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));

/**
 * Cola de archivos de producción SUSALUD. Vive fuera de la vista: si el usuario cambia de pantalla la carga sigue y
 * el aviso final aparece donde esté. Procesa de a uno (el servidor también serializa: B2 nacional usa ~1,6 GB de RAM).
 */
@Injectable({providedIn:'root'})
export class ProductionUploads{
 private http=inject(HttpClient);private snack=inject(MatSnackBar);private url=inject(UrlState);
 readonly items=signal<Upload[]>([]);
 /** Sube cada vez que se importa un corte: las vistas recargan avance e historial sin F5. */
 readonly version=signal(0);
 /** Año del último corte importado, para que la matriz se ubique en él. */
 readonly lastYear=signal<number|null>(null);
 readonly busy=computed(()=>this.items().some(i=>ACTIVE.includes(i.status)));
 readonly ready=computed(()=>this.items().filter(i=>i.status==='ready'));
 private seq=0;private running=false;private title='';private batch={imported:0,skipped:0,errors:0,cortes:[] as string[]};

 constructor(){
  // Cerrar la pestaña a mitad de una carga pierde los archivos pendientes: el navegador lo advierte.
  addEventListener('beforeunload',e=>{if(this.busy())e.preventDefault();});
 }

 /** Agrega archivos: cada uno se previsualiza solo, en orden. Con varios archivos el tipo se detecta por cabecera y nombre. */
 add(files:File[],regions:string[],kind:string,expected?:{kind:string;period:string}){
  const many=files.length>1;
  this.push(files.map(file=>{
   const ok=/\.(csv|csv\.gz|gz)$/i.test(file.name);
   return {id:++this.seq,name:file.name,file,regions:[...regions],kind:many?'':kind,expected:many?undefined:expected,ahead:0,
    status:(ok?'waiting':'error') as UploadStatus,message:ok?undefined:'Formato no admitido: usa el .csv.gz o .csv de SUSALUD'};
  }));
 }
 /** Agrega enlaces de datos.susalud.gob.pe: el servidor descarga cada archivo y sigue el mismo camino que uno subido. */
 addLinks(links:{url:string;kind?:string;period?:string}[],regions:string[]){
  this.push(links.map(l=>({id:++this.seq,name:decodeURIComponent(l.url.split('/').pop()??l.url),url:l.url,regions:[...regions],kind:'',
   expected:l.kind&&l.period?{kind:l.kind,period:l.period}:undefined,ahead:0,status:'waiting' as UploadStatus})));
 }
 private push(added:Upload[]){
  if(!added.length)return;
  this.items.update(l=>[...l.filter(i=>!(['done','skipped','error'].includes(i.status))),...added]);
  this.run();
 }
 /** Importa todos los archivos listos, en orden. */
 importReady(){this.items.update(l=>l.map(i=>i.status==='ready'?{...i,status:'queued' as UploadStatus}:i));this.run();}
 remove(id:number){this.items.update(l=>l.filter(i=>i.id!==id||['uploading','analyzing','importing'].includes(i.status)));}
 clear(){this.items.update(l=>l.filter(i=>ACTIVE.includes(i.status)));}

 private patch(id:number,p:Partial<Upload>){this.items.update(l=>l.map(i=>i.id===id?{...i,...p}:i));}
 private get(id:number){return this.items().find(i=>i.id===id);}

 private async run(){
  if(this.running)return;this.running=true;
  try{
   for(;;){
    const next=this.items().find(i=>i.status==='waiting')??this.items().find(i=>i.status==='queued');
    if(!next)break;
    this.progress();
    if(next.status==='waiting')await this.analyze(next);else await this.import(next);
   }
  }finally{this.running=false;this.progress();}
  this.finish();
 }

 private params(i:Upload){let p=new HttpParams().set('filename',i.preview?.filename??i.name).set('regions',i.regions.join(','));if(i.kind)p=p.set('kind',i.kind);return p;}

 private async analyze(i:Upload){
  this.patch(i.id,{status:'uploading'});
  try{
   const {job}=await firstValueFrom(i.file
    ?this.http.post<{job:string}>('/api/produccion/preview',i.file,{params:this.params(i),headers:{'Content-Type':'application/octet-stream'}})
    :this.http.post<{job:string}>('/api/produccion/preview-url',null,{params:this.params(i).set('url',i.url!)}));
   if(!this.get(i.id))return;
   this.patch(i.id,{status:'analyzing'});
   const p=await this.wait(job,i.id) as Preview;
   const dup=this.items().find(o=>o.id!==i.id&&o.preview&&o.preview.kind===p.kind&&o.preview.period===p.period&&!['error','skipped'].includes(o.status)&&o.regions.join()===i.regions.join());
   if(dup)this.patch(i.id,{status:'skipped',preview:p,message:`Mismo tipo y mes que ${dup.name}: no se importa dos veces`});
   else if(p.alreadyLoaded.length&&p.alreadyLoaded.length===p.regions.length)this.patch(i.id,{status:'skipped',preview:p,message:'Ya estaba cargado'});
   else if(!p.regions.length)this.patch(i.id,{status:'skipped',preview:p,message:'El archivo no tiene filas de las regiones elegidas'});
   else this.patch(i.id,{status:'ready',preview:p});
  }catch(e:any){const message=e?.error?.message??e?.message??'No se pudo leer el archivo';this.patch(i.id,{status:i.url&&message.startsWith('No publicado en SUSALUD')?'skipped':'error',message});}
 }

 private async import(i:Upload){
  const p=i.preview!;this.patch(i.id,{status:'importing',ahead:0});
  try{
   const {job}=await firstValueFrom(this.http.post<{job:string}>('/api/produccion/import',null,{params:this.params(i).set('staged',p.staged).set('fingerprint',p.fingerprint)}));
   const r=await this.wait(job,i.id) as {kind:string;period:string;imports:{region:string}[];skipped:{region:string}[]};
   const corte=`${r.kind} ${monthLabel(r.period)}`;
   if(r.imports.length){this.batch.imported++;this.batch.cortes.push(corte);this.patch(i.id,{status:'done',imported:r.imports.map(x=>x.region),message:r.skipped.length?`Ya estaban cargados: ${r.skipped.map(s=>s.region).join(', ')}`:undefined});}
   else{this.batch.skipped++;this.patch(i.id,{status:'skipped',message:'Ya estaba cargado'});}
   clearHttpCache();this.lastYear.set(Number(r.period.slice(0,4)));this.version.update(v=>v+1);
  }catch(e:any){this.batch.errors++;this.patch(i.id,{status:'error',message:e?.error?.message??e?.message??'No se pudo importar'});}
 }

 /** Consulta el trabajo hasta que termina; mientras espera, muestra cuántos archivos hay delante en el servidor. */
 private async wait(job:string,id:number){
  for(let delay=800;;delay=Math.min(delay*1.4,3000)){
   await sleep(delay);
   const s=await firstValueFrom(this.http.get<JobState>('/api/produccion/jobs/'+job));
   if(s.status==='done')return s.result;
   if(s.status==='error')throw new Error(s.message??'No se pudo procesar el archivo');
   if(this.get(id)?.ahead!==s.ahead)this.patch(id,{ahead:s.ahead});
  }
 }

 /** Progreso en el título de la pestaña: se ve aunque el usuario esté en otra pestaña o pantalla. */
 private progress(){
  const l=this.items(),total=l.filter(i=>i.status!=='error'||i.preview).length,doing=l.filter(i=>ACTIVE.includes(i.status)).length;
  if(!this.title)this.title=document.title.replace(/^\(\d+\/\d+\) /,'');
  document.title=doing?`(${total-doing+1}/${total}) ${this.title}`:this.title;
 }

 private finish(){
  const b=this.batch;if(!b.imported&&!b.skipped&&!b.errors)return;
  const parts=[b.imported?`${b.imported} ${b.imported===1?'archivo importado':'archivos importados'}`+(b.cortes.length<=3?` (${b.cortes.join(', ')})`:''):'',
   b.skipped?`${b.skipped} ya ${b.skipped===1?'estaba cargado':'estaban cargados'}`:'',b.errors?`${b.errors} con error`:''].filter(Boolean);
  const ref=this.snack.open(`${b.errors&&!b.imported?'Carga con errores':'Carga completada'}: ${parts.join(' · ')}.`,'Ver avance',{duration:b.errors?15000:8000,politeness:'polite'});
  ref.onAction().subscribe(()=>this.url.open('/centro-datos','pestana=produccion'));
  this.batch={imported:0,skipped:0,errors:0,cortes:[]};
 }
}
