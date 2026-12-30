import {requireControlAdmin} from '@/lib/meta/control-admin';
import {supabaseServer} from '@/lib/supabaseServer';
import {makeResolutionHandler} from '@/lib/sync-error-resolution-policy';
export const POST=makeResolutionHandler({authorize:requireControlAdmin,async record(input,actor){
 if(!supabaseServer)throw Error('Database unavailable');
 const {data,error}=await supabaseServer.rpc('record_sync_error_resolution',{p_job_id:input.id,p_source:input.source,p_expected:input.expected,p_expected_version:input.expectedVersion,p_action:input.action,p_evidence_kind:input.evidenceKind,p_reference:input.reference,p_actor:actor});
 if(error)throw Error('Database unavailable');return data===true;
}});
