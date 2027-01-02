import assert from 'node:assert/strict';
const {PGlite}=await import(process.env.PGLITE_PATH??'@electric-sql/pglite');
import {readFileSync} from 'node:fs';
const db=new PGlite();
await db.exec(`
create role anon;create role authenticated;create role service_role;
create table public.dev_admins(user_id uuid primary key);
create table public.social_drafts(id uuid primary key, source_type text,source_id text,status text,requires_approval boolean,approved_at timestamptz,approved_by uuid,updated_at timestamptz);
create table public.social_variants(id uuid primary key,draft_id uuid references social_drafts on delete cascade,platform text,format text,caption text,asset_url text,asset_urls text[],asset_meta jsonb,caption_needs_review boolean,status text,scheduled_at timestamptz,published_at timestamptz,external_post_id text,external_post_url text,error text,updated_at timestamptz);
create table public.pills(id uuid primary key,title text,content text,image_url text,source_attribution text,status text,is_published boolean,published_at timestamptz);
create table public.social_private_decks(draft_id uuid primary key,manifest jsonb,approved_digest text,rights_confirmed boolean);
create table public.social_private_deliveries(variant_id uuid primary key,draft_id uuid,review_digest text,state text);
create function public.private_editorial_digest(uuid) returns text language sql as $$select repeat('a',64)$$;
`);
await db.exec(readFileSync('supabase/migrations/20270101040000_social_schedule_v1.sql','utf8'));
const id=n=>'10000000-0000-0000-0000-'+String(n).padStart(12,'0');
const q=async(s,p=[]) => (await db.query(s,p)).rows;
const val=async(s,p=[])=>Object.values((await q(s,p))[0])[0];
await q("insert into dev_admins values($1)",[id(1)]);
await q("insert into pills values($1,'titolo','testo','https://fixture.invalid','fonte','scheduled',false,null)",[id(9)]);
await q("insert into social_drafts values($1,'pill',$2,'approved',true,now(),$3,now()),($4,'pill',$2,'review',true,null,null,now())",[id(2),id(9),id(1),id(3)]);
for(let n of [4,5,6,7,8]){
 const priv=n>=7;
 await q("insert into social_variants(id,draft_id,platform,format,caption,asset_urls,asset_meta,status,updated_at) values($1,$2,$3,'carousel','testo',$4,$5,'asset_ready',now())",[id(n),id(priv?3:2),n===8?'facebook':'instagram',priv?null:['https://fixture.invalid/a','https://fixture.invalid/b'],priv?{recipe:'editorial_private_v1',atlasReview:true,sourceRevision:'b'.repeat(64)}:{}]);
}
await q("insert into social_private_decks values($1,$2,null,false)",[id(3),{kind:'carousel',cards:[1,2,3,4,5]}]);
async function due(n){await q("update social_schedule_v1 set due_at=now()-interval '10 seconds' where variant_id=$1",[id(n)]);await q("update social_variants set scheduled_at=(select due_at from social_schedule_v1 where variant_id=$1) where id=$1",[id(n)])}
await db.exec(readFileSync('supabase/migrations/20270101193855_control_social_ig_tags.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20270102120000_control_story_ig_tags8.sql','utf8'));
const tags=Array.from({length:8},(_,i)=>'fixture'+i);
const set=async(version,tagList)=>val("select social_schedule_set_v"+version+"(v.id,$1,now()+interval '1 hour',v.updated_at,social_schedule_snapshot_v1(v),null,null,false,true,$2) from social_variants v where id=$3",[id(1),JSON.stringify(tagList),id(4)])
const claim=(version)=>val("select social_schedule_claim_v"+version+"($1)",[id(4)])
for(const [format,platform,count,ver,expected] of [
 ['story','instagram',8,3,true],['story_video','instagram',8,3,true],['carousel','instagram',8,3,false],['carousel','instagram',3,3,true],['story','facebook',8,3,false],['story','instagram',9,3,false],['story','instagram',8,2,false],['story','instagram',3,2,true]
]){
 await db.exec('begin');
 await q("update social_variants set asset_url='https://fixture.invalid/a',platform=$1,format=$2 where id=$3",[platform,format,id(4)]);
 const list=count===9?[...tags,'ninth']:tags.slice(0,count);
 assert.equal(await set(ver,list),expected);
 if(expected){await due(4);if(count>3){
 assert.equal((await q('select * from social_schedule_due_v2()')).length,0);
 assert.equal(await claim(2),null);assert.equal(await claim(1),null);
 }assert.equal((await q('select * from social_schedule_due_v3()')).length,1);const c=await claim(3);assert.deepEqual(c.igUserTags,list);assert.equal(await claim(3),null);}
 await db.exec('rollback');
 console.log('PASS',format,platform,count,ver,expected)
}
for(const role of ['anon','authenticated','service_role'])for(const fn of ['social_schedule_due_v3()','social_schedule_claim_v3(uuid)','social_schedule_set_v3(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean,jsonb)']){
 assert.equal(await val("select has_function_privilege($1,$2,'execute')",[role,'public.'+fn]),role==='service_role');
}
console.log('PASS ACL roles unchanged');
await db.close();
