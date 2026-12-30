import {requireControlAdmin} from '@/lib/meta/control-admin';
import {supabaseServer} from '@/lib/supabaseServer';
import {uuid,previewBytes,PRIVATE_RECIPE} from '@/lib/social/private-editorial/core';
import {PRIVATE_MODE,privateRead} from '@/lib/social/private-editorial/adapter';
export const runtime='nodejs'; export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export async function GET(req:Request,{params}:{params:Promise<{variantId:string;index:string}>}){
 const auth=await requireControlAdmin(req);if(!auth.ok)return new Response(null,{status:auth.status,headers});
 const {variantId,index}=await params;if(!uuid(variantId)||!(/^[1-8]$/.test(index)))return new Response(null,{status:404,headers});
 if(!PRIVATE_MODE()||!supabaseServer)return new Response(null,{status:503,headers});
 try{
  const {data:variant,error}=await supabaseServer.from('social_variants').select('draft_id,asset_meta').eq('id',variantId).maybeSingle();
  if(error||variant?.asset_meta?.recipe!==PRIVATE_RECIPE)return new Response(null,{status:404,headers});
  const {data:deck,error:deckError}=await supabaseServer.from('social_private_decks').select('manifest').eq('draft_id',variant.draft_id).maybeSingle();
  if(deckError||!deck)return new Response(null,{status:404,headers});
  const bytes=await previewBytes(deck.manifest,+index,privateRead);if(!bytes)return new Response(null,{status:409,headers});
  return new Response(new Uint8Array(bytes),{status:200,headers:{...headers,'Content-Type':'image/webp'}});
 }catch{return new Response(null,{status:503,headers})}
}
