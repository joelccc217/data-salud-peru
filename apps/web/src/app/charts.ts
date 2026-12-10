// ECharts modular: solo se registran los gráficos y componentes usados para mantener el bundle pequeño.
import * as echarts from 'echarts/core';
import {BarChart} from 'echarts/charts';
import {GridComponent,TooltipComponent} from 'echarts/components';
import {CanvasRenderer} from 'echarts/renderers';
echarts.use([BarChart,GridComponent,TooltipComponent,CanvasRenderer]);
export {echarts};
/** Lee un token del tema Material para que los gráficos usen los mismos colores. */
export function token(name:string,fallback:string){return typeof document==='undefined'?fallback:getComputedStyle(document.documentElement).getPropertyValue(name).trim()||fallback;}
