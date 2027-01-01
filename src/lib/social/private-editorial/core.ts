import {createHash} from 'node:crypto';
export const PRIVATE_RECIPE='editorial_private_v1';
export const PRIVATE_BUCKET='social-draft-assets';
export const isPrivateRecipe=(variant:{asset_meta?:{recipe?:string}|null})=>variant.asset_meta?.recipe===PRIVATE_RECIPE;
export const sha256=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
export const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
export type AssetRef={key:string;sha:string;length:number;mime:'image/jpeg'|'image/webp'};
export type Card={index:number;width:1080;height:1350|1920;jpeg:AssetRef;webp:AssetRef};
export type Manifest={version:1;kind?:'story'|'carousel';sourceId:string;lease:string;cards:Card[]};
export type PrivateClaim={draftId:string;variantId:string;digest:string;caption:string;platform:'instagram'|'facebook';manifest:Manifest};
export function validManifest(v:unknown):v is Manifest{
 if(!v||typeof v!=='object')return false;const m=v as Manifest;
 if(m.version!==1||!uuid(m.sourceId)||!uuid(m.lease)||!Array.isArray(m.cards)||(m.kind==='story'?m.cards.length!==1:(m.kind!==undefined&&m.kind!=='carousel')||m.cards.length<2||m.cards.length>8))return false;
 return m.cards.reduce((sum,c)=>sum+(c?.jpeg?.length??0)+(c?.webp?.length??0),0)<=32_000_000 && m.cards.every((c,i)=>c&&c.index===i+1&&c.width===1080&&c.height===(m.kind==='story'?1920:1350)&&(['jpeg','webp'] as const).every(f=>{
  const a=c[f];const ext=f==='jpeg'?'jpg':'webp';return a&&digest(a.sha)&&a.mime===`image/${f}`&&Number.isSafeInteger(a.length)&&a.length>0&&a.length<=8_000_000&&a.key===`${m.sourceId}/${m.lease}/${i+1}-${a.sha}.${ext}`;
 }));
}
export function verifyBytes(ref:AssetRef,bytes:Uint8Array){
 return bytes.length===ref.length&&sha256(bytes)===ref.sha&& (ref.mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216:Buffer.from(bytes.subarray(0,4)).toString()==='RIFF'&&Buffer.from(bytes.subarray(8,12)).toString()==='WEBP');
}
export type StorageReader=(ref:AssetRef)=>Promise<Uint8Array>;
export async function previewBytes(m:unknown,index:number,read:StorageReader){
 if(!validManifest(m)||!Number.isInteger(index)||index<1||index>m.cards.length)return null;
 const ref=m.cards[index-1].webp;const bytes=await read(ref);return verifyBytes(ref,bytes)?bytes:null;
}
export type PromotionDeps={read:StorageReader;promote:(key:string,bytes:Uint8Array,sha:string)=>Promise<string>;recordPromoted:(urls:string[])=>Promise<void>;publish:(platform:PrivateClaim['platform'],urls:string[],caption:string,kind?:'story'|'carousel')=>Promise<{id:string;permalink?:string}>};
/** Must only receive claim from atomic reviewed DB transaction. No provider retry. */
export async function executePrivateClaim(claim:PrivateClaim,deps:PromotionDeps,scheduled=false){
 if((!scheduled&&claim.manifest?.kind!==undefined)||!uuid(claim.draftId)||!uuid(claim.variantId)||!digest(claim.digest)||!validManifest(claim.manifest)||!['instagram','facebook'].includes(claim.platform))throw Error('invalid claim');
 // Pre-validate every JPEG before first public write (incl. hash check); bounded deck size.
 const bytes=[] as Uint8Array[];
 for(const c of claim.manifest.cards){const b=await deps.read(c.jpeg);if(!verifyBytes(c.jpeg,b))throw Error('asset mismatch');bytes.push(b)}
 const urls=[] as string[];
 for(const [i,c] of claim.manifest.cards.entries())urls.push(await deps.promote(`social/delivery/${claim.draftId}/${c.jpeg.sha}.jpg`,bytes[i],c.jpeg.sha));
 // Save immutable delivery URLs before calling provider. If recording fails, do not send.
 await deps.recordPromoted(urls);
 return deps.publish(claim.platform,urls,claim.caption,claim.manifest.kind);
}
export function privateRefs(m:unknown){return validManifest(m)?m.cards.flatMap(c=>[c.jpeg.key,c.webp.key]):[];}

export function reviewCurrent(variants:{asset_meta?:{atlasReview?:boolean;sourceRevision?:string}|null}[],source:unknown){
 const p=source as Record<string,unknown>|null;
 if(!p||!['published','scheduled','draft'].includes(String(p.status)))return false;
 const revision=sha256(Buffer.from(JSON.stringify(['title','content','image_url','source_attribution'].map(k=>p[k]??null))));
 return variants.length===2 && variants.every(v=>v.asset_meta?.atlasReview===true && v.asset_meta.sourceRevision===revision);
}
