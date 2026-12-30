import {uuid} from './protocol';
import {contextEnabled} from './context-policy';

/** No client-side secret or owner identifier. Empty configuration is OFF. */
export function replyReadinessConfig(){
  const owner=process.env.COMMUNITY_REPLY_OWNER_ID;
  const origin=process.env.COMMUNITY_REPLY_CONTROL_ORIGIN;
  if(!contextEnabled()||process.env.COMMUNITY_REPLY_READINESS_ENABLED!=='true'||!uuid(owner)||!origin)return null;
  try {
    const url=new URL(origin);
    if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password)return null;
    return {owner,origin};
  }catch{return null;}
}
