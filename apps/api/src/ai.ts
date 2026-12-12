import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth} from './data-center.js';

/**
 * Resúmenes con IA mediante una API compatible con OpenAI: Nous Portal (por defecto) o el `hermes proxy`.
 * Variables: AI_API_KEY (obligatoria para activar), AI_MODEL, AI_BASE_URL (por defecto https://inference-api.nousresearch.com/v1).
 * El modelo solo recibe las cifras que la app ya calculó y se le pide no inventar valores.
 */
const base=()=>(process.env.AI_BASE_URL||'https://inference-api.nousresearch.com/v1').replace(/\/$/,'');
const key=()=>process.env.AI_API_KEY??'';
export const aiEnabled=()=>!!key();
const month=/^20\d{2}-(0[1-9]|1[0-2])$/;

async function models():Promise<string[]>{
 const r=await fetch(base()+'/models',{headers:{authorization:'Bearer '+key()},signal:AbortSignal.timeout(15_000)});
 if(!r.ok)return [];const j=await r.json().catch(()=>({}));return Array.isArray(j?.data)?j.data.map((m:{id:string})=>m.id).slice(0,40):[];
}
export async function complete(system:string,user:string):Promise<string>{
 const model=process.env.AI_MODEL;
 if(!model){const m=await models();throw new Error('Falta AI_MODEL en el entorno de la API.'+(m.length?' Modelos disponibles: '+m.join(', '):''));}
 const r=await fetch(base()+'/chat/completions',{method:'POST',signal:AbortSignal.timeout(90_000),
  headers:{'content-type':'application/json',authorization:'Bearer '+key()},
  body:JSON.stringify({model,temperature:0.2,max_tokens:900,messages:[{role:'system',content:system},{role:'user',content:user}]})});
 const j:any=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(`El proveedor de IA respondió ${r.status}: ${String(j?.error?.message??j?.message??'').slice(0,200)}`);
 const text=j?.choices?.[0]?.message?.content;if(typeof text!=='string'||!text.trim())throw new Error('El modelo no devolvió texto');
 return text.replace(/<think>[\s\S]*?<\/think>/g,'').trim();
}

const SYSTEM=`Eres analista de gestión de salud privada en Perú. Escribes en español, claro y breve, para un gerente.
Usa solo las cifras del JSON que recibes; si un dato falta o es null, di que no hay dato, nunca lo estimes ni lo pongas en cero.
Un mes sin reporte es un hueco, no cero. Tablas SUSALUD: B1 consulta externa, B2 consulta ambulatoria por diagnóstico, C1/C2 emergencia, D1/D2 hospitalización, E partos, G procedimientos.
Formato: 3 a 6 viñetas con lo más relevante (posición frente a la competencia del mismo sector, tendencia mensual, capacidad hospitalaria, acreditaciones) y una línea final "A revisar:" con una pregunta o acción concreta.`;

export function aiRoutes(app:FastifyInstance,db:pg.Pool){
 app.get('/api/ia/estado',async(req,reply)=>{if(!await dataAuth(db,req,reply))return;return {enabled:aiEnabled()};});
 // Resumen de la ficha IPRESS: reutiliza /api/ipress/:code con la misma sesión, así el modelo ve exactamente lo que ve el usuario.
 app.get<{Params:{code:string};Querystring:{from?:string;to?:string}}>('/api/ia/ipress/:code',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async(req,reply)=>{
  if(!await dataAuth(db,req,reply))return;
  if(!aiEnabled())return reply.code(503).send({message:'La IA no está configurada: falta AI_API_KEY en la API.'});
  const {from='',to=''}=req.query;if((from||to)&&(!month.test(from)||!month.test(to)))return reply.code(400).send({message:'Usa from/to AAAA-MM'});
  const r=await app.inject({method:'GET',url:`/api/ipress/${encodeURIComponent(req.params.code)}?`+new URLSearchParams(from?{from,to}:{}),
   headers:{cookie:req.headers.cookie??'',authorization:req.headers.authorization??''}});
  if(r.statusCode!==200)return reply.code(r.statusCode).send(JSON.parse(r.body));
  const d=JSON.parse(r.body);
  const input=JSON.stringify({info:d.info,rango:{desde:d.from,hasta:d.to},produccion:d.production,competencia:d.competitors,mensual:d.monthly,hospitalizacion:d.hospital,partos:d.births,personas:d.people,acreditaciones:d.accreditation}).slice(0,24_000);
  try{return {text:await complete(SYSTEM,'Resume esta ficha IPRESS:\n'+input),model:process.env.AI_MODEL,from:d.from,to:d.to};}
  catch(e){req.log.warn({err:e},'ai summary failed');return reply.code(502).send({message:(e as Error).message});}
 });
}
