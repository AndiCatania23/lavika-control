import {supabaseServer} from '@/lib/supabaseServer';
import {requireControlAdmin} from '@/lib/meta/control-admin';
import {applyErrorQuery,makeErrorListHandler,type ErrorQuery} from '@/lib/control-errors-policy';
export const GET=makeErrorListHandler({
  authorize:requireControlAdmin,
  async query(filters){
    if(!supabaseServer)return {data:null,error:true};
    return await applyErrorQuery(supabaseServer.from('job_queue').select('id,status,source,created_at,started_at,error_count,logs') as unknown as ErrorQuery,filters);
  },
});
