import {test} from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import sharp from 'sharp';
import {sha256, type Manifest} from './core';import {isLegacyCarousel} from './routing';
const sourceId='11111111-1111-1111-1111-111111111111',lease='22222222-2222-2222-2222-222222222222',admin='33333333-3333-3333-3333-333333333333',viewer='44444444-4444-4444-4444-444444444444';
const tokenAdmin='synthetic.test.admin-aaaaaaaaaaaaa',tokenViewer='synthetic.test.viewer-aaaaaaaaaaaa';
test('routing denies legacy carousel/photo_mode, preserves feed/story',()=>{for(const format of ['carousel','photo_mode'])assert(isLegacyCarousel({format}));for(const format of ['feed_post','story','reel'])assert(!isLegacyCarousel({format}))});
test('real private-preview handler against loopback mocked Auth/DB/Storage: no unauthorized bytes, exact 5 admin WebP assets',async()=>{
 const objects=new Map<string,Buffer>();const cards:Manifest['cards']=[];for(let i=1;i<=5;i++){const jpeg=await sharp({create:{width:1080,height:1350,channels:3,background:{r:i*30,g:10,b:50}}}).jpeg().toBuffer();const webp=await sharp(jpeg).webp().toBuffer();const asset=(b:Buffer,fmt:'jpeg'|'webp')=>{const sha=sha256(b),key=sourceId+'/'+lease+'/'+i+'-'+sha+'.'+(fmt==='jpeg'?'jpg':'webp');objects.set(key,b);return{key,sha,length:b.length,mime:('image/'+fmt) as 'image/jpeg'|'image/webp'}};cards.push({index:i,width:1080,height:1350,jpeg:asset(jpeg,'jpeg'),webp:asset(webp,'webp')})}
 const manifest:Manifest={version:1,sourceId,lease,cards};let storageReads=0;let tamper=false;
 const server=http.createServer((req,res)=>{const u=new URL(req.url!,'http://127.0.0.1');const json=(obj:unknown,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(obj))};
  if(req.method!=='GET')return json({message:'read-only fixture'},405);
  if(u.pathname==='/auth/v1/user'){const token=req.headers.authorization;const id=token==='Bearer '+tokenAdmin?admin:token==='Bearer '+tokenViewer?viewer:null;return id?json({id,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}}):json({message:'invalid'},401)}
  if(u.pathname==='/rest/v1/dev_admins')return json(u.searchParams.get('user_id')==='eq.'+admin?{user_id:admin}:null);
  if(u.pathname==='/rest/v1/social_variants')return json({draft_id:sourceId,asset_meta:{recipe:'editorial_private_v1'}});
  if(u.pathname==='/rest/v1/social_private_decks')return json({manifest});
  if(u.pathname.startsWith('/storage/v1/object/')){const key=decodeURIComponent(u.pathname.split('/social-draft-assets/')[1]??'');const b=objects.get(key);if(!b)return json({message:'missing'},404);storageReads++;res.writeHead(200,{'content-type':'image/webp'});res.end(tamper?Buffer.from('bad'):b);return}
  return json({message:'missing path'},404)
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const port=(server.address() as {port:number}).port;
 process.env.NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:'+port;process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic_service';process.env.EDITORIAL_PRIVATE_MODE_ENABLED='true';
 try{
  const {GET}=await import('@/app/api/social/private-preview/[variantId]/[index]/route');const {GET:publicProxy}=await import('@/app/api/social/asset-proxy/[variantId]/route');
  const req=(index:number,token?:string)=>new Request('http://fixture.invalid/api/social/private-preview/'+sourceId+'/'+index,{headers:{'User-Agent':'iPhone',...(token?{Authorization:'Bearer '+token}:{})}});
  const params=(index:number)=>({params:Promise.resolve({variantId:sourceId,index:String(index)})});
  for(const [token,status] of [[undefined,401],['synthetic.invalid-token-aaaa',401],[tokenViewer,403]] as const){const r=await GET(req(1,token),params(1));assert.equal(r.status,status);assert.equal((await r.arrayBuffer()).byteLength,0);assert.equal(r.headers.get('cache-control'),'private, no-store')}
  assert.equal(storageReads,0);
  const proxy=await publicProxy(req(1),{params:Promise.resolve({variantId:sourceId})});assert.equal(proxy.status,404);assert.equal((await proxy.arrayBuffer()).byteLength,0);assert.equal(storageReads,0);
  for(let i=1;i<=5;i++){const r=await GET(req(i,tokenAdmin),params(i));assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/webp');assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(sha256(new Uint8Array(await r.arrayBuffer())),cards[i-1].webp.sha)}
  assert.equal(storageReads,5);tamper=true;const bad=await GET(req(1,tokenAdmin),params(1));assert.equal(bad.status,409);assert.equal((await bad.arrayBuffer()).byteLength,0);
  const {POST:publish}=await import('@/app/api/social/variants/[id]/publish/route');const pubReq=new Request('http://fixture.invalid/api/social/variants/'+sourceId+'/publish',{method:'POST',headers:{Authorization:'Bearer '+tokenAdmin,'Content-Type':'application/json'},body:JSON.stringify({confirmed:true})});assert.equal((await publish(pubReq,{params:Promise.resolve({id:sourceId})})).status,503); // Staging alone never starts publication.
  process.env.EDITORIAL_PRIVATE_MODE_ENABLED='false';const paused=await GET(req(1,tokenAdmin),params(1));assert.equal(paused.status,503);assert.equal((await paused.arrayBuffer()).byteLength,0);
  const {GET:list}=await import('@/app/api/social/drafts/route');const unauth=await list(req(1));assert.equal(unauth.status,401);
  const {POST:create}=await import('@/app/api/social/drafts/from-pill/route');const createReq=new Request('http://fixture.invalid/api/social/drafts/from-pill',{method:'POST',headers:{Authorization:'Bearer '+tokenAdmin,'Content-Type':'application/json'},body:JSON.stringify({pillId:sourceId,variants:[{format:'carousel',platform:'instagram'}]})});assert.equal((await create(createReq)).status,409);
 }finally{await new Promise<void>(r=>server.close(()=>r()));delete process.env.NEXT_PUBLIC_SUPABASE_URL;delete process.env.SUPABASE_SERVICE_ROLE_KEY;delete process.env.EDITORIAL_PRIVATE_MODE_ENABLED}
});
