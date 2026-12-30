'use client';
import {useState} from 'react';
import {controlAuthFetch} from '@/lib/control-auth-fetch';
import Link from 'next/link';
type Item={id:string;time:string|null;text?:string};
type Response={code:string;data?:Item[];cursor?:string|null};
type Filter='igMedia'|'fbPosts'|'igInbox'|'fbInbox';
const filters:Record<Filter,string>={igMedia:'Commenti Instagram',fbPosts:'Commenti Facebook',igInbox:'Inbox Instagram',fbInbox:'Inbox Facebook'};
export default function ReadPage(){
 const [filter,setFilter]=useState<Filter>('igMedia'),[items,setItems]=useState<Item[]>([]),[detail,setDetail]=useState<Item[]>([]),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[cursor,setCursor]=useState<string|null>(null),[canary,setCanary]=useState(false);
 async function load(op:string,id?:string,detailBody=false,next?:string){
  setBusy(true);setStatus('');
  if(!id&&!next){setItems([]);setDetail([]);setCursor(null)}
  if(id)setDetail([]);
  try{
   const p=new URLSearchParams({op});if(canary)p.set('canary','1');if(id)p.set('id',id);if(detailBody)p.set('detail','1');if(next)p.set('cursor',next);
   const res=await controlAuthFetch('/api/social/read?'+p);const body=await res.json() as Response;
   if(!res.ok){setStatus(body.code==='capabilities_not_approved'||body.code==='capability_unverified'?'Collegamento non ancora autorizzato per questa funzione':body.code);return}
   if(id)setDetail(body.data??[]);else{setItems(v=>next?[...v,...(body.data??[])]:body.data??[]);setCursor(body.cursor??null)}
  }catch{setStatus('Accesso o collegamento non disponibile')}finally{setBusy(false)}
 }
 const child={igMedia:'igComments',fbPosts:'fbComments',igInbox:'igMessages',fbInbox:'fbMessages'}[filter];
 return <div className="vstack" style={{gap:'var(--s4)'}}>
  <Link href="/social">Torna ai social</Link><h1 className="typ-h1">Commenti e messaggi</h1>
  <p>Accesso in sola lettura agli account LAVIKA. Nessun aggiornamento automatico e nessun invio.</p>
  <label><input type="checkbox" checked={canary} disabled={busy} onChange={e=>{setCanary(e.target.checked);setItems([]);setDetail([]);setCursor(null);setStatus('')}}/> Verifica accesso (solo metadati)</label>
  <div className="flex flex-wrap gap-2">{(Object.keys(filters) as Filter[]).map(k=><button key={k} className="btn btn-ghost" disabled={busy} onClick={()=>{setFilter(k);void load(k)}}>{filters[k]}</button>)}</div>
  {status&&<p role="status">{status}</p>}{busy&&<p>Caricamento…</p>}
  {items.map((i,n)=><div key={i.id} className="flex gap-2"><span>{i.time??'Data non disponibile'}</span><button className="btn btn-sm" disabled={busy||(canary&&filter.endsWith('Inbox'))} onClick={()=>void load(child,i.id,filter.endsWith('Inbox'))}>{filter==='igInbox'?'Ultimo messaggio':filter.endsWith('Inbox')?'Leggi messaggi':'Leggi commenti'} {n+1}</button></div>)}
  {cursor&&<button className="btn" disabled={busy} onClick={()=>void load(filter,undefined,false,cursor)}>Carica altri</button>}
  {detail.map(i=><article key={i.id}><p>{i.time}</p><p style={{whiteSpace:'pre-wrap'}}>{i.text}</p></article>)}
 </div>
}
