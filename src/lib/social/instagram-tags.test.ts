import {test} from 'node:test';
import assert from 'node:assert/strict';
import {graphIgTagFields,normalizeIgHandle,validIgTags,suggestIgTags,supportsIgTags,IG_KNOWN_PAGES} from './instagram-tags';
import {publishIgCarouselPost,publishIgStoryPhoto,publishIgStoryVideo} from '../meta/publisher';
import {immediateRequest,immediateVariant} from './schedule-immediate';
test('tags canonical, strict limits, no duplicates, context-only suggestions',()=>{
 assert.equal(normalizeIgHandle(' @Foo.Bar '),'foo.bar');
 for(const x of ['','@','foo..bar','foo.','http://foo','foo bar','a'.repeat(31)])assert.equal(normalizeIgHandle(x),null);
 assert(validIgTags([]));assert(validIgTags(['foo','bar']));
 for(const x of [['foo','foo'],['Foo'],['@foo'],['foo','bar','baz','quux'],null,{},'foo'])assert(!validIgTags(x));
 const required=['pianeta_rossoazzurro','catania_a_vita','news.rossazzurri','cataniasiamonoi46','catania46official','le_tifose_rossazzurre','magicocataniachannel','asostegnodelcatania'];
 assert(required.every(t=>(IG_KNOWN_PAGES as readonly string[]).includes(t)));
 assert(validIgTags(required,'story'));assert(validIgTags(required,'story_video'));assert(!validIgTags(required,'carousel'));assert(!validIgTags([...required,'ninth'],'story'));
 assert(!suggestIgTags('Pronostici Catania').includes('officialcataniafc'));
 assert(suggestIgTags('Catania contro Campobasso').includes('campobassofc'));assert(!suggestIgTags('Catania al Massimino').includes('campobassofc'));assert(suggestIgTags('Regolamento della Serie C').includes('tuttoc_official'));
 assert(!supportsIgTags('facebook','story'));
 assert.deepEqual(graphIgTagFields([], 'story'),{});assert.deepEqual(graphIgTagFields(undefined,'carousel'),{});
});
test('immediate traditional tagged only enters queue with explicit channel and rights',()=>{
 const b={immediate:true,channel:'instagram',confirmed:true,rightsConfirmed:true,cancel:false,digest:null,expected:'2027-01-01T10:00:00Z',igUserTags:['fixture']};
 assert(immediateRequest(b));assert(!immediateRequest({...b,igUserTags:undefined}));assert(!immediateRequest({...b,rightsConfirmed:false}));
 const v={asset_meta:{},status:'asset_ready',platform:'instagram',format:'story_video',scheduled_at:null,external_post_id:null,published_at:null};
 assert(!immediateVariant(v,'instagram'));assert(immediateVariant(v,'instagram',true));assert(!immediateVariant({...v,status:'scheduled'},'instagram',true));assert(!immediateVariant({...v,platform:'facebook'},'facebook',true));
});
test('actual Graph container calls are exact; no tagged parent or other photos, no fallback on failure',async()=>{
 const previousFetch=globalThis.fetch;
 const env={META_APP_ID:'fixture',META_APP_SECRET:'fixture',META_PAGE_ID:'fixture',META_PAGE_ACCESS_TOKEN:'fixture',META_IG_BUSINESS_ID:'igfixture'};
 const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
 const calls:{path:string;form:Record<string,string>}[]=[];let counter=0,failTag=false;
 globalThis.fetch=async (input,init)=>{
   const u=new URL(String(input instanceof Request?input.url:input));assert.equal(u.hostname,'graph.facebook.com');
   if(init?.method==='POST'){
     const form=Object.fromEntries(new URLSearchParams(init.body as URLSearchParams));delete form.access_token;calls.push({path:u.pathname,form});
     if(failTag&&form.user_tags)return new Response(JSON.stringify({error:{message:'fixture tag denied',code:100}}),{status:400});
     return Response.json({id:'sim-'+(++counter)});
   }
   return Response.json(u.searchParams.get('fields')==='permalink'?{permalink:'https://fixture.invalid/post'}:{status_code:'FINISHED'});
 };
 try{
 const tags=['fixture.one','fixture_two'];const storyTags=[...tags,'fixture3','fixture4','fixture5','fixture6','fixture7','fixture8'];
 for(const run of [()=>publishIgStoryPhoto({imageUrl:'https://fixture.invalid/a.jpg',igUserTags:storyTags}),()=>publishIgStoryVideo({videoUrl:'https://fixture.invalid/a.mp4',igUserTags:storyTags})]){
  calls.length=0;await run();assert.equal(calls.length,2);assert.equal(calls[0].form.media_type,'STORIES');assert.deepEqual(JSON.parse(calls[0].form.user_tags),storyTags.map(username=>({username})));assert(!('user_tags'in calls[1].form));assert(!('collaborators'in calls[0].form));
 }
 calls.length=0;await publishIgCarouselPost({imageUrls:['https://fixture.invalid/a.jpg','https://fixture.invalid/b.jpg','https://fixture.invalid/c.jpg'],caption:'fixture caption',igUserTags:tags});
 assert.equal(calls.length,5);const first=calls.find(c=>c.form.image_url?.endsWith('/a.jpg'))!;
 assert.equal(first.form.is_carousel_item,'true');assert.deepEqual(JSON.parse(first.form.user_tags),[{username:tags[0],x:0.2,y:0.72},{username:tags[1],x:0.5,y:0.72}]);assert.equal(calls.filter(c=>'user_tags'in c.form).length,1);assert(!('user_tags'in calls.find(c=>c.form.media_type==='CAROUSEL')!.form));
 calls.length=0;await publishIgStoryPhoto({imageUrl:'https://fixture.invalid/a.jpg',igUserTags:[]});assert(calls.every(c=>!('user_tags'in c.form)));
 calls.length=0;failTag=true;await assert.rejects(publishIgStoryPhoto({imageUrl:'https://fixture.invalid/a.jpg',igUserTags:tags}));assert.equal(calls.length,1);assert('user_tags'in calls[0].form);
 }finally{globalThis.fetch=previousFetch;for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
