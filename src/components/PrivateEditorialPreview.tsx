'use client';
import {useEffect,useState} from 'react';
import {controlAuthFetch} from '@/lib/control-auth-fetch';
export function PrivateEditorialPreview({variantId,index,total,revision}:{variantId:string;index:number;total:number;revision:string|null}){
 const [url,setUrl]=useState<string|null>(null),[error,setError]=useState(false);
 useEffect(()=>{
  let alive=true,blobUrl:string|null=null;const abort=new AbortController();setUrl(null);setError(false);
  controlAuthFetch(`/api/social/private-preview/${variantId}/${index}`,{signal:abort.signal,cache:'no-store'}).then(async r=>{
   if(!r.ok||r.headers.get('content-type')!=='image/webp')throw Error('preview denied');const b=await r.blob();if(!alive)return;blobUrl=URL.createObjectURL(b);setUrl(blobUrl);
  }).catch(()=>{if(alive)setError(true)});
  return ()=>{alive=false;abort.abort();if(blobUrl)URL.revokeObjectURL(blobUrl)};
 },[variantId,index,revision]);
 if(error)return <span role="alert" className="typ-caption">Anteprima privata non disponibile</span>;
 if(!url)return <span role="status" className="typ-caption">Caricamento anteprima privata…</span>;
 return <img src={url} alt={`Slide privata ${index} di ${total}`} style={{width:'100%',height:'100%',objectFit:'contain',maxWidth:'100%'}}/>;
}
