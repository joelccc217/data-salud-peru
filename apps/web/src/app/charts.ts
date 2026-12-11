// ECharts modular: solo se registran los gráficos y componentes usados para mantener el bundle pequeño.
import * as echarts from 'echarts/core';
import {BarChart,LineChart} from 'echarts/charts';
import {GridComponent,TooltipComponent,LegendComponent} from 'echarts/components';
import {CanvasRenderer} from 'echarts/renderers';
echarts.use([BarChart,LineChart,GridComponent,TooltipComponent,LegendComponent,CanvasRenderer]);
export {echarts};
/** Lee un token del tema Material para que los gráficos usen los mismos colores. */
export function token(name:string,fallback:string){return typeof document==='undefined'?fallback:getComputedStyle(document.documentElement).getPropertyValue(name).trim()||fallback;}
