import {Component,input} from '@angular/core';

/** Esqueleto de la primera carga: reserva el espacio del tablero para evitar saltos de diseño. */
@Component({selector:'app-loading-skeleton',standalone:true,
 template:`<div class="sk" role="status" [attr.aria-label]="label()">
<div class="sk-row">@for(i of kpis;track i){<div class="sk-block sk-kpi"></div>}</div>
<div class="sk-board"><div class="sk-block sk-panel"></div><div class="sk-stack"><div class="sk-block sk-panel"></div><div class="sk-block sk-short"></div></div></div></div>`,
 styles:`.sk{display:grid;gap:12px}.sk-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,135px),1fr));gap:8px 16px}
.sk-board{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}.sk-stack{display:grid;gap:12px}
.sk-block{border-radius:12px;background:var(--mat-sys-surface-container-high);animation:sk-pulse 1.4s ease-in-out infinite}
.sk-kpi{height:56px}.sk-panel{height:320px}.sk-short{height:160px}
@media (min-width:1050px){.sk-board{grid-template-columns:minmax(340px,1fr) minmax(0,2fr)}}
@media (prefers-reduced-motion:reduce){.sk-block{animation:none}}
@keyframes sk-pulse{50%{opacity:.45}}`})
export class LoadingSkeleton{label=input('Cargando datos');kpis=[1,2,3,4,5];}
