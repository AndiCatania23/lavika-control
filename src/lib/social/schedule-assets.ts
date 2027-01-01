export function isTrustedScheduledAsset(url:unknown){
 if(typeof url!=='string')return false;
 try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&(u.hostname==='media.lavikasport.app'||u.hostname==='pub-caae50e77b854437b46967f95fd48914.r2.dev')&&u.pathname.length>1}catch{return false}
}
export function readyScheduledAssets(v:{format:string;asset_url?:unknown;asset_urls?:unknown}){
 return v.format==='carousel'?Array.isArray(v.asset_urls)&&v.asset_urls.length>=2&&v.asset_urls.length<=10&&v.asset_urls.every(isTrustedScheduledAsset):isTrustedScheduledAsset(v.asset_url);
}
