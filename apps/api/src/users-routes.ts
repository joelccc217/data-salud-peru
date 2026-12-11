import type {FastifyInstance} from 'fastify';
import type pg from 'pg';
import {dataAuth,validId,type Actor} from './data-center.js';
import {hashPassword,temporaryPassword,validDni} from './passwords.js';

const columns='id,dni,full_name,email,role,active,must_change_password,created_at,last_login_at';
const audit=(db:pg.Pool|pg.PoolClient,u:Actor,action:string,details:unknown)=>db.query('INSERT INTO audit_logs(user_id,action,details) VALUES($1,$2,$3)',[u.id,action,JSON.stringify(details)]);
const cleanEmail=(s?:string|null)=>{const e=s?.trim().toLowerCase();return e?e:null;};
const emailOk=(e:string|null)=>e===null||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/** Administración de usuarios: alta por DNI con contraseña temporal, cambio de rol, baja y restablecimiento. Solo admin. */
export function userRoutes(app:FastifyInstance,db:pg.Pool){
 app.get('/api/admin/users',async(req,reply)=>{
  if(!await dataAuth(db,req,reply,true))return;
  return (await db.query(`SELECT ${columns} FROM users ORDER BY active DESC,full_name NULLS LAST,email`)).rows;
 });

 app.post<{Body:{dni:string,full_name:string,email?:string|null,role:'admin'|'user'}}>('/api/admin/users',{
  config:{rateLimit:{max:30,timeWindow:'1 minute'}},
  schema:{body:{type:'object',required:['dni','full_name','role'],additionalProperties:false,properties:{
   dni:{type:'string',minLength:1,maxLength:12},full_name:{type:'string',minLength:2,maxLength:120},
   email:{type:['string','null'],maxLength:254},role:{type:'string',enum:['admin','user']}}}}
 },async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const dni=req.body.dni.trim(),name=req.body.full_name.trim().replace(/\s+/g,' '),email=cleanEmail(req.body.email);
  if(!validDni(dni))return reply.code(400).send({message:'El DNI debe tener 8 dígitos'});
  if(name.length<2)return reply.code(400).send({message:'Ingresa nombres y apellidos'});
  if(!emailOk(email))return reply.code(400).send({message:'El correo no es válido'});
  const dup=(await db.query('SELECT dni,email FROM users WHERE dni=$1 OR ($2::text IS NOT NULL AND email=$2)',[dni,email])).rows[0];
  if(dup)return reply.code(409).send({message:dup.dni===dni?`Ya existe un usuario con DNI ${dni}`:'Ese correo ya está registrado'});
  const password=temporaryPassword();
  const {rows}=await db.query(`INSERT INTO users(dni,full_name,email,role,password_hash,must_change_password,created_by) VALUES($1,$2,$3,$4,$5,true,$6) RETURNING ${columns}`,
   [dni,name,email,req.body.role,await hashPassword(password),u.id]);
  await audit(db,u,'user_create',{dni,role:req.body.role});
  // La contraseña temporal solo se devuelve aquí; el usuario debe cambiarla en su primer ingreso.
  return reply.code(201).send({user:rows[0],temporaryPassword:password});
 });

 app.patch<{Params:{id:string},Body:{dni?:string,full_name?:string,email?:string|null,role?:'admin'|'user',active?:boolean}}>('/api/admin/users/:id',{
  schema:{body:{type:'object',additionalProperties:false,minProperties:1,properties:{
   dni:{type:'string',minLength:1,maxLength:12},full_name:{type:'string',minLength:2,maxLength:120},email:{type:['string','null'],maxLength:254},
   role:{type:'string',enum:['admin','user']},active:{type:'boolean'}}}}
 },async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const {id}=req.params,b=req.body;if(!validId(id))return reply.code(404).send({message:'Usuario no encontrado'});
  if(id===u.id&&(b.active===false||b.role==='user'))return reply.code(400).send({message:'No puedes quitarte el acceso de administrador a ti mismo'});
  const email=b.email===undefined?undefined:cleanEmail(b.email);
  if(email!==undefined&&!emailOk(email))return reply.code(400).send({message:'El correo no es válido'});
  const dni=b.dni?.trim();
  if(dni!==undefined&&!validDni(dni))return reply.code(400).send({message:'El DNI debe tener 8 dígitos'});
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   const cur=(await c.query('SELECT id,dni,email,role FROM users WHERE id=$1 FOR UPDATE',[id])).rows[0];
   if(!cur){await c.query('ROLLBACK');return reply.code(404).send({message:'Usuario no encontrado'});}
   if(email===null&&!cur.dni){await c.query('ROLLBACK');return reply.code(400).send({message:'Un usuario sin DNI necesita correo para ingresar'});}
   if(dni&&(await c.query('SELECT 1 FROM users WHERE dni=$1 AND id<>$2',[dni,id])).rowCount){await c.query('ROLLBACK');return reply.code(409).send({message:`Ya existe un usuario con DNI ${dni}`});}
   if(email&&(await c.query('SELECT 1 FROM users WHERE email=$1 AND id<>$2',[email,id])).rowCount){await c.query('ROLLBACK');return reply.code(409).send({message:'Ese correo ya está registrado'});}
   const {rows}=await c.query(`UPDATE users SET dni=coalesce($7,dni),full_name=coalesce($2,full_name),email=CASE WHEN $3::boolean THEN $4 ELSE email END,role=coalesce($5,role),active=coalesce($6,active) WHERE id=$1 RETURNING ${columns}`,
    [id,b.full_name?.trim().replace(/\s+/g,' ')??null,email!==undefined,email??null,b.role??null,b.active??null,dni??null]);
   // Al desactivar, cambiar el rol o el DNI (su usuario de ingreso) se cierran sus sesiones para que el cambio aplique de inmediato.
   if(b.active===false||(b.role&&b.role!==cur.role)||(dni&&dni!==cur.dni))await c.query('DELETE FROM sessions WHERE user_id=$1',[id]);
   await audit(c,u,'user_update',{target:cur.dni??cur.email,...b,...(dni&&dni!==cur.dni?{previous_dni:cur.dni}:{})});
   await c.query('COMMIT');
   return rows[0];
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 });

 app.post<{Params:{id:string}}>('/api/admin/users/:id/reset-password',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async(req,reply)=>{
  const u=await dataAuth(db,req,reply,true);if(!u)return;
  const {id}=req.params;if(!validId(id))return reply.code(404).send({message:'Usuario no encontrado'});
  if(id===u.id)return reply.code(400).send({message:'Para tu propia cuenta usa «Cambiar contraseña»'});
  const password=temporaryPassword(),c=await db.connect();
  try{
   await c.query('BEGIN');
   const r=await c.query('UPDATE users SET password_hash=$2,must_change_password=true WHERE id=$1 RETURNING dni,email',[id,await hashPassword(password)]);
   if(!r.rowCount){await c.query('ROLLBACK');return reply.code(404).send({message:'Usuario no encontrado'});}
   await c.query('DELETE FROM sessions WHERE user_id=$1',[id]);
   await audit(c,u,'user_reset_password',{target:r.rows[0].dni??r.rows[0].email});
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  return {temporaryPassword:password};
 });
}
