import {getMetaConfig,getFbPageInfo,getIgAccountInfo,debugPageToken} from '@/lib/meta/client';
import {MEDIA_PUBLIC_BASE_URL,r2MediaClient} from '@/lib/r2MediaClient';
import {PRIVATE_MODE} from '@/lib/social/private-editorial/adapter';

export function checkReadiness(input:{configured:boolean;valid:boolean;expiresAt:number;dataExpiresAt:number;appMatch:boolean;pageMatch:boolean;igMatch:boolean;pageName:string;username:string;scopes:string[];privateMode:boolean;privateStorage:boolean;host:boolean},now=Date.now()){
 const fresh=(t:number)=>t===0||t*1000>now;
 const common=input.configured&&input.valid&&fresh(input.expiresAt)&&fresh(input.dataExpiresAt)&&input.appMatch;
 const instagram=common&&input.igMatch&&input.username.toLowerCase()==='lavikasport'&&input.scopes.includes('instagram_content_publish');
 const facebook=common&&input.pageMatch&&input.pageName.trim().toLowerCase().replace(/\s+/g,' ')==='lavika sport'&&input.scopes.includes('pages_manage_posts');
 return {instagram,facebook,privateReady:input.privateMode&&input.privateStorage&&input.host};
}
export async function scheduleReadiness(){
 const cfg=getMetaConfig();
 const no={instagram:false,facebook:false,privateReady:false};
 if(!cfg)return no;
 try {
  const [token,page,ig]=await Promise.all([debugPageToken(),getFbPageInfo(),getIgAccountInfo()]);
  return checkReadiness({configured:true,valid:token.is_valid,expiresAt:token.expires_at,dataExpiresAt:token.data_access_expires_at,appMatch:token.app_id===cfg.appId,pageMatch:page.id===cfg.pageId,igMatch:ig.id===cfg.igBusinessId,pageName:page.name,username:ig.username,scopes:token.scopes??[],privateMode:PRIVATE_MODE(),privateStorage:Boolean(r2MediaClient),host:MEDIA_PUBLIC_BASE_URL==='https://media.lavikasport.app'});
 }catch{return no}
}
