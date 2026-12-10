// Guarda un ProductionBundle: un corte por departamento, reemplazando el corte activo del mismo tipo/mes/departamento.
import type pg from 'pg';
import {PRODUCTION_PARSER_VERSION,type ProductionBundle} from './production-parser.js';

export type StoredImport={id:string;region:string;region_code:string;replaced:string|null;facts:number;total:number};
export type StoreResult={imports:StoredImport[];skipped:{region:string;reason:string}[]};

const CHUNK=20000;
export async function storeProduction(c:pg.PoolClient,b:ProductionBundle,userId:string|null):Promise<StoreResult>{
 const period=b.period+'-01';
 await c.query('INSERT INTO production_files(sha256,kind,period,filename,original,created_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(sha256) DO NOTHING',[b.sha256,b.kind,period,b.filename,b.original,userId]);
 const result:StoreResult={imports:[],skipped:[]};
 for(const r of [...b.regions.values()].sort((x,y)=>x.code.localeCompare(y.code))){
  const current=await c.query('SELECT id,file_sha256,parser_version FROM production_imports WHERE kind=$1 AND period=$2 AND region_code=$3 AND active FOR UPDATE',[b.kind,period,r.code]);
  const prev=current.rows[0];
  if(prev&&prev.file_sha256===b.sha256&&prev.parser_version===PRODUCTION_PARSER_VERSION){result.skipped.push({region:r.name,reason:'El mismo archivo ya está activo para esta región y mes'});continue;}
  if(prev)await c.query('UPDATE production_imports SET active=false WHERE id=$1',[prev.id]);
  const ipress=[...r.ipress.values()];
  const facts=b.kind==='E'?r.births.size:r.morbidity.size;
  const ins=await c.query(`INSERT INTO production_imports(kind,period,region_code,region,file_sha256,parser_version,rows_read,facts,total,ipress_reported,ipress_not_reported,warnings,created_by)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
   [b.kind,period,r.code,r.name,b.sha256,PRODUCTION_PARSER_VERSION,r.rowsRead,facts,r.total,ipress.filter(i=>i.status==='reporto').length,ipress.filter(i=>i.status!=='reporto').length,JSON.stringify([...b.warnings,...r.warnings]),userId]);
  const id=ins.rows[0].id as string;
  if(prev)await c.query('UPDATE production_imports SET replaced_by=$2 WHERE id=$1',[prev.id,id]);
  await c.query(`INSERT INTO production_ipress(import_id,ipress_code,name,sector,categoria,ubigeo,departamento,provincia,distrito,status)
   SELECT $1,* FROM unnest($2::text[],$3::text[],$4::text[],$5::text[],$6::text[],$7::text[],$8::text[],$9::text[],$10::text[])`,
   [id,...(['ipress_code','name','sector','categoria','ubigeo','departamento','provincia','distrito','status'] as const).map(k=>ipress.map(i=>i[k]))]);
  if(b.kind==='E'){
   const rows=[...r.births.entries()];
   for(let i=0;i<rows.length;i+=CHUNK){const s=rows.slice(i,i+CHUNK);
    await c.query('INSERT INTO production_births(import_id,ipress_code,tipo_parto,partos,vivos,muertos) SELECT $1,* FROM unnest($2::text[],$3::int2[],$4::int[],$5::int[],$6::int[])',
     [id,s.map(([k])=>k.split('|')[0]),s.map(([k])=>Number(k.split('|')[1])),s.map(([,v])=>v.partos),s.map(([,v])=>v.vivos),s.map(([,v])=>v.muertos)]);}
  }else{
   const rows=[...r.morbidity.entries()];
   for(let i=0;i<rows.length;i+=CHUNK){const s=rows.slice(i,i+CHUNK).map(([k,v])=>[...k.split('|'),v] as [string,string,string,string,number]);
    await c.query('INSERT INTO production_morbidity(import_id,ipress_code,sexo,grupo_edad,cie10,atendidos) SELECT $1,* FROM unnest($2::text[],$3::int2[],$4::int2[],$5::text[],$6::int[])',
     [id,s.map(x=>x[0]),s.map(x=>Number(x[1])),s.map(x=>Number(x[2])),s.map(x=>x[3]),s.map(x=>x[4])]);}
  }
  await c.query('SELECT refresh_production_catalogs($1)',[id]);
  result.imports.push({id,region:r.name,region_code:r.code,replaced:prev?.id??null,facts,total:r.total});
 }
 if(b.cie10.size){const e=[...b.cie10.entries()];
  await c.query('INSERT INTO cie10(code,name) SELECT * FROM unnest($1::text[],$2::text[]) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,updated_at=now() WHERE cie10.name<>EXCLUDED.name',[e.map(x=>x[0]),e.map(x=>x[1])]);}
 return result;
}
