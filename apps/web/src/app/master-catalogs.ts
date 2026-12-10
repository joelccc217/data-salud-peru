import {Component,OnInit,inject} from '@angular/core';
import {HttpClient,HttpParams,HttpHeaders} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe,DatePipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatProgressBarModule} from '@angular/material/progress-bar';

@Component({selector:'app-master-catalogs',standalone:true,imports:[FormsModule,DecimalPipe,DatePipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatProgressBarModule],template:`
<section class="demo-stack">
 <h2>Catálogos maestros</h2><p>Referencias nacionales · una versión vigente por catálogo. No se guardan archivos originales ni se cargan los datos en el navegador completo.</p>
 @if(busy){<mat-progress-bar mode="indeterminate"/>}
 @if(error){<p role="alert" class="error-message">{{error}}</p>}
 @if(message){<p role="status">{{message}}</p>}
 <div class="demo-actions"><strong>Espacio físico: {{bytes/1048576 | number:'1.2-2'}} MB</strong><button mat-button (click)="reload()" [disabled]="busy">Actualizar</button></div>
 <div class="table-scroll"><table class="catalog-table"><thead><tr><th>Catálogo</th><th>Registros</th><th>Última carga (Perú)</th><th>Acción</th></tr></thead><tbody>
 @for(c of catalogs;track c.kind){<tr><td>{{c.label}}</td><td>{{c.loaded?.records|number}}</td><td>{{c.loaded?.loaded_at|date:'dd-MM-yyyy HH:mm':'-0500'}}</td><td><button mat-button (click)="select(c.kind)" [disabled]="busy">{{c.loaded?'Consultar / actualizar':'Cargar'}}</button></td></tr>}
 </tbody></table></div>
 @if(kind){
 <mat-card appearance="outlined"><mat-card-content>
 <h3>{{selectedLabel}}</h3>
 <div class="demo-actions"><input #picker type="file" [accept]="kind==='gtin'?'.xlsx':'.csv'" (change)="choose($event)" [disabled]="busy"><button mat-stroked-button (click)="preview()" [disabled]="busy||!file">Previsualizar</button></div>
 @if(pv){<p>{{pv.count|number}} registros · {{pv.duplicates|number}} duplicados exactos omitidos · {{pv.repeatedCodes|number}} códigos repetidos conservados.</p>
 @if(pv.previousCount){<p>La carga anterior tiene {{pv.previousCount|number}} registros. Se reemplazará de forma atómica si confirmas; conserva el archivo original fuera de la aplicación.</p>}
 <div class="table-scroll"><table class="catalog-table"><thead><tr><th>Código</th>@if(kind==='cobertura'){<th>Tipo</th>}<th>Descripción</th>@for(f of pv.fields;track f){<th>{{f}}</th>}</tr></thead><tbody>@for(r of pv.sample;track $index){<tr><td>{{r.code}}</td>@if(kind==='cobertura'){<td>{{r.scope}}</td>}<td>{{r.name}}</td>@for(a of r.attributes;track $index){<td>{{a}}</td>}</tr>}</tbody></table></div>
 @if(pv.previous===pv.fingerprint){<p>Este archivo ya se encuentra cargado.</p>}@else{<button mat-flat-button (click)="confirm()" [disabled]="busy">Confirmar {{pv.previousCount?'reemplazo':'carga'}}</button>}
 }
 </mat-card-content></mat-card>
 <h3>Explorar registros</h3><div class="demo-actions"><mat-form-field appearance="outline"><mat-label>Buscar código, nombre, registro sanitario, principio activo u otro campo</mat-label><input matInput [(ngModel)]="query" (keydown.enter)="search(0)"></mat-form-field><button mat-button (click)="search(0)" [disabled]="busy">Buscar</button></div>
 <div class="table-scroll"><table class="catalog-table"><thead><tr><th>Código</th>@if(kind==='cobertura'){<th>Tipo</th>}<th>Descripción</th>@for(f of fields;track f){<th>{{f}}</th>}</tr></thead><tbody>@for(r of rows;track $index){<tr><td>{{r.code}}</td>@if(kind==='cobertura'){<td>{{r.scope}}</td>}<td>{{r.name}}</td>@for(a of r.attributes;track $index){<td>{{a}}</td>}</tr>}</tbody></table></div>
 @if(!rows.length){<p>No hay registros para la búsqueda.</p>}
 <div class="demo-actions"><button mat-button (click)="search(page-1)" [disabled]="busy||page===0">Anterior</button><span>Página {{page+1}}</span><button mat-button (click)="search(page+1)" [disabled]="busy||!more">Siguiente</button></div>
 }
</section>`,styles:[`.catalog-table{border-collapse:collapse;width:100%;font-size:13px}.catalog-table th,.catalog-table td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--mat-sys-outline-variant,#ccc);white-space:nowrap}.catalog-table th{position:sticky;top:0;background:var(--mat-sys-surface,#fff);z-index:1}.table-scroll{overflow:auto;max-height:480px}mat-form-field{width:min(520px,100%)}`]})
export class MasterCatalogs implements OnInit{
 private http=inject(HttpClient);
 catalogs:any[]=[];bytes=0;kind='';file:File|null=null;pv:any=null;rows:any[]=[];fields:string[]=[];query='';page=0;more=false;busy=false;error='';message='';
 get selectedLabel(){return this.catalogs.find(c=>c.kind===this.kind)?.label??this.kind;}
 ngOnInit(){void this.reload();}
 private async load(){const x=await firstValueFrom(this.http.get<any>('/api/catalogos'));this.catalogs=x.catalogs;this.bytes=Number(x.bytes);}
 private async run(fn:()=>Promise<void>){if(this.busy)return;this.busy=true;this.error='';try{await fn();}catch(e:any){this.error=e.error?.message??e.message??'No se pudo completar la operación';}finally{this.busy=false;}}
 reload(){return this.run(()=>this.load());}
 select(kind:string){this.kind=kind;this.file=null;this.pv=null;this.query='';this.rows=[];this.fields=[];this.page=0;this.more=false;this.message='';void this.search(0);}
 choose(e:Event){this.file=(e.target as HTMLInputElement).files?.[0]??null;this.pv=null;this.message='';}
 private params(){return new HttpParams().set('kind',this.kind).set('filename',this.file?.name??'');}
 private upload(action:string,params:HttpParams){return firstValueFrom(this.http.post<any>('/api/catalogos/'+action,this.file,{params,headers:new HttpHeaders({'Content-Type':'application/octet-stream'})}));}
 preview(){if(!this.file)return;this.pv=null;return this.run(async()=>{if(this.file!.size>16*1048576)throw new Error('Máximo 16 MB');this.pv=await this.upload('preview',this.params());});}
 confirm(){if(!this.file||!this.pv)return;return this.run(async()=>{const result=await this.upload('import',this.params().set('fingerprint',this.pv.fingerprint).set('previous',this.pv.previous));this.message='Carga confirmada: '+result.count+' registros.';this.pv=null;this.file=null;await this.load();await this.loadRows(0);});}
 private async loadRows(page:number){const x=await firstValueFrom(this.http.get<any>('/api/catalogos/rows',{params:new HttpParams().set('kind',this.kind).set('q',this.query).set('page',page)}));this.rows=x.rows;this.fields=x.fields;this.more=x.more;this.page=page;}
 search(page:number){return this.run(()=>this.loadRows(page));}
}
