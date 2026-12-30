'use client';
import {supabase} from '@/lib/supabaseClient';
/** Existing Control session only; NEVER a Meta token. Only same-origin relative API. */
export async function controlAuthFetch(path:string,init:RequestInit={}){
  if(!path.startsWith('/api/')||path.startsWith('//'))throw Error('Percorso non consentito');
  const {data,error}=await supabase.auth.getSession();
  if(error||!data.session?.access_token)throw Error('Accedi a Control');
  const headers=new Headers(init.headers);
  headers.set('Authorization','Bearer '+data.session.access_token);
  return fetch(path,{...init,headers,cache:'no-store',credentials:'same-origin',redirect:'error'});
}
