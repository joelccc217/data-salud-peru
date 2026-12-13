import Fastify from 'fastify';
import {fieldRoutes} from './field-routes.js';
import {morbidityRoutes} from './morbidity-routes.js';
import {masterCatalogRoutes} from './master-catalog-routes.js';
import {commercialRoutes} from './commercial-groups.js';
import {businessRoutes} from './business-market.js';
import {dataCenterRoutes} from './data-center.js';
import {accreditationRoutes} from './accreditation-routes.js';
import {productionRoutes} from './production-routes.js';
import {hospitalEvolutionRoutes} from './hospital-evolution.js';
import {ipressRoutes} from './ipress-routes.js';
import {indicatorRoutes} from './indicators-routes.js';
import {macroRoutes,scheduleMacro} from './bcrp.js';
import {priceRoutes} from './price-routes.js';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import pg from 'pg';
import {randomBytes, createHash} from 'node:crypto';
import {hashPassword as hash,verifyPassword as verify,PASSWORD_MIN} from './passwords.js';
import {userRoutes} from './users-routes.js';
import {mcpRoutes} from './mcp.js';
import {aiRoutes} from './ai.js';
import {hermesWebhookRoutes,scheduleHermes} from './hermes-webhook.js';
import {readFile,readdir} from 'node:fs/promises';

