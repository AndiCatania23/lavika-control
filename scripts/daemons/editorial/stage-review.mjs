// Private handoff only. No account impersonation, HTTP listener, publication or scheduler.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {resolve,dirname,join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {uploadPrivateSlides} from './upload.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha=x=>createHash('sha256').update(x).digest('hex');
const fields=['title','content','image_url','source_attribution'];
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
function requireOK(ok){if(!ok)throw Error('Consegna non verificabile')}
async function local(path,cap){
 const st=await lstat(path);
 requireOK(st.isFile()&&st.size>0&&st.size<=cap&&st.nlink===1&&await realpath(path)===path);
 return readFile(path);
}
export async function readReview(path){
 const file=resolve(path),b=JSON.parse(await local(file,1000000));
 const {pillId:id,format,source,plan,files}=b;
 requireOK(uuid.test(id)&&Array.isArray(files)&&new Set(files).size===files.length&&
  (format==='story'?files.length===1:format==='carousel'&&files.length>=2&&files.length<=8));
 requireOK(fields.every(k=>Object.hasOwn(source,k))&&text(source.title,500)&&text(source.content,50000)
  &&text(source.image_url,3000)&&['draft','published','scheduled'].includes(source.status)&&Number.isFinite(Date.parse(source.updated_at)));
 requireOK(text(plan.angle,500)&&text(plan.review,1000)&&text(plan.instagram,2200)&&text(plan.facebook,2200)
  &&Array.isArray(plan.sources)&&plan.sources.length>0&&plan.sources.length<=24&&b.qa?.visual===true&&b.qa?.facts===true);
 const sources=plan.sources.map(({credit,page})=>{
  requireOK(text(credit,200)&&text(page,1500));
  const u=new URL(page);requireOK(u.protocol==='https:'&&!u.username&&!u.password&&!u.searchParams.has('token')&&!u.searchParams.has('sig'));
  return {credit,page:u.href,rights:'da_verificare'};
 });
 const raw=[];let total=0;
 for(const name of files){
  requireOK(typeof name==='string'&&name===basename(name)&&/^[-_A-Za-z0-9.]+\.(?:png|webp|jpe?g)$/i.test(name));
  const bytes=await local(join(dirname(file),name),20000000);
  const m=await sharp(bytes,{limitInputPixels:3000000}).metadata();
  total+=bytes.length;
  requireOK(total<=64000000&&m.width===1080&&m.height===(format==='story'?1920:1350)
    &&(m.pages??1)===1&&(m.orientation??1)===1&&['png','jpeg','webp'].includes(m.format));
  raw.push(bytes);
 }
 const revision=sha(JSON.stringify(fields.map(k=>source[k]??null)));
 const editorial={angle:plan.angle,review:plan.review,instagram:plan.instagram,facebook:plan.facebook,sources,revision};
 // Deterministic identity for retried uploads; immutable objects verified by byte digest.
 const key=sha([id,format,revision,...raw.map(sha)].join(':')).slice(0,32);
 const lease=[key.slice(0,8),key.slice(8,12),key.slice(12,16),key.slice(16,20),key.slice(20)].join('-');
 return {id,format,source:Object.fromEntries([...fields,'status','updated_at'].map(k=>[k,source[k]])),plan:editorial,files:raw,lease};
}
export async function stage(b,db,upload=uploadPrivateSlides){
 const call=async manifest=>{
  const r=await db.rpc('atlas_stage_review_v1',{p_id:b.id,p_kind:b.format,p_source:b.source,p_plan:b.plan,p_manifest:manifest});
  requireOK(!r.error&&r.data);return r.data;
 };
 const before=await call(null);
 if(before.state==='existing'&&uuid.test(before.draftId))return before;
 requireOK(before.state==='ready');
 const manifest=await upload(db,b.id,b.lease,b.files,db.storage.from('social-draft-assets'),b.format);
 const done=await call({...manifest,kind:b.format});
 requireOK(uuid.test(done.draftId));
 if(done.state==='existing')return done;
 requireOK(done.state==='review');
 const {data:d,error}=await db.from('social_drafts')
  .select('source_id,status,requires_approval,approved_at,social_variants(platform,format,caption,status,scheduled_at,asset_url,asset_urls,asset_meta)')
  .eq('id',done.draftId).single();
 requireOK(!error&&d.source_id===b.id&&d.status==='review'&&d.requires_approval===true&&d.approved_at===null&&d.social_variants.length===2);
 for(const platform of ['instagram','facebook']){
  const v=d.social_variants.find(x=>x.platform===platform);
  requireOK(v&&v.format===b.format&&v.caption===b.plan[platform]&&v.status==='asset_ready'&&v.scheduled_at===null
    &&v.asset_url===null&&v.asset_urls===null&&v.asset_meta?.atlasReview===true&&v.asset_meta?.slides_count===b.files.length);
 }
 const deck=await db.from('social_private_decks').select('manifest,rights_confirmed,approved_digest').eq('draft_id',done.draftId).single();
 requireOK(!deck.error&&deck.data?.manifest?.lease===b.lease&&deck.data.manifest.cards.length===b.files.length
  &&deck.data.rights_confirmed===false&&deck.data.approved_digest===null);
 const sent=await db.from('social_private_deliveries').select('variant_id',{count:'exact',head:true}).eq('draft_id',done.draftId);
 requireOK(!sent.error&&sent.count===0);
 return done;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{
  requireOK(process.argv.length===4&&process.argv[2]==='--bundle'&&process.env.EDITORIAL_PRIVATE_MODE_ENABLED==='true'
   &&process.env.EDITORIAL_PRIVATE_PUBLISH_ENABLED==='false'&&process.env.ATLAS_REVIEW_ONLY==='true'
   &&process.env.NEXT_PUBLIC_SUPABASE_URL==='https://znvykgdgjcvubodeoczr.supabase.co');
  const b=await readReview(process.argv[3]);
  const {createClient}=await import('@supabase/supabase-js');
  const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const r=await stage(b,db);console.log(JSON.stringify({state:r.state,draftId:r.draftId,format:b.format}));
 }catch{console.error('Consegna privata non confermata: verificare fonte, coda e archivio prima di riprovare.');process.exitCode=1}
}
