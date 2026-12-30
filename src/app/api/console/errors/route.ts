import {supabaseServer} from '@/lib/supabaseServer';
import {requireControlAdmin} from '@/lib/meta/control-admin';
import {applyErrorQuery,makeErrorListHandler,type ErrorQuery} from '@/lib/control-errors-policy';
export const GET=makeErrorListHandler({
  authorize:requireControlAdmin,
  async query(filters){
    if(!supabaseServer)return {data:null,error:true};
    return await applyErrorQuery(supabaseServer.from('sync_error_register').select('id,status,source,created_at,started_at,error_count,has_logs,resolution,resolution_at,resolution_evidence,resolution_actor_kind,resolution_version,archived') as unknown as ErrorQuery,filters);
  },
});
