import {supportsIgTags,validIgTags} from '@/lib/social/instagram-tags';
import {supabaseServer} from '@/lib/supabaseServer';
import {r2MediaClient,MEDIA_BUCKET_NAME,MEDIA_PUBLIC_BASE_URL} from '@/lib/r2MediaClient';
import {PutObjectCommand,GetObjectCommand} from '@aws-sdk/client-s3';
import {publishIgCarouselPost,publishFbCarouselPost,publishIgStoryPhoto,publishFbStoryPhoto} from '@/lib/meta/publisher';
import {PRIVATE_BUCKET,sha256,executePrivateClaim,type AssetRef,type PrivateClaim} from './core';
export const PRIVATE_MODE=()=>process.env.EDITORIAL_PRIVATE_MODE_ENABLED==='true';
export const PRIVATE_PUBLISH=()=>PRIVATE_MODE()&&process.env.EDITORIAL_PRIVATE_PUBLISH_ENABLED==='true';
export async function privateRead(ref:AssetRef){
 if(!supabaseServer||!PRIVATE_MODE())throw Error('private storage disabled');
 const {data,error}=await supabaseServer.storage.from(PRIVATE_BUCKET).download(ref.key);
 if(error||!data||data.size>8_000_000)throw Error('private storage unavailable');return new Uint8Array(await data.arrayBuffer());
}
export async function privateRpc(name:string,args:Record<string,unknown>){
 if(!supabaseServer||!PRIVATE_MODE())throw Error('private editor disabled');
 const {data,error}=await supabaseServer.rpc(name,args);if(error)throw Error('private editor unavailable');return data;
}
export async function publishPrivateClaim(claim:PrivateClaim,scheduled=false,igUserTags?:string[]){
 if(igUserTags!==undefined&&(!scheduled||!supportsIgTags(claim.platform,claim.manifest?.kind)||!validIgTags(igUserTags,claim.manifest?.kind)))throw Error('Invalid private Instagram tags');
 // Active only once private storage + migration + publisher gate are reviewed and explicitly enabled.
 if(!(scheduled?PRIVATE_MODE()&&process.env.SOCIAL_SCHEDULE_ENABLED==='true':PRIVATE_PUBLISH())||!r2MediaClient||MEDIA_PUBLIC_BASE_URL!=='https://media.lavikasport.app')throw Error('private publish disabled');
 const s3=r2MediaClient;
 return executePrivateClaim(claim,{
  read:privateRead,
  async promote(key,bytes,sha){
   try{await s3.send(new PutObjectCommand({Bucket:MEDIA_BUCKET_NAME,Key:key,Body:bytes,ContentType:'image/jpeg',CacheControl:'public, max-age=31536000, immutable',IfNoneMatch:'*'}));}
   catch(e){const status=(e as {$metadata?:{httpStatusCode?:number}})?.$metadata?.httpStatusCode;if(status!==412)throw e;}
   const check=await s3.send(new GetObjectCommand({Bucket:MEDIA_BUCKET_NAME,Key:key}));
   if(!check.Body||check.ContentLength!==bytes.length||sha256(await check.Body.transformToByteArray())!==sha)throw Error('promotion verification failed');
   return `${MEDIA_PUBLIC_BASE_URL}/${key}`;
  },
  async recordPromoted(urls){if(await privateRpc('private_editorial_record_delivery',{p_variant:claim.variantId,p_digest:claim.digest,p_urls:urls})!==true)throw Error('delivery ledger unavailable')},
  async publish(platform,urls,caption,kind){
   if(scheduled&&kind==='story'){if(platform==='instagram'){const r=await publishIgStoryPhoto({imageUrl:urls[0],caption,igUserTags});return {id:r.id,permalink:r.permalink}}const r=await publishFbStoryPhoto({imageUrl:urls[0],caption});return {id:r.post_id??r.id,permalink:r.permalink_url}}
   if(platform==='instagram'){const r=await publishIgCarouselPost({imageUrls:urls,caption,igUserTags});return {id:r.id,permalink:r.permalink};}
   const r=await publishFbCarouselPost({imageUrls:urls,caption});return {id:r.post_id??r.id,permalink:r.permalink_url};
  }
 },scheduled);
}
