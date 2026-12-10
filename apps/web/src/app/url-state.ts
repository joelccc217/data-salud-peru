import {Injectable,inject} from '@angular/core';
import {Location} from '@angular/common';
import {Subject} from 'rxjs';

export type UrlValue=string|string[]|boolean|null|undefined;

/** Estado de la vista en la URL: ruta = pantalla, query params = filtros (enlace compartible). */
@Injectable({providedIn:'root'})
export class UrlState{
 private location=inject(Location);
 /** Emite al navegar con Atrás/Adelante del navegador. */
 readonly popped=new Subject<void>();
 constructor(){this.location.subscribe(()=>this.popped.next());}
 path(){return this.location.path().split('?')[0]||'/';}
 params(){return new URLSearchParams(this.location.path().split('?')[1]??'');}
 /** Cambia de pantalla creando una entrada en el historial; los filtros de la pantalla anterior no se arrastran. */
 go(path:string){if(this.path()!==path)this.location.go(path);}
 /** Corrige la ruta sin crear entrada en el historial (ruta desconocida o sin permiso). */
 replacePath(path:string){this.location.replaceState(path,path===this.path()?this.params().toString():'');}
 /** Actualiza filtros sin crear entradas en el historial; vacíos y false se omiten. */
 patch(values:Record<string,UrlValue>){
  const q=this.params();
  for(const [k,v] of Object.entries(values)){q.delete(k);for(const x of Array.isArray(v)?v:[v])if(x!==null&&x!==undefined&&x!==false&&x!=='')q.append(k,x===true?'1':x);}
  const next=q.toString(),path=this.path();
  if(this.location.path()!==path+(next?'?'+next:''))this.location.replaceState(path,next);
 }
}
