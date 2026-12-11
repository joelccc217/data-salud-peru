import {Component,OnInit,inject,signal} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {FormsModule,type NgForm} from '@angular/forms';
import {firstValueFrom} from 'rxjs';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatIconModule} from '@angular/material/icon';
import {MatSlideToggleModule} from '@angular/material/slide-toggle';
import {ErrorNotice} from './error-notice';

export type AdminUser={id:string;dni:string|null;full_name:string|null;email:string|null;role:'admin'|'user';active:boolean;must_change_password:boolean;created_at:string;last_login_at:string|null};
const lima=new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});

/** Alta de usuarios por DNI con contraseña temporal de un solo uso, y control de rol y acceso. */
@Component({selector:'app-users-admin',standalone:true,imports:[FormsModule,MatButtonModule,MatCardModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatIconModule,MatSlideToggleModule,ErrorNotice],templateUrl:'./users-admin.html',styleUrls:['./market.css','./ipress-profile.css','./users-admin.css']})
export class UsersAdmin implements OnInit{
 private http=inject(HttpClient);
 users=signal<AdminUser[]>([]);busy=signal(false);error=signal('');notice=signal('');
 form={dni:'',full_name:'',email:'',role:'user' as 'admin'|'user'};saving=signal(false);
 /** Credencial recién generada: se muestra una sola vez para entregarla al usuario. */
 issued=signal<{login:string;name:string;password:string}|null>(null);
 query='';
 /** Usuario en edición: reutiliza el formulario de alta. */
 editing=signal<AdminUser|null>(null);
 ngOnInit(){void this.load();}
 dniValid(){return /^\d{8}$/.test(this.form.dni)&&this.form.dni!=='00000000';}
 /** Una cuenta antigua solo con correo puede seguir sin DNI al editarla. */
 dniOk(){return this.dniValid()||(!!this.editing()&&!this.editing()!.dni&&this.form.dni==='');}
 edit(u:AdminUser){this.editing.set(u);this.issued.set(null);this.error.set('');this.notice.set('');
  this.form={dni:u.dni??'',full_name:u.full_name??'',email:u.email??'',role:u.role};
  document.querySelector('app-users-admin form')?.scrollIntoView({behavior:'smooth',block:'center'});}
 cancelEdit(f:NgForm){this.editing.set(null);this.form={dni:'',full_name:'',email:'',role:'user'};f.resetForm(this.form);}
 submit(f:NgForm){return this.editing()?this.saveEdit(f):this.create(f);}
 async saveEdit(f:NgForm){const u=this.editing();if(!u||this.saving()||!this.dniOk())return;this.saving.set(true);this.error.set('');this.notice.set('');
  // Solo se envía lo que cambió.
  const patch:Record<string,unknown>={},email=this.form.email.trim().toLowerCase()||null,name=this.form.full_name.trim().replace(/\s+/g,' ');
  if(this.form.dni&&this.form.dni!==u.dni)patch['dni']=this.form.dni;
  if(name!==(u.full_name??''))patch['full_name']=name;
  if(email!==u.email)patch['email']=email;
  if(this.form.role!==u.role)patch['role']=this.form.role;
  if(!Object.keys(patch).length){this.cancelEdit(f);return this.saving.set(false);}
  try{const r=await firstValueFrom(this.http.patch<AdminUser>('/api/admin/users/'+u.id,patch));this.users.update(l=>l.map(x=>x.id===r.id?r:x));
   this.notice.set(`Datos de ${r.full_name??r.dni??r.email} actualizados.`);this.cancelEdit(f);}
  catch(e:any){this.error.set(e.error?.message??'No se pudo actualizar el usuario.');}finally{this.saving.set(false);}}
 /** Solo dígitos: se limpia el propio campo para que lo tecleado y lo validado coincidan. */
 onlyDigits(el:HTMLInputElement){el.value=el.value.replace(/\D/g,'').slice(0,8);this.form.dni=el.value;}
 when(ts:string|null){return ts?lima.format(new Date(ts)).replace(/\//g,'-').replace(',',''):'Nunca';}
 visible(){const q=this.query.trim().toLowerCase();return q?this.users().filter(u=>[u.dni,u.full_name,u.email].some(x=>x?.toLowerCase().includes(q))):this.users();}
 async load(){this.busy.set(true);this.error.set('');
  try{this.users.set(await firstValueFrom(this.http.get<AdminUser[]>('/api/admin/users')));}
  catch(e:any){this.error.set(e.error?.message??'No se pudo cargar la lista de usuarios.');}finally{this.busy.set(false);}}
 async create(f:NgForm){if(this.saving()||!this.dniValid())return;this.saving.set(true);this.error.set('');this.notice.set('');this.issued.set(null);
  try{const r=await firstValueFrom(this.http.post<{user:AdminUser;temporaryPassword:string}>('/api/admin/users',{dni:this.form.dni,full_name:this.form.full_name,email:this.form.email.trim()||null,role:this.form.role}));
   this.users.update(l=>[r.user,...l]);this.issued.set({login:r.user.dni!,name:r.user.full_name??'',password:r.temporaryPassword});
   this.form={dni:'',full_name:'',email:'',role:'user'};f.resetForm(this.form);}
  catch(e:any){this.error.set(e.error?.message??'No se pudo crear el usuario.');}finally{this.saving.set(false);}}
 async update(u:AdminUser,patch:Partial<Pick<AdminUser,'role'|'active'>>){this.error.set('');this.notice.set('');
  try{const r=await firstValueFrom(this.http.patch<AdminUser>('/api/admin/users/'+u.id,patch));this.users.update(l=>l.map(x=>x.id===r.id?r:x));}
  catch(e:any){this.error.set(e.error?.message??'No se pudo actualizar el usuario.');await this.load();}}
 async reset(u:AdminUser){if(!confirm(`¿Generar una nueva contraseña temporal para ${u.full_name??u.dni??u.email}? Se cerrarán sus sesiones abiertas.`))return;
  this.error.set('');this.issued.set(null);
  try{const r=await firstValueFrom(this.http.post<{temporaryPassword:string}>(`/api/admin/users/${u.id}/reset-password`,{}));
   this.issued.set({login:u.dni??u.email??'',name:u.full_name??'',password:r.temporaryPassword});this.users.update(l=>l.map(x=>x.id===u.id?{...x,must_change_password:true}:x));}
  catch(e:any){this.error.set(e.error?.message??'No se pudo restablecer la contraseña.');}}
 async copy(text:string){try{await navigator.clipboard.writeText(text);this.notice.set('Copiado al portapapeles.');}catch{this.notice.set('No se pudo copiar; selecciona el texto manualmente.');}}
}
