import { NextResponse } from 'next/server';
import {PRIVATE_MODE} from '@/lib/social/private-editorial/adapter';
import { supabaseServer as db } from '@/lib/supabaseServer';

const send = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
const fields = 'status,step,note,draft_id,queued_at,started_at';

async function handle(request: Request) {
  if (!db) return send({ error: 'Database non disponibile' }, 503);
  const token = request.headers
    .get('authorization')
    ?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return send({ error: 'Accedi a Control' }, 401);
  const {
    data: { user },
    error,
  } = await db.auth.getUser(token);
  if (!user || error)
    return send({ error: 'Rinnova la sessione di Control' }, 401);
  const admin = await db
    .from('dev_admins')
    .select('user_id')
    .eq('user_id', user.id)
    .limit(1)
    .maybeSingle();
  if (!admin.data)
    return send({ error: 'Accesso riservato alla redazione' }, 403);
  const id = new URL(request.url).searchParams.get('pill') || '';
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
    return send({ error: 'Pill non valida' }, 400);
  const current = async () =>
    db!
      .from('editorial_carousel_jobs')
      .select(fields)
      .eq('pill_id', id)
      .maybeSingle();
  const job = await current();
  if (job.error)
    return send({ error: 'Coda temporaneamente non disponibile' }, 503);
  if (job.data && job.data.status !== 'ready' && job.data.status !== 'failed')
    return send(job.data);
  const existing = await db
    .from('social_drafts')
    .select('id,status,social_variants!inner(format)')
    .eq('source_type', 'pill')
    .eq('source_id', id)
    .eq('social_variants.format', 'carousel')
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing.error)
    return send({ error: 'Verifica delle bozze non riuscita' }, 503);
  if (existing.data)
    return send({
      status: 'ready',
      draft_id: existing.data.id,
      note: job.data?.note,
    });
  if (request.method === 'GET')
    return send(job.data?.status === 'failed' ? job.data : { status: 'idle' });
  if(!PRIVATE_MODE())return send({error:'Staging privato in pausa; nessuna bozza avviata'},503);
  const pill = await db
    .from('pills')
    .select('id,status,content')
    .eq('id', id)
    .maybeSingle();
  if (
    !pill.data?.content?.trim() ||
    ['cancelled', 'rejected'].includes(pill.data.status)
  )
    return send({ error: 'Pill non disponibile' }, 409);
  const values = {
    pill_id: id,
    requested_by: user.id,
    status: 'queued',
    step: 'In coda sul Mac',
    note: null,
    draft_id: null,
    lease: null,
    started_at: null,
    queued_at: new Date().toISOString(),
  };
  const jobs = db.from('editorial_carousel_jobs');
  const write = job.data
    ? await jobs.update(values).eq('pill_id', id).eq('status', job.data.status)
    : await jobs.insert(values);
  if (write.error && write.error.code !== '23505')
    return send({ error: 'Impossibile avviare il carosello' }, 503);
  const result = await current();
  return result.data
    ? send(result.data)
    : send({ error: 'Verifica della coda non riuscita' }, 503);
}
export const GET = handle;
export const POST = handle;
