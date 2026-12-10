import {Component, ViewChild, AfterViewInit, inject} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatSlideToggleModule} from '@angular/material/slide-toggle';
import {MatRadioModule} from '@angular/material/radio';
import {MatIconModule} from '@angular/material/icon';
import {MatTableModule, MatTableDataSource} from '@angular/material/table';
import {MatSortModule, MatSort} from '@angular/material/sort';
import {MatPaginatorModule, MatPaginator} from '@angular/material/paginator';
import {MatTabsModule} from '@angular/material/tabs';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatProgressSpinnerModule} from '@angular/material/progress-spinner';
import {MatSnackBar, MatSnackBarModule} from '@angular/material/snack-bar';
import {MatDialog, MatDialogModule} from '@angular/material/dialog';
import {MatTooltipModule} from '@angular/material/tooltip';
import {MatChipsModule} from '@angular/material/chips';
import {MatExpansionModule} from '@angular/material/expansion';
import {MatDatepickerModule} from '@angular/material/datepicker';
import {provideNativeDateAdapter} from '@angular/material/core';
import {CurrencyPipe,DatePipe} from '@angular/common';

@Component({standalone:true,imports:[MatDialogModule,MatButtonModule],template:`<h2 mat-dialog-title>Confirmación de ejemplo</h2><mat-dialog-content>Esta acción es una demostración. No modifica datos reales.</mat-dialog-content><mat-dialog-actions align="end"><button mat-button mat-dialog-close>Cancelar</button><button mat-flat-button [mat-dialog-close]="true">Aceptar</button></mat-dialog-actions>`})
class DemoDialog {}

import {ErrorNotice} from './error-notice';
import {LoadingSkeleton} from './loading-skeleton';
@Component({selector:'app-showcase',standalone:true,providers:[provideNativeDateAdapter()],imports:[FormsModule,CurrencyPipe,DatePipe,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatCheckboxModule,MatSlideToggleModule,MatRadioModule,MatIconModule,MatTableModule,MatSortModule,MatPaginatorModule,MatTabsModule,MatProgressBarModule,MatProgressSpinnerModule,MatSnackBarModule,MatDialogModule,MatTooltipModule,MatChipsModule,MatExpansionModule,MatDatepickerModule,ErrorNotice,LoadingSkeleton],templateUrl:'./showcase.html'})
export class Showcase implements AfterViewInit {
 private snack=inject(MatSnackBar); private dialog=inject(MatDialog);
 name=''; city=''; selected=true; enabled=false; option='a'; search=''; tableCity='';
 columns=['product','supplier','city','price','presentation','date'];
 data=new MatTableDataSource(Array.from({length:30},(_,i)=>({product:['Dengue NS1','TSH','Glucosa','Hemoglobina A1c','Hemograma'][i%5],supplier:'Proveedor '+(i%6+1),city:i%2?'Lima':'Iquitos',price:95+i*17,presentation:'Kit '+(i%3+1),date:'2026-12-'+String(i%9+1).padStart(2,'0')})));
 @ViewChild(MatSort) sort!:MatSort;
 @ViewChild(MatPaginator) paginator!:MatPaginator;
 ngAfterViewInit(){this.data.sort=this.sort;this.data.paginator=this.paginator;}
 constructor(){this.data.filterPredicate=(row,filter)=>{const f=JSON.parse(filter) as {text:string;city:string};return (!f.city||row.city===f.city)&&Object.values(row).join(' ').toLowerCase().includes(f.text);};}
 filter(){this.data.filter=JSON.stringify({text:this.search.trim().toLowerCase(),city:this.tableCity});this.data.paginator?.firstPage();}
 demoState:'skeleton'|'refreshing'|'error'='skeleton';
 notify(message='Acción de ejemplo'){this.snack.open(message,'Cerrar',{duration:3000});}
 openDialog(){this.dialog.open(DemoDialog,{width:'min(90vw, 480px)'}).afterClosed().subscribe(ok=>{if(ok)this.notify('Confirmación aceptada');});}
}