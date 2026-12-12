import {Component,OnInit,DestroyRef,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DatePipe,DecimalPipe,JsonPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatIconModule} from '@angular/material/icon';
import {MatTableModule} from '@angular/material/table';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatPaginatorModule,PageEvent} from '@angular/material/paginator';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatDialog,MatDialogModule} from '@angular/material/dialog';
import {Accreditations} from './accreditations';
import {CommercialMonthImport} from './commercial-month-import';
import {BusinessClassifications} from './business-classifications';
import {ProductionImport} from './production-import';
import {MasterCatalogs} from './master-catalogs';
import {displayDate,parseDate} from './date-format';
import {UrlState} from './url-state';
import {ErrorNotice} from './error-notice';
import {MacroContext} from './macro-context';
import {ApiKeys} from './api-keys';
const tabs=['resumen','importaciones','archivos','auditoria','almacenamiento','nueva-carga','grupos','subcoberturas','produccion','fuentes','catalogos','bcrp','integraciones'];
/** Pestañas fusionadas: los enlaces antiguos siguen funcionando. */
const merged:Record<string,string>={archivos:'importaciones',almacenamiento:'resumen'};
@Component({standalone:true,imports:[FormsModule,MatDialogModule,MatButtonModule,MatFormFieldModule,MatInputModule],template:`<h2 mat-dialog-title>Cambiar estado del corte</h2><mat-dialog-content><p>La desactivación conserva archivos y registros, pero los retira del análisis.</p><mat-form-field appearance="outline"><mat-label>Motivo</mat-label><textarea matInput [(ngModel)]="reason" maxlength="500"></textarea></mat-form-field></mat-dialog-content><mat-dialog-actions align="end"><button mat-button mat-dialog-close>Cancelar</button><button mat-flat-button [disabled]="reason.trim().length<3" [mat-dialog-close]="reason.trim()">Confirmar</button></mat-dialog-actions>`})
class StatusDialog{reason='';}
@Component({selector:'app-data-center',standalone:true,imports:[FormsModule,DatePipe,DecimalPipe,JsonPipe,MatButtonModule,MatCardModule,MatIconModule,MatTableModule,MatFormFieldModule,MatInputModule,MatPaginatorModule,MatProgressBarModule,MatDialogModule,ErrorNotice,Accreditations,BusinessClassifications,CommercialMonthImport,ProductionImport,MasterCatalogs,MacroContext,ApiKeys],templateUrl:'./data-center.html'})
export class DataCenter implements OnInit{
 private http=inject(HttpClient);private dialog=inject(MatDialog);private url=inject(UrlState);
 overview:any=null;imports:any[]=[];files:any[]=[];audit:any[]=[];selected:any=null;event:any=null;
 date=displayDate;from='';to='';appliedFrom='';appliedTo='';dateError='';
 error='';busy=false;search='';page=0;size=25;count=0;tab=0;
 importCols=['date','actor','scope','files','bytes','facts','active','actions'];fileCols=['kind','filename','bytes','hash','actions'];auditCols=['date','actor','action','result','details'];storageCols=['name','share','table_bytes','index_bytes','total_bytes'];showAllTables=false;exporting=false;
 /** La pestaña activa vive en la URL (?pestana=...) para recargar o compartir sin perder la ubicación. */
 private destroy=inject(DestroyRef);
 readonly labels=['Resumen','Importaciones','Archivos originales','Auditoría','Almacenamiento','Nueva carga','Constructor de grupos','Subcoberturas mensuales','Producción SUSALUD','Acreditaciones de salud','Catálogos maestros','Series BCRP','Integraciones'];
 /** Series BCRP: últimos 24 meses hasta el mes actual. */
 readonly macroTo=new Date().toISOString().slice(0,7);readonly macroFrom=(()=>{const d=new Date();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-23);return d.toISOString().slice(0,7);})();
 private syncTab(){const k=this.url.params().get('pestana')??'';this.tab=Math.max(0,tabs.indexOf(merged[k]??k));}
 async ngOnInit(){this.syncTab();const update=()=>{if(this.url.path()!=='/centro-datos')return;const previous=this.tab;this.syncTab();if(previous!==this.tab&&[0,1,3].includes(this.tab))void this.reload();};const a=this.url.opened.subscribe(update),b=this.url.popped.subscribe(update);this.destroy.onDestroy(()=>{a.unsubscribe();b.unsubscribe();});await this.reload();}
 changeTab(i:number){this.url.open('/centro-datos',i?'pestana='+tabs[i]:'');}
 bytes(v:unknown){const n=Number(v)||0;return n>=1073741824?(n/1073741824).toFixed(2)+' GB':n>=1048576?(n/1048576).toFixed(2)+' MB':n>=1024?(n/1024).toFixed(1)+' KB':n+' B';}
 get visibleImports(){return this.imports.filter(i=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(i.created_at));const day=['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value??'').join('-');return (!this.appliedFrom||day>=this.appliedFrom)&&(!this.appliedTo||day<=this.appliedTo);});}
 applyDates(){const a=this.from?parseDate(this.from):'',b=this.to?parseDate(this.to):'';if(a===null||b===null||(a&&b&&a>b)){this.dateError='Usa DD-MM-AAAA y un rango válido.';return;}this.dateError='';this.appliedFrom=a;this.appliedTo=b;this.page=0;void this.loadAudit();}
 clearDates(){this.from='';this.to='';this.applyDates();}
 async reload(){this.busy=true;this.error='';try{const [o,i]=await Promise.all([firstValueFrom(this.http.get('/api/data-center/overview')),firstValueFrom(this.http.get<any[]>('/api/data-center/imports'))]);this.overview=o;this.imports=i;await this.loadAudit();}catch(e:any){this.error=e.error?.message??'No se pudo consultar el centro de datos';}finally{this.busy=false;}}
 /** Tablas que pesan al menos 1 % (máx. 10) y una fila que agrupa el resto; la exportación JSON conserva el detalle. */
 get storageRows(){const t:any[]=this.overview?.tables??[];const sum=t.reduce((a,r)=>a+Number(r.total_bytes),0)||1;
  const rows=t.map(r=>({...r,share:Number(r.total_bytes)/sum}));if(this.showAllTables)return rows;
  const main=rows.filter((r,i)=>i<10&&r.share>=0.01),rest=rows.slice(main.length);if(rest.length<2)return rows;
  const add=(k:string)=>rest.reduce((a,r)=>a+Number(r[k]),0);
  return [...main,{name:'Otras '+rest.length+' tablas',group:true,table_bytes:add('table_bytes'),index_bytes:add('index_bytes'),total_bytes:add('total_bytes'),share:add('total_bytes')/sum}];}
 pct(v:number){return v>=0.1?(v*100).toFixed(0)+' %':v>=0.001?(v*100).toFixed(1)+' %':'<0,1 %';}
 async exportJson(){this.exporting=true;try{const r=await firstValueFrom(this.http.get('/api/data-center/storage-export',{responseType:'blob',observe:'response'}));
  const name=/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition')??'')?.[1]??'almacenamiento.json';const url=URL.createObjectURL(r.body!);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  catch(e:any){this.error=e.error?.message??'No se pudo exportar el almacenamiento';}finally{this.exporting=false;}}
 async loadAudit(){try{const x=await firstValueFrom(this.http.get<{rows:any[];count:number}>('/api/data-center/audit',{params:new HttpParams().set('search',this.search).set('page',this.page).set('size',this.size).set('from',this.appliedFrom).set('to',this.appliedTo)}));this.audit=x.rows;this.count=x.count;}catch(e:any){this.error=e.error?.message??'No se pudo consultar auditoría';}}
 auditPage(e:PageEvent){this.page=e.pageIndex;this.size=e.pageSize;void this.loadAudit();}
 async showFiles(i:any){this.selected=i;this.files=[];try{this.files=await firstValueFrom(this.http.get<any[]>('/api/data-center/imports/'+i.id+'/files'));setTimeout(()=>document.getElementById('dc-files')?.scrollIntoView({behavior:'smooth',block:'start'}));}catch(e:any){this.error=e.error?.message??'No se pudo consultar archivos';}}
 async status(i:any){const reason=await firstValueFrom(this.dialog.open(StatusDialog).afterClosed());if(!reason)return;this.busy=true;try{await firstValueFrom(this.http.post('/api/data-center/imports/'+i.id+'/status',{active:!i.active,reason}));await this.reload();}catch(e:any){this.error=e.error?.message??'No se pudo cambiar estado';}finally{this.busy=false;}}
 async download(f:any){try{const b=await firstValueFrom(this.http.get('/api/data-center/imports/'+this.selected.id+'/files/'+f.kind+'/download',{responseType:'blob'}));const url=URL.createObjectURL(b);const a=document.createElement('a');a.href=url;a.download=f.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);await this.loadAudit();}catch(e:any){this.error=e.error?.message??'No se pudo descargar';}}
}