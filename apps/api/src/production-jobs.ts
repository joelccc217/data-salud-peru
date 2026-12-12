// Cola de trabajos de producción SUSALUD: previsualizar e importar corren de a uno (B2 nacional usa ~1,6 GB de RAM)
// y en segundo plano, para que una carga larga no dependa del tiempo de espera del proxy. El navegador consulta el estado.
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export type JobStatus='queued'|'running'|'done'|'error';
export type Job={id:string;user:string;action:'preview'|'import';filename:string;status:JobStatus;position:number;result?:unknown;message?:string;createdAt:number;finishedAt?:number};

const jobs=new Map<string,Job>();
let chain:Promise<void>=Promise.resolve(),seq=0,started=0;
const KEEP=60*60_000;

/** Encola un trabajo; se ejecuta cuando terminan los anteriores. Devuelve el trabajo para consultarlo con getJob. */
export function enqueue(user:string,action:Job['action'],filename:string,run:()=>Promise<unknown>):Job{
 const now=Date.now();
 for(const [id,j] of jobs)if(j.finishedAt&&now-j.finishedAt>KEEP)jobs.delete(id);
 const job:Job={id:randomUUID(),user,action,filename,status:'queued',position:++seq,createdAt:now};
 jobs.set(job.id,job);
 chain=chain.then(async()=>{
  job.status='running';started=job.position;
  try{job.result=await run();job.status='done';}
  catch(e){job.status='error';job.message=e instanceof Error?e.message:'No se pudo procesar el archivo';}
  finally{job.finishedAt=Date.now();}
 });
 return job;
}

/** Estado público de un trabajo: cuántos hay delante si sigue en cola. */
export function getJob(id:string,user:string){
 const j=jobs.get(id);if(!j||j.user!==user)return null;
 const ahead=j.status==='queued'?[...jobs.values()].filter(x=>x.position<j.position&&(x.status==='queued'||x.status==='running')).length:0;
 return {id:j.id,action:j.action,filename:j.filename,status:j.status,ahead,result:j.result,message:j.message};
}

// El archivo previsualizado queda en disco (no en RAM) hasta que se importa: el navegador no lo vuelve a subir.
const DIR=join(tmpdir(),'dsp-produccion');
const STAGE_TTL=6*60*60_000;
const staged=(sha:string)=>join(DIR,sha+'.bin');
export const validSha=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);

export async function stage(sha:string,body:Buffer){
 await mkdir(DIR,{recursive:true});
 await writeFile(staged(sha),body);
 // Limpieza perezosa de previsualizaciones que nunca se importaron.
 const now=Date.now();
 for(const f of await readdir(DIR).catch(()=>[] as string[])){
  const p=join(DIR,f);const s=await stat(p).catch(()=>null);
  if(s&&now-s.mtimeMs>STAGE_TTL)await rm(p,{force:true});
 }
}
export async function readStaged(sha:string){
 try{return await readFile(staged(sha));}
 catch{throw new Error('La previsualización expiró o el servidor se reinició. Vuelve a elegir el archivo.');}
}
export const dropStaged=(sha:string)=>rm(staged(sha),{force:true});
