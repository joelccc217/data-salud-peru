import {Component,OnInit,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatIconModule} from '@angular/material/icon';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatSelectModule} from '@angular/material/select';
import {monthLabel} from './date-format';
import {UrlState} from './url-state';
import {GlobalFilters} from './filters';
@Component({selector:'app-morbidity-explorer',standalone:true,imports:[FormsModule,DecimalPipe,MatButtonModule,MatCardModule,MatProgressBarModule,MatIconModule,MatFormFieldModule,MatSelectModule],styleUrls:['./field-intelligence.css','./market.css'],template:`
<section class="field-page"><header><h1>Explorador de morbilidad</h1><p>SUSALUD B2 · consultas ambulatorias · atendidos reportados, no pacientes únicos.</p></header>
@if(busy){<mat-progress-bar mode="indeterminate"/>}@if(error){<p class="error-message" role="alert">{{error}}</p>}
<div class="market-controls">
<mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Región</mat-label><mat-select [(ngModel)]="region" (selectionChange)="changeRegion()" [disabled]="busy">@for(r of regions;track r.code){<mat-option [value]="r.code">{{r.name}}</mat-option>}</mat-select></mat-form-field>
<mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Desde (MM-AAAA)</mat-label><mat-select [(ngModel)]="from" (selectionChange)="changeRange()" [disabled]="busy">@for(m of periods;track m){<mat-option [value]="m">{{month(m)}}</mat-option>}</mat-select></mat-form-field>
<mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Hasta (MM-AAAA)</mat-label><mat-select [(ngModel)]="to" (selectionChange)="changeRange()" [disabled]="busy">@for(m of periods;track m){<mat-option [value]="m">{{month(m)}}</mat-option>}</mat-select></mat-form-field>
<mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Sector</mat-label><mat-select [(ngModel)]="sector" (selectionChange)="apply()" [disabled]="busy"><mat-option value="">Todos los sectores</mat-option>@for(s of sectors;track s){<mat-option [value]="s">{{s}}</mat-option>}</mat-select></mat-form-field>
<mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Grupo comercial</mat-label><mat-select [(ngModel)]="group" (selectionChange)="apply()" [disabled]="busy"><mat-option value="">Todos los diagnósticos</mat-option>@for(g of groups;track g.id){<mat-option [value]="g.id">{{g.name}}</mat-option>}</mat-select></mat-form-field></div>
@if(admin){<button mat-button (click)="editing=!editing">Crear / actualizar grupo personalizado</button>@if(editing){<div class="field-controls"><label>Nombre<input [(ngModel)]="groupName" maxlength="100"></label><label>Prefijos CIE10 separados por coma<input [(ngModel)]="prefixes" placeholder="M54, M17, M16"></label><button mat-stroked-button (click)="saveGroup()" [disabled]="busy||!groupName.trim()||!prefixes.trim()">Guardar grupo</button></div><small>El mismo nombre actualiza el grupo. Los grupos pueden solaparse; no se suman entre sí.</small>}}
@if(result){<mat-card appearance="outlined"><mat-card-content>
<div class="field-controls"><div><small>Atendidos de la selección</small><h2>{{result.totals.total|number}}</h2></div><div><small>Diagnósticos distintos cruzados con CIE10</small><h2>{{result.totals.matched_diagnoses|number}} / {{result.totals.diagnoses|number}}</h2></div><div><small>Atendidos con código reconocido</small><h2>{{coverage|number:'1.1-1'}}%</h2></div></div>
<p>{{applied}} · {{parentLabel||'Sin selección adicional'}}</p>
<div class="table-scroll"><table><thead><tr><th>Mes</th><th>Atendidos</th><th>Evolución</th></tr></thead><tbody>@for(m of result.periods;track m){<tr><td>{{month(m)}}</td><td>{{monthTotal(m)===null?'—':(monthTotal(m)|number)}}</td><td style="min-width:120px"><span style="display:block;height:10px;background:var(--mat-sys-primary,#006c4c);border-radius:3px" [style.width.%]="monthBar(m)"></span></td></tr>}</tbody></table></div>
<small>Solo se muestran meses con archivo activo. Un guion significa que no hay hechos reportados para la selección, no cero confirmado.</small>
</mat-card-content></mat-card>
<mat-card appearance="outlined"><mat-card-content><div class="field-controls"><mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Ver por</mat-label><mat-select [(ngModel)]="dimension" (selectionChange)="load(0)" [disabled]="busy">@for(d of dimensions;track d.key){<mat-option [value]="d.key">{{d.label}}</mat-option>}</mat-select></mat-form-field>@if(parentKey){<button mat-stroked-button (click)="clearParent()" [disabled]="busy">Quitar foco ×</button>}<button mat-button (click)="exportCsv()" [disabled]="busy">CSV página</button></div>
<small>Selecciona una fila para cambiar el foco. Puedes cambiar el nivel del detalle sin perder ese foco.</small>
<div class="table-scroll"><table><thead><tr><th>{{dimensionLabel}}</th><th>Total</th>@for(m of result.periods;track m){<th>{{month(m)}}</th>}</tr></thead><tbody>@for(r of result.rows;track r.key){<tr><td><button mat-button (click)="focus(r)" [disabled]="busy">{{label(r)}}</button>@if(dimension==='diagnosis'||dimension==='ipress'){<small> {{r.key}}</small>}@if(dimension==='ipress'){<a mat-icon-button [href]="ficha(r.key)" (click)="follow($event,ficha(r.key))" [attr.aria-label]="'Abrir ficha de '+r.label" title="Abrir ficha IPRESS"><mat-icon>open_in_new</mat-icon></a>}</td><td>{{r.total|number}}</td>@for(m of result.periods;track m){<td>{{r.months[m]===undefined?'—':(r.months[m]|number)}}</td>}</tr>}</tbody></table></div>
@if(!result.rows.length){<p>No hay registros para esta selección.</p>}
<div class="field-controls"><button mat-button (click)="load(page-1)" [disabled]="busy||page===0">Anterior</button><span>Página {{page+1}}</span><button mat-button (click)="load(page+1)" [disabled]="busy||!result.more">Siguiente</button></div>
</mat-card-content></mat-card>}
@if(!regions.length&&!busy){<p>No hay archivos B2 activos. @if(admin){<a href="/centro-datos?pestana=produccion" (click)="follow($event,'/centro-datos?pestana=produccion')">Carga producción SUSALUD en Centro de datos</a>.}@else{Un administrador puede cargarla en Centro de datos.}</p>}
</section>`})
export class MorbidityExplorer implements OnInit{
 private http=inject(HttpClient);private url=inject(UrlState);private filters=inject(GlobalFilters);
 month=monthLabel;admin=false;regions:{code:string;name:string}[]=[];imports:any[]=[];periods:string[]=[];sectors:string[]=[];groups:any[]=[];chapters:any[]=[];
 region='';from='';to='';sector='';group='';dimension='chapter';parentDimension='';parentKey='';parentLabel='';page=0;
 busy=false;error='';result:any=null;applied='';editing=false;groupName='';prefixes='';
 dimensions=[{key:'chapter',label:'Familia por letra CIE10'},{key:'diagnosis',label:'Diagnóstico'},{key:'ipress',label:'IPRESS'},{key:'district',label:'Distrito'},{key:'sector',label:'Sector'},{key:'sex',label:'Sexo'},{key:'age',label:'Grupo de edad'}];
 get dimensionLabel(){return this.dimensions.find(x=>x.key===this.dimension)?.label??'';}
 get coverage(){return Number(this.result?.totals.total)?100*Number(this.result.totals.matched)/Number(this.result.totals.total):0;}
 async ngOnInit(){this.busy=true;try{const [x,u]=await Promise.all([firstValueFrom(this.http.get<any>('/api/morbilidad/config')),firstValueFrom(this.http.get<any>('/api/auth/me'))]);this.admin=u.role==='admin';this.imports=x.imports;this.groups=x.groups;this.sectors=x.sectors;this.chapters=x.chapters;this.regions=[...new Map<string,{code:string;name:string}>(this.imports.map(r=>[r.code,{code:r.code,name:r.name}])).values()];const q=this.url.params(),g=this.filters.state(),want=q.get('region')??g.region;this.region=this.regions.find(r=>r.code===want)?.code??this.regions.find(r=>r.code==='16')?.code??this.regions[0]?.code??'';this.setPeriods();this.useGlobal(q);}catch(e:any){this.error=e.error?.message??'No se pudo consultar morbilidad';}finally{this.busy=false;}if(this.region){const dx=this.url.params().get('dx');if(dx&&/^[A-Z][0-9A-Z.]{1,6}$/i.test(dx)){this.parentDimension='diagnosis';this.parentKey=dx.toUpperCase().replace(/\./g,'');this.parentLabel=dx.toUpperCase();this.dimension='ipress';await this.load(0);}else await this.apply();}}
 private setPeriods(){this.periods=[...new Set<string>(this.imports.filter(r=>r.code===this.region).map(r=>r.month))].sort();this.from=this.periods[0]??'';this.to=this.periods.at(-1)??'';if(this.periods.length>36)this.from=this.periods.at(-36)!;}
 /** Rango y sector de la URL o globales, ajustados a los meses B2 cargados (máx. 36). */
 private useGlobal(q:URLSearchParams){const g=this.filters.state(),a=q.get('desde')??g.from,b=q.get('hasta')??g.to,sector=q.get('sector')??g.sector;
  if(a&&b){const [x,y]=a<=b?[a,b]:[b,a],inside=this.periods.filter(m=>m>=x&&m<=y);if(inside.length){this.from=inside.length>36?inside.at(-36)!:inside[0];this.to=inside.at(-1)!;}}
  if(sector!==null&&sector!==undefined){const s=sector==='todos'?'':sector;if(!s||this.sectors.includes(s))this.sector=s;}}
 ficha(code:string){return this.filters.ipressHref(code)+'&servicio=B2';}
 follow(e:MouseEvent,href:string){this.url.follow(e,href);}
 changeRegion(){this.setPeriods();return this.apply();}
 /** Cambiar el rango recalcula al instante, sin botón Aplicar; mantiene el foco actual. */
 changeRange(){if(this.from>this.to)[this.from,this.to]=[this.to,this.from];return this.load(0);}
 apply(){this.parentKey='';this.parentDimension='';this.parentLabel='';return this.load(0);}
 clearParent(){return this.apply();}
 label(r:any){if(this.dimension==='chapter')return this.chapters.find(c=>c.code===r.key)?.label??r.label;if(this.dimension==='sex')return r.key==='1'?'Masculino':r.key==='2'?'Femenino':r.key;if(this.dimension==='age')return ['','<1','1–4','5–9','10–14','15–19','20–24','25–29','30–34','35–39','40–44','45–49','50–54','55–59','60–64','65+'][Number(r.key)]??r.key;return r.label;}
 focus(r:any){this.parentLabel=this.label(r);this.parentKey=r.key;this.parentDimension=this.dimension;this.dimension=this.dimension==='diagnosis'?'ipress':'diagnosis';return this.load(0);}
 async load(page:number){if(this.busy)return;this.busy=true;this.error='';this.result=null;try{const params=new HttpParams({fromObject:{region:this.region,from:this.from,to:this.to,sector:this.sector,group:this.group,dimension:this.dimension,parentDimension:this.parentDimension,parentKey:this.parentKey,page:String(page)}});this.result=await firstValueFrom(this.http.get<any>('/api/morbilidad/explore',{params}));this.url.patch({region:this.region,desde:this.from,hasta:this.to,sector:this.sector||'todos',dx:this.parentDimension==='diagnosis'?this.parentKey:null});this.filters.set({region:this.region,from:this.from,to:this.to,sector:this.sector});this.page=page;this.applied=(this.from===this.to?monthLabel(this.from):monthLabel(this.from)+' – '+monthLabel(this.to))+' · '+(this.sector||'Todos los sectores');}catch(e:any){this.error=e.error?.message??'No se pudo consultar';}finally{this.busy=false;}}
 monthTotal(m:string){return this.result?.monthly.find((r:any)=>r.month===m)?.total??null;}
 monthBar(m:string){const max=Math.max(1,...(this.result?.monthly??[]).map((r:any)=>Number(r.total)));return 100*Number(this.monthTotal(m)??0)/max;}
 async saveGroup(){if(this.busy)return;this.busy=true;this.error='';try{const g=await firstValueFrom(this.http.post<any>('/api/morbilidad/groups',{name:this.groupName,prefixes:this.prefixes.split(',').map(s=>s.trim()).filter(Boolean)}));this.groups=[...this.groups.filter(x=>x.id!==g.id),g].sort((a,b)=>a.name.localeCompare(b.name));this.group=g.id;this.editing=false;}catch(e:any){this.error=e.error?.message??'No se pudo guardar';return;}finally{this.busy=false;}await this.apply();}
 exportCsv(){if(!this.result)return;const quote=(v:unknown)=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';const lines=[['Código','Descripción','Total',...this.result.periods],...this.result.rows.map((r:any)=>[r.key,this.label(r),r.total,...this.result.periods.map((m:string)=>r.months[m]??'')])];const url=URL.createObjectURL(new Blob(['\uFEFF',lines.map(r=>r.map(quote).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='morbilidad-'+this.region+'-'+this.from+'-'+this.to+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
