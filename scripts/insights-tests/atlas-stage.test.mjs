import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,mkdtemp,writeFile,symlink,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {createRequire} from 'node:module';
import {readReview,stage} from '../daemons/editorial/stage-review.mjs';
import {uploadPrivateSlides} from '../daemons/editorial/upload.mjs';
const {previewBytes,validManifest,reviewCurrent,executePrivateClaim}=createRequire(import.meta.url)('../../src/lib/social/private-editorial/core.ts');
const id='11111111-2222-4333-8444-555555555555';
const source={title:'Test',content:'Contenuto',image_url:'https://fixture.invalid/test.jpg',source_attribution:'Esempio',status:'scheduled',updated_at:'2026-01-01T10:00:00Z'};
const plan={angle:'Taglio',review:'Bozza',instagram:'Caption IG',facebook:'Caption FB',sources:[{credit:'Test',page:'https://fixture.invalid/'}]};
const qa={visual:true,facts:true};
const make=h=>sharp({create:{width:1080,height:h,channels:3,background:'#12458a'}}).png().toBuffer();
test('ATLAS: review only, storage privato, idempotenza e prove sul contratto SQL',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'control-qa-')));
 const path=join(root,'bundle.json');
 const read=async (format,files,overrides={})=>{
  await writeFile(path,JSON.stringify({pillId:id,format,files,source,plan,qa,...overrides}));
  return readReview(path);
 };
 await writeFile(join(root,'s.png'),await make(1920));
 await writeFile(join(root,'a.png'),await make(1350));
 await writeFile(join(root,'b.png'),await make(1350));
 await symlink('s.png',join(root,'link.png'));
 for(const [kind,files] of [['story',['a.png']],['story',['link.png']],['story',['../s.png']],['carousel',['s.png']],['story',['s.png','s.png']],['carousel',['a.png','a.png']]])await assert.rejects(read(kind,files));
 await assert.rejects(read('story',['s.png'],{qa:{visual:true}}));
 const story=await read('story',['s.png']),deck=await read('carousel',['a.png','b.png']);
 assert.equal(story.lease,(await read('story',['s.png'])).lease);
 const objects=new Map();
 const storage={
  upload:async(k,b,opt)=>{assert.equal(opt.upsert,false);objects.set(k,b);return {error:null}},
  download:async k=>({data:new Blob([objects.get(k)])})
 };
 const db=new PGlite();
 try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema storage;create table storage.objects(bucket_id text,name text,metadata jsonb);
 create table pills(id uuid primary key,title text,content text,image_url text,source_attribution text,status text,is_published boolean,scheduled_at timestamptz,published_at timestamptz,updated_at timestamptz);
 create table social_drafts(id uuid primary key default gen_random_uuid(),source_type text,source_id text,title text,status text,requires_approval boolean);
 create table social_private_decks(draft_id uuid primary key,manifest jsonb);
 create table social_variants(draft_id uuid,platform text,format text,caption text,asset_url text,asset_urls text[],asset_type text,status text,caption_needs_review boolean,asset_meta jsonb);
 create table editorial_carousel_jobs(pill_id uuid,status text);
 create function private_editorial_storage_budget() returns boolean language sql as 'select true';`);
 await db.exec(await readFile('supabase/migrations/20261231134100_atlas_stage_review_v1.sql','utf8'));
 await db.query("insert into pills values($1,$2,$3,$4,$5,'scheduled',false,now()+interval '1 hour',null,$6)",[id,source.title,source.content,source.image_url,source.source_attribution,source.updated_at]);
 const perms=await db.query("select rolname,has_function_privilege(rolname,'public.atlas_stage_review_v1(uuid,text,jsonb,jsonb,jsonb)','execute') ok from pg_roles where rolname in ('anon','authenticated','service_role') order by 1");
 assert.deepEqual(perms.rows.map(x=>x.ok),[false,false,true]);
 const call=async (b,m,src=b.source)=>(await db.query('select public.atlas_stage_review_v1($1,$2,$3,$4,$5) as r',[id,b.format,src,b.plan,m])).rows[0].r;
 await assert.rejects(call(story,null,{...source,title:'changed'}),/source changed/);
 await db.query("insert into editorial_carousel_jobs values($1,'working')",[id]);
 await assert.rejects(call(story,null),/queue busy/);
 await db.exec('truncate editorial_carousel_jobs');
 for(const b of [story,deck]){
  assert.equal((await call(b,null)).state,'ready');
  const m={...await uploadPrivateSlides({},id,b.lease,b.files,storage,b.format),kind:b.format};
  assert.ok(validManifest(m));assert.ok(await previewBytes(m,1,async ref=>objects.get(ref.key)));
  assert.equal(await previewBytes(m,1,async()=>Buffer.from('bad')),null);
  assert.equal(await previewBytes(m,m.cards.length+1,()=>{throw Error()}),null);
  await assert.rejects(executePrivateClaim({manifest:m},{}),/invalid claim/);
  await assert.rejects(call(b,m),/invalid private object/);
  for(const [key,bytes] of objects)await db.query("insert into storage.objects values('social-draft-assets',$1,$2)",[key,{size:bytes.length,mimetype:key.endsWith('webp')?'image/webp':'image/jpeg'}]);
  const bad=structuredClone(m);bad.cards[0].height=1000;assert.equal(validManifest(bad),false);
  await assert.rejects(call(b,bad),/invalid dimensions/);
  const a=await call(b,m);assert.equal(a.state,'review');
  assert.deepEqual(await call(b,m),{...a,state:'existing'});
  const variants=(await db.query("select * from social_variants where draft_id=$1",[a.draftId])).rows;
  assert.equal(variants.length,2);
  assert.ok(variants.every(v=>v.asset_meta.atlasReview&&v.format===b.format&&v.asset_url===null&&v.asset_urls===null&&v.status==='asset_ready'));
  assert.ok(reviewCurrent(variants,source));assert.ok(reviewCurrent(variants,{...source,status:'published'}));
  assert.ok(!reviewCurrent(variants,{...source,status:'rejected'}));assert.ok(!reviewCurrent(variants,{...source,content:'changed'}));
  const already=await stage(b,{rpc:async()=>({data:await call(b,null)})},()=>{throw Error('duplicate upload')});
  assert.equal(already.state,'existing');
 }
 assert.equal((await db.query("select count(*)::int as n from social_drafts where requires_approval and status='review'")).rows[0].n,2);
 }finally{await db.close()}
});
