import {createHash} from 'node:crypto';
import {supabaseServer} from '@/lib/supabaseServer';
import {GuardStore} from '@/lib/meta/social-read';
/** Private metadata only. Uses RPCs whose candidate SQL is reviewed separately; no message body stored. */
async function rpc(client:typeof supabaseServer,name:string,args:Record<string,string|number>){
 if(!client)throw Error('guard offline');
 const {data,error}=await client.rpc(name,args);
 if(error)throw Error('guard RPC unavailable');
 return data;
}
const hash=(key:string)=>createHash('sha256').update('lavika-social-read-v1|'+key).digest('hex');
export function socialReadGuardFor(client:typeof supabaseServer):GuardStore{return {
 async ownership(key){return (await rpc(client,'social_read_owned',{p_key:hash(key)}))===true},
 async remember(key){await rpc(client,'social_read_remember',{p_key:hash(key)})},
 async resolveCursor(handle,binding){const v=await rpc(client,'social_read_resolve_cursor',{p_handle:handle,p_binding:hash(binding)});return typeof v==='string'?v:null},
 async issueCursor(binding,after){const v=await rpc(client,'social_read_issue_cursor',{p_binding:hash(binding),p_after:after});return typeof v==='string'?v:null},
 async claimBudget(key){return (await rpc(client,'social_read_claim_budget',{p_key:hash(key)}))===true},
 async cooldown(key,delayMs){await rpc(client,'social_read_cooldown',{p_key:hash(key),p_ms:delayMs})},
};
}
export const socialReadGuard=socialReadGuardFor(supabaseServer);
