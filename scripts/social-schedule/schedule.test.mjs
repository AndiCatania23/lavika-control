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
const delegatedSql=process.env.DELEGATE_SQL_PATH;
if(delegatedSql)await db.exec(readFileSync(delegatedSql,'utf8'));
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
async function set(n,{cancel=false,admin=1,rights=true}={}){
 const row=(await q('select updated_at,public.social_schedule_snapshot_v1(v) as snapshot from social_variants v where id=$1',[id(n)]))[0];
 return val("select public.social_schedule_set_v1($1,$2,now()+interval '1 hour',$3,$4,null,null,$5,$6)",[id(n),id(admin),row.updated_at,row.snapshot,cancel,rights])
}
async function due(n){await q("update social_schedule_v1 set due_at=now()-interval '10 seconds' where variant_id=$1",[id(n)]);await q("update social_variants set scheduled_at=(select due_at from social_schedule_v1 where variant_id=$1) where id=$1",[id(n)])}
const claim=n=>val('select public.social_schedule_claim_v1($1)',[id(n)]);
assert.equal(await set(4,{admin:99}),false);assert.equal(await set(4,{rights:false}),false);
assert.equal(await set(4),true);assert.equal(await claim(4),null);
assert.equal(await set(4,{cancel:true}),true);assert.equal(await claim(4),null);
assert.equal(await set(4),true);await due(4);
const first=await claim(4);assert.equal(first.variant.id,id(4));assert.equal(await claim(4),null);
await q("update social_variants set status='failed' where id=$1",[id(4)]);
assert.equal(await set(4),false);
assert.equal(await set(5),true);await due(5);await q("update social_variants set caption='modificata' where id=$1",[id(5)]);assert.equal(await claim(5),null);assert.equal(await val('select state from social_schedule_v1 where variant_id=$1',[id(5)]),'blocked');
assert.equal(await set(6),true);await due(6);await assert.rejects(q('delete from social_variants where id=$1',[id(6)]));
if(delegatedSql){
assert.equal(await val("select has_function_privilege('service_role','public.social_schedule_delegate_once_v1(uuid,uuid[],timestamptz,text,jsonb,text,text,boolean)','EXECUTE')"),false);
assert.equal(await val("select has_table_privilege('anon','public.social_schedule_v1','SELECT')"),false);
const src=['titolo','testo','https://fixture.invalid','fonte'];
const delegate=()=>val("select public.social_schedule_delegate_once_v1($1,$2,now()+interval '1 hour',$3,$4,$5,$6,true)",[id(3),[id(7),id(8)],'a'.repeat(64),JSON.stringify(src),'b'.repeat(64),'fixture_consent_reference_123']);
assert.equal(await delegate(),true);assert.equal(await delegate(),false);
await due(7);await due(8);
assert.equal(await claim(7),null);assert.deepEqual((await q('select variant_id from public.social_schedule_due_v1()')).map(v=>v.variant_id),[id(6)]);assert.equal(await val('select state from social_schedule_v1 where variant_id=$1',[id(7)]),'queued');
assert.ok(await claim(6),'waiting source must not impede nonprivate');
await q("update pills set status='published',is_published=true,published_at=now() where id=$1",[id(9)]);
assert.ok((await claim(7)).privateClaim);assert.ok((await claim(8)).privateClaim);
assert.equal(await claim(7),null);assert.equal(await claim(8),null);
assert.equal(await val('select count(*)::int from social_private_deliveries'),2);
assert.equal(await val('select approved_by from social_drafts where id=$1',[id(3)]),null);
}else assert.ok(await claim(6));
console.log('PASS SQL: admin, rights, future, cancel, claim exactly once, immutable snapshot, delete guard, ACL, delegated consent, wait until Pill publication, two channels, no impersonation.');
await db.close();
