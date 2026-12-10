import {Injectable,inject,signal} from '@angular/core';
import {HttpErrorResponse,HttpInterceptorFn} from '@angular/common/http';
import {catchError,throwError} from 'rxjs';

@Injectable({providedIn:'root'})
export class SessionEvents{readonly expired=signal(false);}

/** Un 401 fuera del login indica sesión vencida: se avisa al shell para pedir login sin perder la URL actual. */
export const sessionInterceptor:HttpInterceptorFn=(req,next)=>{
 const events=inject(SessionEvents);
 return next(req).pipe(catchError((e:unknown)=>{
  if(e instanceof HttpErrorResponse&&e.status===401&&!req.url.startsWith('/api/auth/'))events.expired.set(true);
  return throwError(()=>e);
 }));
};
