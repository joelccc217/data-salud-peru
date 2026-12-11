import {randomBytes,randomInt,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const derive=promisify(scrypt);
export async function hashPassword(password:string){
 const salt=randomBytes(16).toString('hex');
 const key=await derive(password,salt,64) as Buffer;
 return salt+':'+key.toString('hex');
}
export async function verifyPassword(password:string,stored:string){
 const [salt,key]=stored.split(':');
 const actual=await derive(password,salt,64) as Buffer;
 const expected=Buffer.from(key,'hex');
 return actual.length===expected.length&&timingSafeEqual(actual,expected);
}
// Sin caracteres ambiguos (0/O, 1/l/I) para dictarla o copiarla a mano.
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export function temporaryPassword(length=12){let s='';for(let i=0;i<length;i++)s+=alphabet[randomInt(alphabet.length)];return s;}
export const PASSWORD_MIN=10;
/** DNI peruano: 8 dígitos; 00000000 no es un documento válido. */
export const validDni=(s:string)=>/^\d{8}$/.test(s)&&s!=='00000000';
