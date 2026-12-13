import {registerLocaleData} from '@angular/common';
import localeEsPe from '@angular/common/locales/es-PE';
import {Component, OnInit, signal, inject, effect, DestroyRef, LOCALE_ID} from '@angular/core';
import {Title} from '@angular/platform-browser';
import {bootstrapApplication} from '@angular/platform-browser';
import {FormsModule} from '@angular/forms';
import {HttpClient, provideHttpClient, withInterceptors} from '@angular/common/http';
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
import {FieldIntelligence} from './app/field-intelligence';
import {MorbidityExplorer} from './app/morbidity-explorer';
import {Market} from './app/market';
import {ProductionAnalysis} from './app/production-analysis';
import {DataCenter} from './app/data-center';
import {UrlState} from './app/url-state';
import {GlobalFilters} from './app/filters';
import {IpressProfile} from './app/ipress-profile';
import {HomeSummary} from './app/home-summary';
import {UsersAdmin} from './app/users-admin';
import {PurchasePrices} from './app/purchase-prices';
import {SessionEvents, sessionInterceptor} from './app/session';
import {cacheInterceptor} from './app/http-cache';
type Page='prices'|'users'|'home'|'accreditations'|'production'|'data-center'|'field'|'morbidity'|'ipress';
const routes:Record<Page,{path:string;title:string}>={home:{path:'/',title:'Inicio'},field:{path:'/campo',title:'Inteligencia de campo'},morbidity:{path:'/morbilidad',title:'Explorador de morbilidad'},accreditations:{path:'/mercado',title:'Mercado sanitario'},ipress:{path:'/ipress',title:'Ficha IPRESS'},production:{path:'/produccion',title:'Producción asistencial'},prices:{path:'/precios',title:'Precios de compra'},'data-center':{path:'/centro-datos',title:'Centro de datos'},users:{path:'/usuarios',title:'Usuarios'}};
/** Menú lateral: análisis primero; campo y administración aparte. */
const nav:{label:string;admin?:boolean;items:{page:Page;icon:string}[]}[]=[
 {label:'ANÁLISIS',items:[{page:'home',icon:'home'},{page:'accreditations',icon:'analytics'},{page:'production',icon:'medical_services'},{page:'morbidity',icon:'query_stats'},{page:'ipress',icon:'local_hospital'}]},
 {label:'COMPRAS',items:[{page:'prices',icon:'sell'}]},
 {label:'CAMPO',items:[{page:'field',icon:'qr_code_scanner'}]},
 {label:'ADMINISTRACIÓN',admin:true,items:[{page:'data-center',icon:'storage'},{page:'users',icon:'manage_accounts'}]}];
