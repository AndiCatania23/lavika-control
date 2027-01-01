import assert from 'node:assert/strict';
import {test} from 'node:test';
import {signature,authorized} from './schedule-auth';
import {checkReadiness} from './schedule-preflight';
import {readyScheduledAssets} from './schedule-assets';
import {romeInstant} from '../pillSchedule';
test('HMAC timestamp nonce and scope',()=>{
 const time='1798797600000',nonce='10000000-0000-0000-0000-000000000022',key='fixture secret only';
 const s=signature(key,time,nonce);
 assert(authorized(key,time,nonce,s,Number(time)));
 assert(!authorized(key,time,nonce,s,Number(time)+46000));
 assert(!authorized(key,time,nonce,s,Number(time),'schedule-preflight'));
 assert(!authorized(key,time,nonce.replace('022','023'),s,Number(time)));
});
test('Rome DST and ordinary winter schedule',()=>{
 assert.equal(romeInstant('2027-01-01T09:00'),'2027-01-01T08:00:00.000Z');
 assert.equal(romeInstant('2027-03-28T02:30'),null);
 assert.equal(romeInstant('2027-10-31T02:30'),null);
});
test('preflight accounts scopes and expiry',()=>{
 const v={configured:true,valid:true,expiresAt:0,dataExpiresAt:0,appMatch:true,pageMatch:true,igMatch:true,pageName:'Lavika Sport',username:'lavikasport',scopes:['instagram_content_publish','pages_manage_posts'],privateMode:true,privateStorage:true,host:true};
 assert.deepEqual(checkReadiness(v),{instagram:true,facebook:true,privateReady:true});
 assert.equal(checkReadiness({...v,username:'other'}).instagram,false);
 assert.equal(checkReadiness({...v,pageName:'Other'}).facebook,false);
 assert.equal(checkReadiness({...v,scopes:[]}).instagram,false);
 assert.equal(checkReadiness({...v,expiresAt:1}).facebook,false);
 assert.equal(checkReadiness({...v,privateStorage:false}).privateReady,false);
});
test('reject arbitrary or signed hosts and reject unavailable assets',()=>{
 assert(readyScheduledAssets({format:'story',asset_url:'https://media.lavikasport.app/social/x.jpg'}));
 assert(!readyScheduledAssets({format:'story',asset_url:'https://media.lavikasport.app.evil.invalid/x.jpg'}));
 assert(!readyScheduledAssets({format:'story',asset_url:'https://media.lavikasport.app/x.jpg?token=fixture'}));
 assert(!readyScheduledAssets({format:'carousel',asset_urls:['https://media.lavikasport.app/x.jpg']}));
});

import {executePrivateClaim,sha256,type Manifest,type PrivateClaim} from './private-editorial/core';
test('explicit scheduled private five-card and Story delivery, unchanged manual gate',async()=>{
 const id='10000000-0000-0000-0000-000000000022';
 const jpeg=Uint8Array.from([255,216,255,217]),webp=Buffer.from('RIFF0000WEBP'),hash=sha256(jpeg);
 for(const kind of ['carousel','story'] as const){
  const manifest:Manifest={version:1,kind,sourceId:id,lease:id,cards:Array.from({length:kind==='carousel'?5:1},(_,i)=>({index:i+1,width:1080,height:kind==='carousel'?1350:1920,jpeg:{key:`${id}/${id}/${i+1}-${hash}.jpg`,sha:hash,length:jpeg.length,mime:'image/jpeg'},webp:{key:`${id}/${id}/${i+1}-${sha256(webp)}.webp`,sha:sha256(webp),length:webp.length,mime:'image/webp'}}))};
  const claim:PrivateClaim={variantId:id,draftId:id,platform:'instagram',manifest,digest:'a'.repeat(64),caption:'fixture'};
  let reads=0,promotions=0,record=false,publishes=0;
  const deps={async read(){reads++;return jpeg},async promote(key:string){assert.equal(reads,manifest.cards.length);promotions++;return 'https://media.lavikasport.app/'+key},async recordPromoted(urls:string[]){assert.equal(urls.length,manifest.cards.length);assert.equal(promotions,urls.length);record=true},async publish(platform:string,urls:string[],caption:string,k?:string){assert.equal(platform,'instagram');assert.equal(k,kind);assert(record);assert.equal(urls.length,manifest.cards.length);assert.equal(caption,'fixture');publishes++;return {id:'fixture'}}};
  await assert.rejects(executePrivateClaim(claim,deps));
  assert.equal(publishes,0);
  assert.equal((await executePrivateClaim(claim,deps,true)).id,'fixture');
  assert.equal(publishes,1);
 }
});

