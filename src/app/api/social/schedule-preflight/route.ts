import {NextResponse} from 'next/server';
import {supabaseServer} from '@/lib/supabaseServer';
import {authorized} from '@/lib/social/schedule-auth';
import {scheduleReadiness} from '@/lib/social/schedule-preflight';
export async function POST(req:Request){
 const headers={'Cache-Control':'private, no-store'};
 if(!authorized(process.env.SUPABASE_SERVICE_ROLE_KEY,req.headers.get('x-schedule-time'),req.headers.get('x-schedule-nonce'),req.headers.get('x-schedule-signature'),Date.now(),'schedule-preflight'))return NextResponse.json({error:'Accesso negato'},{status:401,headers});
 if(!supabaseServer)return NextResponse.json({error:'Non disponibile'},{status:503,headers});
 const nonce=await supabaseServer.from('social_schedule_worker_nonce_v1').insert({id:req.headers.get('x-schedule-nonce')});
 if(nonce.error)return NextResponse.json({error:'Richiesta non verificabile'},{status:409,headers});
 return NextResponse.json({...await scheduleReadiness(),enabled:process.env.SOCIAL_SCHEDULE_ENABLED==='true'},{headers});
}