const sections:Partial<Record<Page,string>>={accreditations:'Análisis',production:'Análisis',morbidity:'Análisis',ipress:'Análisis',prices:'Compras',field:'Campo','data-center':'Administración',users:'Administración'};
const filtered:Page[]=['home','accreditations','production','morbidity','ipress'];
const pageFor=(path:string)=>(Object.keys(routes) as Page[]).find(p=>routes[p].path===path.replace(/\/+$/,'')||(p==='home'&&path==='/'));
type User={id:string,email:string|null,dni:string|null,full_name:string|null,role:string,must_change_password:boolean};
@Component({selector:'app-root',standalone:true,imports:[FormsModule,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatToolbarModule,MatSidenavModule,MatListModule,MatIconModule,MatProgressSpinnerModule,MatMenuModule,Market,ProductionAnalysis,DataCenter,FieldIntelligence,MorbidityExplorer,IpressProfile,HomeSummary,UsersAdmin,PurchasePrices],templateUrl:'./app/app.html'})
class App implements OnInit {
 user=signal<User|null>(null); loading=signal(true); busy=signal(false); error=signal(''); email=''; password='';
 /** Cambio de contraseña: obligatorio con contraseña temporal, opcional desde el menú de cuenta. */
 changing=signal(false); pw={actual:'',nueva:'',repetir:''}; pwError=signal('');
 showPassword=signal(false); togglePassword=(value:boolean)=>!value; page=signal<Page>('home'); mobileOpen=signal(false); desktopOpen=signal(true);
 mobile=toSignal(inject(BreakpointObserver).observe('(max-width: 959px)').pipe(map(x=>x.matches)),{initialValue:true});
 private url=inject(UrlState);private title=inject(Title);private filters=inject(GlobalFilters);
 constructor(private http:HttpClient){
  this.syncPage();
  const sub=this.url.popped.subscribe(()=>this.syncPage()),opened=this.url.opened.subscribe(()=>{this.syncPage();this.mobileOpen.set(false);});inject(DestroyRef).onDestroy(()=>{sub.unsubscribe();opened.unsubscribe();});
  const session=inject(SessionEvents);
  effect(()=>{if(session.expired()&&this.user()){this.user.set(null);this.password='';this.error.set('Tu sesión expiró. Inicia sesión para continuar donde estabas.');}if(session.expired())session.expired.set(false);});
 }
 /** La pantalla sale de la URL: permite recargar, usar Atrás/Adelante y compartir enlaces. */
 private syncPage(){const path=this.url.path();let page=pageFor(path)??'home';if((page==='data-center'||page==='users')&&this.user()&&this.user()!.role!=='admin')page='home';if(path!==routes[page].path)this.url.replacePath(routes[page].path);this.page.set(page);this.title.setTitle(routes[page].title+' · Data Salud Perú');}
 /** Las vistas de análisis reciben los filtros globales (región, rango, sector, IAFAS) en el enlace. */
 private query(page:Page){return filtered.includes(page)?this.filters.query():'';}
 href(page:Page){const q=this.query(page);return routes[page].path+(q?'?'+q:'');}
 /** Clic normal navega dentro de la app; Ctrl/Cmd/Shift o botón central abren en otra pestaña. */
 follow(e:MouseEvent,page:Page){if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();this.navigate(page);}
 navigate(page:Page){this.url.go(routes[page].path,this.query(page));this.page.set(page);this.title.setTitle(routes[page].title+' · Data Salud Perú');this.mobileOpen.set(false);}
 readonly routes=routes;
 get nav(){return nav.filter(g=>!g.admin||this.user()?.role==='admin');}
 /** Título de la barra superior: sección / vista. */
 get heading(){const p=this.page(),s=sections[p];return (s?s+' / ':'')+routes[p].title;}
 readonly dcGroups=[
 {label:'Gestión',items:[{key:'resumen',label:'Resumen'},{key:'importaciones',label:'Importaciones y archivos'},{key:'nueva-carga',label:'Nueva carga'}]},
 {label:'Fuentes y clasificación',items:[{key:'fuentes',label:'Acreditaciones'},{key:'subcoberturas',label:'Subcoberturas'},{key:'produccion',label:'Producción SUSALUD'},{key:'catalogos',label:'Catálogos maestros'},{key:'grupos',label:'Constructor de grupos'},{key:'bcrp',label:'Series BCRP'}]},
 {label:'Control',items:[{key:'auditoria',label:'Auditoría'},{key:'integraciones',label:'Integraciones (Hermes)'}]}];
 dcHref(key:string){return '/centro-datos'+(key==='resumen'?'':'?pestana='+key);}
 dcActive(key:string){const k=this.url.params().get('pestana')||'resumen';return ({archivos:'importaciones',almacenamiento:'resumen'} as Record<string,string>)[k]===key||k===key;}
 followDc(e:MouseEvent,key:string){this.url.follow(e,this.dcHref(key));}
 toggleNav(){if(this.mobile())this.mobileOpen.update(x=>!x);else this.desktopOpen.update(x=>!x);}
 async ngOnInit(){try{this.user.set(await firstValueFrom(this.http.get<User>('/api/auth/me')));this.syncPage();}catch{}finally{this.loading.set(false);}}
 async login(){if(this.busy())return;this.busy.set(true);this.error.set('');
 try{this.user.set(await firstValueFrom(this.http.post<User>('/api/auth/login',{usuario:this.email,password:this.password})));this.syncPage();this.password='';this.showPassword.set(false);}
 catch(e:any){this.error.set(e.status===401?'DNI, correo o contraseña incorrectos':e.status===429?'Demasiados intentos. Inténtalo en un minuto.':'No fue posible conectar con el servicio.');}finally{this.busy.set(false);}}
 async changePassword(){if(this.busy())return;const {actual,nueva,repetir}=this.pw;
  if(nueva.length<10){this.pwError.set('La nueva contraseña debe tener al menos 10 caracteres.');return;}
  if(nueva!==repetir){this.pwError.set('Las contraseñas no coinciden.');return;}
  this.busy.set(true);this.pwError.set('');
  try{this.user.set(await firstValueFrom(this.http.post<User>('/api/auth/password',{actual,nueva})));this.pw={actual:'',nueva:'',repetir:''};this.changing.set(false);this.syncPage();}
  catch(e:any){this.pwError.set(e.error?.message??'No se pudo cambiar la contraseña.');}finally{this.busy.set(false);}}
 cancelPassword(){this.pw={actual:'',nueva:'',repetir:''};this.pwError.set('');this.changing.set(false);}
 async logout(){this.busy.set(true);this.error.set('');try{await firstValueFrom(this.http.post('/api/auth/logout',{}));this.user.set(null);this.navigate('home');}catch{this.error.set('No fue posible cerrar la sesión.');}finally{this.busy.set(false);}}
}
registerLocaleData(localeEsPe);
bootstrapApplication(App,{providers:[provideHttpClient(withInterceptors([sessionInterceptor,cacheInterceptor])),provideAnimationsAsync(),{provide:LOCALE_ID,useValue:'es-PE'}]});
