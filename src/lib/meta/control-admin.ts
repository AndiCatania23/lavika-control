import { supabaseServer } from '@/lib/supabaseServer';

type AuthBackend = {
  identity(token:string): Promise<{id:string} | null>;
  isAdmin(id:string): Promise<boolean>;
};
export type AdminResult = {ok:true;id:string} | {ok:false;status:401|403|503;code:string};

/** Server only. Browser Supabase access token is verified against Auth, then trusted dev_admins. */
export async function verifyControlAdmin(request:Request, backend:AuthBackend|null):Promise<AdminResult>{
  const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._~-]{20,8192})$/i)?.[1];
  if(!token)return {ok:false,status:401,code:'Accedi a Control'};
  if(!backend)return {ok:false,status:503,code:'Autenticazione non disponibile'};
  try{
    const user=await backend.identity(token);
    if(!user?.id)return {ok:false,status:401,code:'Sessione non valida'};
    if(!await backend.isAdmin(user.id))return {ok:false,status:403,code:'Accesso negato'};
    return {ok:true,id:user.id};
  }catch{return {ok:false,status:503,code:'Autenticazione non disponibile'}}
}
function authBackend(client:typeof supabaseServer):AuthBackend|null{return client?{
  async identity(token){
    const {data,error}=await client.auth.getUser(token);
    if(error||!data.user)return null;
    return {id:data.user.id};
  },
  async isAdmin(id){
    const {data,error}=await client.from('dev_admins').select('user_id').eq('user_id',id).limit(1).maybeSingle();
    if(error)throw Error('admin lookup failed');
    return data?.user_id===id;
  }
}:null;}
const actual=authBackend(supabaseServer);
export function requireControlAdmin(request:Request, scopedClient?:typeof supabaseServer){return verifyControlAdmin(request,scopedClient===undefined?actual:authBackend(scopedClient))}
