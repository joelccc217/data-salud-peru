import {Component,OnInit,inject} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatTableModule} from '@angular/material/table';
import {MatProgressBarModule} from '@angular/material/progress-bar';
type Row={label:string;unit:string;reviewed:boolean;draft:string};
@Component({selector:'app-business-classifications',standalone:true,imports:[FormsModule,MatButtonModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatTableModule,MatProgressBarModule],template:`
<section class="demo-stack"><h2>Clasificación comercial</h2><p>Una etiqueta original tiene una sola unidad de negocio. Las propuestas automáticas son provisionales. Guardar confirma la equivalencia para todos los cortes y registra al responsable en auditoría.</p>
<mat-form-field appearance="outline"><mat-label>Buscar etiqueta original</mat-label><input matInput [(ngModel)]="search"></mat-form-field>
@if(busy){<mat-progress-bar mode="indeterminate"/>}@if(error){<p class="error-message" role="alert">{{error}}</p>}@if(message){<p role="status">{{message}}</p>}
<div class="table-scroll" tabindex="0" role="region" aria-label="Catálogo de subcoberturas"><table mat-table [dataSource]="filtered">
<ng-container matColumnDef="label"><th mat-header-cell *matHeaderCellDef>Etiqueta original</th><td mat-cell *matCellDef="let r">{{r.label}}</td></ng-container>
<ng-container matColumnDef="unit"><th mat-header-cell *matHeaderCellDef>Unidad de negocio</th><td mat-cell *matCellDef="let r"><mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Unidad de {{r.label}}</mat-label><mat-select [(ngModel)]="r.draft" [disabled]="busy">@for(u of units;track u){<mat-option [value]="u">{{u}}</mat-option>}</mat-select></mat-form-field></td></ng-container>
<ng-container matColumnDef="status"><th mat-header-cell *matHeaderCellDef>Estado</th><td mat-cell *matCellDef="let r">{{r.reviewed?'Revisado':'Provisional'}}</td></ng-container>
<ng-container matColumnDef="action"><th mat-header-cell *matHeaderCellDef>Acción</th><td mat-cell *matCellDef="let r"><button mat-button (click)="save(r)" [disabled]="busy||(r.reviewed&&r.unit===r.draft)">Guardar</button></td></ng-container>
<tr mat-header-row *matHeaderRowDef="columns;sticky:true"></tr><tr mat-row *matRowDef="let row;columns:columns"></tr></table></div></section>`})
export class BusinessClassifications implements OnInit{
 private http=inject(HttpClient);units:string[]=[];rows:Row[]=[];columns=['label','unit','status','action'];search='';busy=false;error='';message='';
 get filtered(){return this.rows.filter(r=>(r.label+' '+r.unit).toLowerCase().includes(this.search.toLowerCase()));}
 async ngOnInit(){this.busy=true;try{const x=await firstValueFrom(this.http.get<{units:string[];rows:Omit<Row,'draft'>[]}>('/api/business-classifications'));this.units=x.units;this.rows=x.rows.map(r=>({...r,draft:r.unit}));}catch{this.error='No se pudo cargar el catálogo.';}finally{this.busy=false;}}
 async save(r:Row){this.busy=true;this.error='';this.message='';try{await firstValueFrom(this.http.post('/api/business-classifications',{label:r.label,unit:r.draft}));r.unit=r.draft;r.reviewed=true;this.message='Clasificación guardada y auditada.';}catch(e:any){this.error=e.error?.message??'No se pudo guardar.';}finally{this.busy=false;}}
}