import {immediateRequest,immediateDue,immediateVariant,publishedPill} from './schedule-immediate';
test('immediate: only explicit channel, rights, digest and optimistic version; no timing override',()=>{
 const b={immediate:true,channel:'instagram',confirmed:true,rightsConfirmed:true,cancel:false,digest:'a'.repeat(64),expected:'2027-01-01T10:00:00Z'};
 assert(immediateRequest(b));
 for(const patch of [{channel:'tiktok'},{channel:undefined},{confirmed:false},{rightsConfirmed:false},{cancel:true},{local:'2027-01-01T12:00'},{expected:''},{digest:'invalid'},{immediate:false}])assert(!immediateRequest({...b,...patch}));
 const now=Date.parse('2027-01-01T10:00:00Z');assert.equal(Date.parse(immediateDue(now))-now,45000);
});
test('immediate: only new ATLAS carousel/story, channel must match, null caption allowed',()=>{
 const v={asset_meta:{recipe:'editorial_private_v1',atlasReview:true},status:'asset_ready',platform:'instagram',format:'story',scheduled_at:null,external_post_id:null,published_at:null,caption:null,caption_needs_review:false};
 assert(immediateVariant(v,'instagram'));assert(immediateVariant({...v,format:'carousel'},'instagram'));assert(immediateVariant({...v,platform:'facebook'},'facebook'));
 for(const patch of [{status:'scheduled'},{status:'publishing'},{status:'published'},{status:'failed'},{scheduled_at:'2027-01-01'},{external_post_id:'existing'},{published_at:'2027-01-01'},{caption_needs_review:true},{asset_meta:{recipe:'editorial_private_v1'}},{format:'story_video'},{platform:'facebook'}])assert(!immediateVariant({...v,...patch},'instagram'));
});
test('immediate: source really published, not simply draft status or later date',()=>{
 const t=Date.parse('2027-01-01T10:00:00Z'),p={status:'published',is_published:true,published_at:'2027-01-01T09:00:00Z'};
 assert(publishedPill(p,t));
 for(const patch of [{status:'draft'},{status:'scheduled'},{is_published:false},{published_at:null},{published_at:'2027-01-01T11:00:00Z'}])assert(!publishedPill({...p,...patch},t));
});

import {approvedRevisionRights} from './schedule-immediate';
test('reuse rights only on persisted exact approved revision, not old digest or flag',()=>{
 const d={status:'approved',requires_approval:true,approved_at:'2027-01-01T10:00:00Z'},digest='a'.repeat(64),deck={rights_confirmed:true,approved_digest:digest};
 assert(approvedRevisionRights(d,deck,digest));
 assert(!approvedRevisionRights(d,{...deck,rights_confirmed:false},digest));
 assert(!approvedRevisionRights(d,deck,'b'.repeat(64)));
 assert(!approvedRevisionRights(d,deck,null));
 for(const patch of [{status:'draft'},{requires_approval:false},{approved_at:null},{approved_at:'invalid'}])assert(!approvedRevisionRights({...d,...patch},deck,digest));
 const b={immediate:true,channel:'instagram',confirmed:true,reuseApprovedRights:true,cancel:false,digest,expected:'2027-01-01T10:00:00Z'};
 assert(immediateRequest(b));
 assert(!immediateRequest({...b,reuseApprovedRights:false}));
});
