import {registerLocaleData} from '@angular/common';
import localeEsPe from '@angular/common/locales/es-PE';
import {Component, OnInit, signal, inject, LOCALE_ID} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {FormsModule} from '@angular/forms';
import {HttpClient, provideHttpClient} from '@angular/common/http';
import {provideAnimationsAsync} from '@angular/platform-browser/animations/async';
import {BreakpointObserver} from '@angular/cdk/layout';
import {toSignal} from '@angular/core/rxjs-interop';
import {firstValueFrom, map} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatToolbarModule} from '@angular/material/toolbar';
import {MatSidenavModule} from '@angular/material/sidenav';
import {MatListModule} from '@angular/material/list';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressSpinnerModule} from '@angular/material/progress-spinner';
import {MatMenuModule} from '@angular/material/menu';
import {Showcase} from './app/showcase';
import {Market} from './app/market';
import {ProductionAnalysis} from './app/production-analysis';
import {DataCenter} from './app/data-center';
type User={id:string,email:string,role:string};
@Component({selector:'app-root',standalone:true,imports:[FormsModule,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatToolbarModule,MatSidenavModule,MatListModule,MatIconModule,MatProgressSpinnerModule,MatMenuModule,Showcase,Market,ProductionAnalysis,DataCenter],templateUrl:'./app/app.html'})
class App implements OnInit {
 user=signal<User|null>(null); loading=signal(true); busy=signal(false); error=signal(''); email=''; password='';
 showPassword=signal(false); togglePassword=(value:boolean)=>!value; page=signal<'home'|'components'|'accreditations'|'production'|'data-center'>('home'); mobileOpen=signal(false); desktopOpen=signal(true);
 mobile=toSignal(inject(BreakpointObserver).observe('(max-width: 959px)').pipe(map(x=>x.matches)),{initialValue:true});
 constructor(private http:HttpClient){}
 navigate(page:'home'|'components'|'accreditations'|'production'|'data-center'){this.page.set(page);this.mobileOpen.set(false);}
 toggleNav(){if(this.mobile())this.mobileOpen.update(x=>!x);else this.desktopOpen.update(x=>!x);}
 async ngOnInit(){try{this.user.set(await firstValueFrom(this.http.get<User>('/api/auth/me')));}catch{}finally{this.loading.set(false);}}
 async login(){if(this.busy())return;this.busy.set(true);this.error.set('');
 try{this.user.set(await firstValueFrom(this.http.post<User>('/api/auth/login',{email:this.email,password:this.password})));this.password='';this.showPassword.set(false);}
 catch(e:any){this.error.set(e.status===401?'Correo o contraseña incorrectos':e.status===429?'Demasiados intentos. Inténtalo en un minuto.':'No fue posible conectar con el servicio.');}finally{this.busy.set(false);}}
 async logout(){this.busy.set(true);this.error.set('');try{await firstValueFrom(this.http.post('/api/auth/logout',{}));this.user.set(null);this.navigate('home');}catch{this.error.set('No fue posible cerrar la sesión.');}finally{this.busy.set(false);}}
}
registerLocaleData(localeEsPe);
bootstrapApplication(App,{providers:[provideHttpClient(),provideAnimationsAsync(),{provide:LOCALE_ID,useValue:'es-PE'}]});
