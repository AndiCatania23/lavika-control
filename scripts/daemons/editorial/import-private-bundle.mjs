import {readFile,lstat,realpath} from 'node:fs/promises';
import {dirname,basename,resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import sharp from 'sharp';
import {uploadPrivateSlides} from './upload.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sourceKeys=['title','content','image_url','status','source_attribution'];
/** Agent-provided artwork is loaded from an explicit local bundle only.
 * Never arbitrary URL/project paths, never public upload, never publish.
 */
export async function readPrivateBundle(file){
 const f=await realpath(file),root=dirname(f),stat=await lstat(f);
 if(!stat.isFile()||stat.size>1_000_000)throw Error('Bundle non valido');
 const b=JSON.parse(await readFile(f,'utf8'));
 if(!uuid.test(b?.pillId)||!b.source||typeof b.source!=='object'||!sourceKeys.every(k=>Object.hasOwn(b.source,k))||!b.plan||!Array.isArray(b.plan.slides)||!Array.isArray(b.files)||b.files.length<2||b.files.length>8||b.plan.slides.length!==b.files.length||!['instagram','facebook'].every(k=>typeof b.plan[k]==='string'&&b.plan[k].trim()&&b.plan[k].length<=5000)||Object.hasOwn(b.plan,'previews'))throw Error('Bundle non valido');
 const files=[];const names=new Set();
 for(const name of b.files){
   if(typeof name!=='string'||basename(name)!==name||!/^[-_A-Za-z0-9.]+\.(?:png|webp|jpe?g)$/i.test(name)||names.has(name))throw Error('File non consentito');
   names.add(name);const path=join(root,name);const st=await lstat(path);
   if(st.isSymbolicLink()||!st.isFile()||st.size>20_000_000||dirname(await realpath(path))!==root)throw Error('File non consentito');
   const raw=await readFile(path);const m=await sharp(raw).metadata();if(m.width!==1080||m.height!==1350||!['png','webp','jpeg'].includes(m.format))throw Error('Card non conforme');
   files.push(raw);
 }
 return {id:b.pillId,source:Object.fromEntries(sourceKeys.map(k=>[k,b.source[k]])),plan:b.plan,files};
}
/** Called only by authorized local server process using dedicated existing service role. */
export async function importPrivateBundle(bundle,db,upload=uploadPrivateSlides){
 const check=await db.rpc('private_editorial_storage_budget');if(check.error||check.data!==true)throw Error('Budget storage privato non disponibile');
 const claim=await db.rpc('claim_private_editorial_source',{p_id:bundle.id});
 const job=claim.data?.[0];if(claim.error||!job||job.pill_id!==bundle.id||!uuid.test(job.lease))throw Error('Richiesta non in coda o già presa');
 const manifest=await upload(db,bundle.id,job.lease,bundle.files);
 const result=await db.rpc('finish_editorial_carousel_private',{p_id:bundle.id,p_lease:job.lease,p_source:bundle.source,p_plan:bundle.plan,p_manifest:manifest});
 if(result.error||!uuid.test(result.data))throw Error('Consegna non confermata: riconciliare il lease prima di ritentare');
 return result.data;
}
// Explicit --bundle only. Existing server credentials loaded by operator in authorized context;
// no new scope, no logs of contents, no HMAC social-reader reuse, no auto retry.
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{
   if(process.argv.length!==4||process.argv[2]!=='--bundle'||process.env.EDITORIAL_PRIVATE_MODE_ENABLED!=='true'||process.env.EDITORIAL_MANUAL_MODE_ENABLED!=='true')throw Error('Modalità manuale non abilitata');
   const bundle=await readPrivateBundle(process.argv[3]);
   const {createClient}=await import('@supabase/supabase-js');
   const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
   const draftId=await importPrivateBundle(bundle,db);console.log(JSON.stringify({ok:true,draftId}));
 }catch{console.error('Import privato non confermato: controllare coda/lease prima di riprovare');process.exitCode=1}
}
