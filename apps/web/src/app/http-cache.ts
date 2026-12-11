import {HttpInterceptorFn,HttpResponse} from '@angular/common/http';
import {of,tap,shareReplay,type Observable} from 'rxjs';
import type {HttpEvent} from '@angular/common/http';

/**
 * Caché en memoria de consultas GET de análisis: volver a una vista o cambiar de pestaña no repite la consulta.
 * Dura 3 minutos y se vacía con cualquier POST/PUT/DELETE (importaciones, clasificaciones, login/logout).
 * No se guardan sesión, Centro de datos ni Inteligencia de campo, que deben verse siempre al día.
 */
const TTL=3*60_000,MAX=200;
const skip=/^\/api\/(auth|data-center|campo|commercial-groups)\b/;
const store=new Map<string,{at:number;res:HttpResponse<unknown>}>();
const pending=new Map<string,Observable<HttpEvent<unknown>>>();
export const cacheInterceptor:HttpInterceptorFn=(req,next)=>{
 if(req.method!=='GET'){store.clear();pending.clear();return next(req);}
 if(!req.url.startsWith('/api/')||skip.test(req.url)||req.responseType!=='json')return next(req);
 const key=req.urlWithParams,hit=store.get(key);
 if(hit&&Date.now()-hit.at<TTL)return of(hit.res.clone());
 // Dos vistas que piden lo mismo a la vez comparten la misma respuesta.
 const running=pending.get(key);if(running)return running;
 const r=next(req).pipe(tap({next:e=>{if(e instanceof HttpResponse&&e.ok){if(store.size>=MAX)store.delete(store.keys().next().value!);store.set(key,{at:Date.now(),res:e});}},finalize:()=>pending.delete(key)}),shareReplay(1));
 pending.set(key,r);return r;
};
