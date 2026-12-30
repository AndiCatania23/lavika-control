import {NextResponse} from 'next/server';
import {PRIVATE_ERROR_HEADERS as headers} from '@/lib/control-errors-policy';
/** Historical failures are incident evidence. This legacy destructive operation is disabled. */
export async function POST(){return NextResponse.json({ok:false,error:'Cancellazione disabilitata. Lo storico resta disponibile.'},{status:410,headers});}
