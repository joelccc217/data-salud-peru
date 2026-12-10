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
 /** Emite cuando una vista abre otra pantalla con open() (enlace interno). */
 readonly opened=new Subject<void>();
 /** Cambia de pantalla creando una entrada en el historial; query lleva los filtros globales y de destino. */
 go(path:string,query=''){if(this.location.path()!==path+(query?'?'+query:''))this.location.go(path,query);}
 /** Abre otra pantalla (o la misma con otros filtros) desde un enlace dentro de una vista. */
 open(path:string,query=''){this.go(path,query);this.opened.next();}
 /** Clic normal navega dentro de la app; Ctrl/Cmd/Shift o botón central siguen el href (otra pestaña). */
 follow(e:MouseEvent,href:string){if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();const [path,query]=href.split('?');this.open(path,query??'');}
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
