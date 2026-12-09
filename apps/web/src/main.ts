import {Component, OnInit, signal} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {FormsModule} from '@angular/forms';
import {HttpClient, provideHttpClient} from '@angular/common/http';
import {firstValueFrom} from 'rxjs';
type User={id:string,email:string,role:string};
@Component({selector:'app-root',standalone:true,imports:[FormsModule],template:`
<main><section class="panel">
<header><span class="logo">+</span><h1>Data Salud Perú</h1><p>Inteligencia de negocios en salud</p></header>
@if(loading()){<p role="status">Verificando sesión...</p>}
@else if(user()){<h2>Bienvenido</h2><p>{{user()?.email}}</p><p>Plataforma en desarrollo.</p><button (click)="logout()" [disabled]="busy()">Cerrar sesión</button>}
@else {<h2>Iniciar sesión</h2><form (ngSubmit)="login()">
<label for="email">Correo electrónico</label><input id="email" name="email" type="email" autocomplete="username" [(ngModel)]="email" required maxlength="254">
<label for="password">Contraseña</label><input id="password" name="password" type="password" autocomplete="current-password" [(ngModel)]="password" required maxlength="256">
<button type="submit" [disabled]="busy() || !email || !password">{{busy()?'Ingresando...':'Iniciar sesión'}}</button></form>}
@if(error()){<p role="alert" class="error">{{error()}}</p>}
<footer>Data Salud Perú · v0.1.0</footer></section></main>`})
class App implements OnInit {
 user=signal<User|null>(null); loading=signal(true); busy=signal(false); error=signal(''); email=''; password='';
 constructor(private http:HttpClient){}
 async ngOnInit(){try{this.user.set(await firstValueFrom(this.http.get<User>('/api/auth/me')));}catch{}finally{this.loading.set(false);}}
 async login(){if(this.busy())return;this.busy.set(true);this.error.set('');
 try{this.user.set(await firstValueFrom(this.http.post<User>('/api/auth/login',{email:this.email,password:this.password})));this.password='';}
 catch(e:any){this.error.set(e.status===401?'Correo o contraseña incorrectos':e.status===429?'Demasiados intentos. Inténtalo en un minuto.':'No fue posible conectar con el servicio.');}finally{this.busy.set(false);}}
 async logout(){this.busy.set(true);this.error.set('');try{await firstValueFrom(this.http.post('/api/auth/logout',{}));this.user.set(null);}catch{this.error.set('No fue posible cerrar la sesión.');}finally{this.busy.set(false);}}
}
bootstrapApplication(App,{providers:[provideHttpClient()]});
