import {Component,OnInit,inject,signal} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatIconModule} from '@angular/material/icon';
import {ErrorNotice} from './error-notice';

type ApiKey={id:string;name:string;prefix:string;created_at:string;last_used_at:string|null;revoked_at:string|null;created_by:string};
const lima=new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});

/** Claves de API de solo lectura para conectar agentes externos (Hermes Agent) al servidor MCP /api/mcp. */
@Component({selector:'app-api-keys',standalone:true,imports:[FormsModule,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatIconModule,ErrorNotice],templateUrl:'./api-keys.html',styleUrls:['./market.css','./users-admin.css','./api-keys.css']})
export class ApiKeys implements OnInit{
 private http=inject(HttpClient);
 keys=signal<ApiKey[]>([]);busy=signal(false);saving=signal(false);error=signal('');notice=signal('');
 /** Clave recién creada: se muestra una sola vez. */
 issued=signal<string|null>(null);
 name='Hermes Agent';
 readonly endpoint=location.origin+'/api/mcp';
 config(secret='${DATA_SALUD_API_KEY}'){return `mcp_servers:\n  data_salud:\n    url: "${this.endpoint}"\n    headers:\n      Authorization: "Bearer ${secret}"`;}
 ngOnInit(){void this.load();}
 when(ts:string|null){return ts?lima.format(new Date(ts)).replace(/\//g,'-').replace(',',''):'Nunca';}
 async load(){this.busy.set(true);this.error.set('');
  try{this.keys.set(await firstValueFrom(this.http.get<ApiKey[]>('/api/admin/api-keys')));}
  catch(e:any){this.error.set(e.error?.message??'No se pudieron cargar las claves.');}finally{this.busy.set(false);}}
 async create(){if(this.saving()||this.name.trim().length<2)return;this.saving.set(true);this.error.set('');this.notice.set('');
  try{const r=await firstValueFrom(this.http.post<{key:ApiKey;secret:string}>('/api/admin/api-keys',{name:this.name.trim()}));
   this.keys.update(l=>[r.key,...l]);this.issued.set(r.secret);}
  catch(e:any){this.error.set(e.error?.message??'No se pudo crear la clave.');}finally{this.saving.set(false);}}
 async revoke(k:ApiKey){if(!confirm(`¿Revocar la clave «${k.name}»? El agente que la use perderá el acceso de inmediato.`))return;this.error.set('');
  try{await firstValueFrom(this.http.post(`/api/admin/api-keys/${k.id}/revoke`,{}));await this.load();}
  catch(e:any){this.error.set(e.error?.message??'No se pudo revocar la clave.');}}
 async copy(text:string){try{await navigator.clipboard.writeText(text);this.notice.set('Copiado al portapapeles.');}catch{this.notice.set('No se pudo copiar; selecciona el texto manualmente.');}}
}
