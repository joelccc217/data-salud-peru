import Fastify from 'fastify';
import {fieldRoutes} from './field-routes.js';
import {morbidityRoutes} from './morbidity-routes.js';
import {masterCatalogRoutes} from './master-catalog-routes.js';
import {commercialRoutes} from './commercial-groups.js';
import {businessRoutes} from './business-market.js';
import {dataCenterRoutes} from './data-center.js';
import {marketRoutes} from './market.js';
import {accreditationRoutes} from './accreditation-routes.js';
import {productionRoutes} from './production-routes.js';
import {ipressRoutes} from './ipress-routes.js';
import {indicatorRoutes} from './indicators-routes.js';
import {macroRoutes,scheduleMacro} from './bcrp.js';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import pg from 'pg';
import {randomBytes, scrypt, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {readFile,readdir} from 'node:fs/promises';

const derive = promisify(scrypt);
const db = new pg.Pool({connectionString: process.env.DATABASE_URL, max: 10});
const app = Fastify({logger:true, bodyLimit:16384, trustProxy:false});
const cookieName='dsp_session';
const secure=process.env.COOKIE_SECURE !== 'false';
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
async function hash(password:string) {
 const salt=randomBytes(16).toString('hex');
 const key=await derive(password,salt,64) as Buffer;
 return salt+':'+key.toString('hex');
}
async function verify(password:string, stored:string) {
 const [salt,key]=stored.split(':');
 const actual=await derive(password,salt,64) as Buffer;
 const expected=Buffer.from(key,'hex');
 return actual.length===expected.length && timingSafeEqual(actual,expected);
}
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
app.post<{Body:{email:string,password:string}}>('/api/auth/login',{
 config:{rateLimit:{max:8,timeWindow:'1 minute'}},
 schema:{body:{type:'object',required:['email','password'],additionalProperties:false,properties:{email:{type:'string',minLength:3,maxLength:254},password:{type:'string',minLength:1,maxLength:256}}}}
},async(req,reply)=>{
 const {email,password}=req.body;
 const {rows}=await db.query('SELECT id,email,password_hash,role,active FROM users WHERE email=$1',[email.trim().toLowerCase()]);
 const u=rows[0];
 const valid=await verify(password,u?.password_hash??dummy);
 if(!u || !u.active || !valid) return reply.code(401).send({message:'Credenciales incorrectas'});
 const token=randomBytes(32).toString('hex');
 const c=await db.connect();
 try{
 await c.query('BEGIN');
 if(req.cookies[cookieName]) await c.query('DELETE FROM sessions WHERE token_hash=$1',[digest(req.cookies[cookieName])]);
 await c.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '12 hours')",[digest(token),u.id]);
 await c.query("INSERT INTO audit_logs(user_id,action) VALUES($1,'login')",[u.id]);
 await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 reply.setCookie(cookieName,token,{path:'/',httpOnly:true,secure,sameSite:'strict',maxAge:43200});
 return {id:u.id,email:u.email,role:u.role};
});
app.get('/api/auth/me',async(req,reply)=>{
 const token=req.cookies[cookieName];
 if(!token)return reply.code(401).send({message:'Sesión no válida'});
 const {rows}=await db.query('SELECT u.id,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active',[digest(token)]);
 if(!rows[0])return reply.code(401).send({message:'Sesión no válida'});
 return rows[0];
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
marketRoutes(app,db);
businessRoutes(app,db);
commercialRoutes(app,db);
productionRoutes(app,db);
ipressRoutes(app,db);
indicatorRoutes(app,db);
macroRoutes(app,db);
masterCatalogRoutes(app,db);
fieldRoutes(app,db);
morbidityRoutes(app,db);
await app.listen({host:'0.0.0.0',port:3000});
scheduleMacro(db,app.log);
