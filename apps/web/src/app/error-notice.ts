import {Component,input,output} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';

/** Aviso de error con reintento en el mismo lugar: conserva filtros y evita recargar la página. */
@Component({selector:'app-error-notice',standalone:true,imports:[MatButtonModule,MatIconModule],
 template:`<div class="error-notice" role="alert"><mat-icon aria-hidden="true">error_outline</mat-icon><span>{{message()}}</span>@if(retryable()){<button mat-button type="button" (click)="retry.emit()" [disabled]="busy()"><mat-icon>refresh</mat-icon>Reintentar</button>}</div>`})
export class ErrorNotice{
 message=input.required<string>();
 retryable=input(true);
 busy=input(false);
 retry=output<void>();
}
