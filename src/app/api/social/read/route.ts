import {NextResponse} from 'next/server';
import {requireControlAdmin} from '@/lib/meta/control-admin';
import {getSocialReader} from '@/lib/meta/social-read-provider';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export async function GET(request:Request){
 const auth=await requireControlAdmin(request);
 if(!auth.ok)return NextResponse.json({code:auth.code},{status:auth.status,headers});
 const canary=new URL(request.url).searchParams.get('canary')==='1';
 const reader=await getSocialReader(canary);
 if(!reader)return NextResponse.json({code:'capabilities_not_approved'},{status:503,headers});
 const result=await reader.read(auth.id,request,canary);
 return NextResponse.json({code:result.code,data:result.data,cursor:result.cursor,canary},{status:result.status,headers});
}
// No route for POST/PATCH/DELETE; framework returns method not allowed.
