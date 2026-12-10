// Importa tablas de producción SUSALUD desde la terminal (útil para archivos nacionales grandes).
// Uso: node dist/production-cli.js [--regions 16|LORETO|todas] [--kind B1|B2|C1|C2|D1|D2|E|G] [--dry-run] archivo.csv.gz [...]
// Sin --regions usa PRODUCTION_REGIONS o, si no existe, Loreto (16). Requiere DATABASE_URL y migraciones aplicadas.
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {parseProduction,parseRegions,summarize} from './production-parser.js';
import {storeProduction} from './production-store.js';

const args=process.argv.slice(2);
const opt=(name:string)=>{const i=args.indexOf(name);if(i<0)return undefined;const v=args[i+1];args.splice(i,2);return v;};
const flag=(name:string)=>{const i=args.indexOf(name);if(i<0)return false;args.splice(i,1);return true;};
const regionsArg=opt('--regions'),kind=opt('--kind'),dry=flag('--dry-run');
if(!args.length){console.error('Uso: production-cli [--regions 16|LORETO|todas] [--kind B1|B2|C1|C2|D1|D2|E|G] [--dry-run] archivo.csv.gz ...');process.exit(2);}
const regions=parseRegions(regionsArg);
const db=dry?null:new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
if(db&&!process.env.DATABASE_URL){console.error('DATABASE_URL requerido');process.exit(2);}
let failed=false;
for(const file of args){
 try{
  const b=await parseProduction(await readFile(file),basename(file),regions,kind);
  console.log(JSON.stringify(summarize(b)));
  if(!db)continue;
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   const r=await storeProduction(c,b,null);
   await c.query("INSERT INTO data_events(actor,source,action,result,details) VALUES('cli','susalud_produccion','importar_produccion',$1,$2)",[r.imports.length?'exitoso':'duplicado',JSON.stringify({filename:b.filename,kind:b.kind,period:b.period,...r,warnings:b.warnings})]);
   await c.query('COMMIT');console.log(JSON.stringify(r));
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }catch(e){failed=true;console.error(file+': '+(e instanceof Error?e.message:String(e)));}
}
await db?.end();
process.exit(failed?1:0);
