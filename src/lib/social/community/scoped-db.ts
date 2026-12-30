import {createClient} from '@supabase/supabase-js';

/** Same server credentials, per-request fetch cancellation. No new secret or session. */
export function contextScopedDb(signal: AbortSignal) {
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || signal.aborted) return null;
  const scopedFetch: typeof fetch = (input, init) => {
    signal.throwIfAborted();
    const inherited = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const combined = inherited ? AbortSignal.any([signal,inherited]) : signal;
    return fetch(input,{...init,signal:combined,cache:'no-store',redirect:'error'});
  };
  return createClient(url,key,{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:scopedFetch},
  });
}