const db = new pg.Pool({connectionString: process.env.DATABASE_URL, max: 10});
const app = Fastify({logger:true, bodyLimit:16384, trustProxy:false});
const cookieName='dsp_session';
const secure=process.env.COOKIE_SECURE !== 'false';
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
async function migrate() {
 const c=await db.connect();
 try {
  await c.query('BEGIN');
  await c.query('SELECT pg_advisory_xact_lock(21012601)');
  await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const dir=new URL('../migrations/',import.meta.url);
  const files=(await readdir(dir)).filter(f=>/^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();
  const done=new Set((await c.query('SELECT version FROM schema_migrations')).rows.map(r=>r.version as string));
  for(const f of files){
   const version=f.slice(0,-4);
   if(done.has(version))continue;
   app.log.info({migration:version},'applying migration');
   await c.query(await readFile(new URL(f,dir),'utf8'));
   await c.query('INSERT INTO schema_migrations(version) VALUES($1)',[version]);
  }
 const email=process.env.ADMIN_EMAIL?.trim().toLowerCase(), password=process.env.ADMIN_PASSWORD;
  if(email && password){
   if(password.length<12 || password.length>256) throw new Error('ADMIN_PASSWORD must have 12–256 characters');
   await c.query('INSERT INTO users(email,password_hash,role) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING',[email,await hash(password),'admin']);
  }
  await c.query('DELETE FROM sessions WHERE expires_at <= now()');
  await c.query('COMMIT');
 } catch(e){await c.query('ROLLBACK');throw e;} finally{c.release();}
}
await app.register(cookie);
await app.register(rateLimit,{global:false});
app.addHook('onRequest',async(req,reply)=>{
 reply.header('Cache-Control','no-store');
 reply.header('X-Content-Type-Options','nosniff');
 if(req.method==='POST'){
  const origin=req.headers.origin;
  if(origin && origin!==process.env.PUBLIC_ORIGIN) return reply.code(403).send({message:'Origen no permitido'});
 }
});
const dummy=await hash(randomBytes(32).toString('hex'));
app.get('/api/health',async()=>{await db.query('SELECT 1');return {status:'ok'};});
/** Ingreso con DNI (8 dígitos) o correo electrónico en el mismo campo. */
app.post<{Body:{usuario?:string,email?:string,password:string}}>('/api/auth/login',{
 config:{rateLimit:{max:8,timeWindow:'1 minute'}},
 schema:{body:{type:'object',required:['password'],additionalProperties:false,properties:{usuario:{type:'string',minLength:3,maxLength:254},email:{type:'string',minLength:3,maxLength:254},password:{type:'string',minLength:1,maxLength:256}}}}
},async(req,reply)=>{
 const login=(req.body.usuario??req.body.email??'').trim().toLowerCase(),{password}=req.body;
 const {rows}=await db.query(`SELECT id,email,dni,full_name,password_hash,role,active,must_change_password FROM users WHERE ${/^\d{8}$/.test(login)?'dni':'email'}=$1`,[login]);
 const u=rows[0];
 const valid=await verify(password,u?.password_hash??dummy);
 if(!u || !u.active || !valid) return reply.code(401).send({message:'Credenciales incorrectas'});
 const token=randomBytes(32).toString('hex');
 const c=await db.connect();
 try{
 await c.query('BEGIN');
 if(req.cookies[cookieName]) await c.query('DELETE FROM sessions WHERE token_hash=$1',[digest(req.cookies[cookieName])]);
 await c.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '12 hours')",[digest(token),u.id]);
 await c.query('UPDATE users SET last_login_at=now() WHERE id=$1',[u.id]);
 await c.query("INSERT INTO audit_logs(user_id,action) VALUES($1,'login')",[u.id]);
 await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 reply.setCookie(cookieName,token,{path:'/',httpOnly:true,secure,sameSite:'strict',maxAge:43200});
 return {id:u.id,email:u.email,dni:u.dni,full_name:u.full_name,role:u.role,must_change_password:u.must_change_password};
});
const me='SELECT u.id,u.email,u.dni,u.full_name,u.role,u.must_change_password FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active';
app.get('/api/auth/me',async(req,reply)=>{
 const token=req.cookies[cookieName];
 if(!token)return reply.code(401).send({message:'Sesión no válida'});
 const {rows}=await db.query(me,[digest(token)]);
 if(!rows[0])return reply.code(401).send({message:'Sesión no válida'});
 return rows[0];
});
/** Cambio de contraseña propio; obligatorio tras recibir una contraseña temporal. Cierra las demás sesiones. */
app.post<{Body:{actual:string,nueva:string}}>('/api/auth/password',{
 config:{rateLimit:{max:8,timeWindow:'1 minute'}},
 schema:{body:{type:'object',required:['actual','nueva'],additionalProperties:false,properties:{actual:{type:'string',minLength:1,maxLength:256},nueva:{type:'string',minLength:PASSWORD_MIN,maxLength:256}}}}
},async(req,reply)=>{
 const token=req.cookies[cookieName];
 const {rows}=token?await db.query('SELECT u.id,u.password_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active',[digest(token)]):{rows:[]};
 const u=rows[0];if(!u)return reply.code(401).send({message:'Sesión no válida'});
 if(!await verify(req.body.actual,u.password_hash))return reply.code(400).send({message:'La contraseña actual no es correcta'});
 if(req.body.actual===req.body.nueva)return reply.code(400).send({message:'La nueva contraseña debe ser distinta de la actual'});
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  await c.query('UPDATE users SET password_hash=$2,must_change_password=false WHERE id=$1',[u.id,await hash(req.body.nueva)]);
  await c.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2',[u.id,digest(token!)]);
  await c.query("INSERT INTO audit_logs(user_id,action) VALUES($1,'password_change')",[u.id]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 return (await db.query(me,[digest(token!)])).rows[0];
});
app.post('/api/auth/logout',async(req,reply)=>{
 const token=req.cookies[cookieName];
 if(token)await db.query("WITH removed AS (DELETE FROM sessions WHERE token_hash=$1 RETURNING user_id) INSERT INTO audit_logs(user_id,action) SELECT user_id,'logout' FROM removed",[digest(token)]);
 reply.clearCookie(cookieName,{path:'/',httpOnly:true,secure,sameSite:'strict'});
 return {ok:true};
});
if(!process.env.DATABASE_URL || !process.env.PUBLIC_ORIGIN)throw new Error('DATABASE_URL and PUBLIC_ORIGIN required');
await migrate();
accreditationRoutes(app,db);
dataCenterRoutes(app,db);
businessRoutes(app,db);
commercialRoutes(app,db);
productionRoutes(app,db);
hospitalEvolutionRoutes(app,db);
ipressRoutes(app,db);
indicatorRoutes(app,db);
macroRoutes(app,db);
masterCatalogRoutes(app,db);
priceRoutes(app,db);
fieldRoutes(app,db);
userRoutes(app,db);
morbidityRoutes(app,db);
mcpRoutes(app,db);
aiRoutes(app,db);
hermesWebhookRoutes(app,db);
await app.listen({host:'0.0.0.0',port:3000});
scheduleMacro(db,app.log);
scheduleHermes(db,app.log);
