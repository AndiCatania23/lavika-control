import { memory } from './direction.mjs';
import { uploadPrivateSlides } from './upload.mjs';
import { createClient } from '@supabase/supabase-js';

import { produce } from './produce.mjs';
const env = process.env;
const db = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);
async function run() {
  if(env.EDITORIAL_PRIVATE_MODE_ENABLED!=='true'||env.EDITORIAL_MANUAL_MODE_ENABLED==='true')return; // Fail closed; do not claim or publish legacy assets.
  const budget=await db.rpc('private_editorial_storage_budget');if(budget.error||budget.data!==true)throw Error('Budget storage privato non disponibile');
  const { data, error } = await db.rpc('claim_private_editorial_next');
  if (error) throw error;
  const job = data[0];
  if (!job) return;
  const id = job.pill_id;
  const update = async (values) => {
    const r = await db
      .from('editorial_carousel_jobs')
      .update(values)
      .eq('pill_id', id)
      .eq('lease', job.lease)
      .select('status')
      .single();
    if (r.error) throw r.error;
  };
  let stage = 'Lettura della Pill';
  const step = async (step) => {
    stage = step;
    console.log(new Date().toISOString(), id, stage);
    await update({ step });
  };
  try {
    const { data: pill, error } = await db
      .from('pills')
      .select(
        'id,title,content,image_url,status,source_attribution,published_at,pill_category',
      )
      .eq('id', id)
      .single();
    if (error) throw error;
    const recent = await db
      .from('social_variants')
      .select('signature:asset_meta->editorial->>signature')
      .eq('platform', 'instagram')
      .eq('format', 'carousel')
      .in('asset_meta->>recipe',['editorial_v1','editorial_private_v1'])
      .order('created_at', { ascending: false })
      .limit(3);
    const { files, plan } = await produce(
      pill,
      step,
      (recent.data || []).map((r) => r.signature).filter(Boolean),
      await memory(db),
    );
    await step('Verifica delle immagini caricate');
    const manifest=await uploadPrivateSlides(db,id,job.lease,files);
    await step('Consegna privata al Composer');
    const result=await db.rpc('finish_editorial_carousel_private',{p_id:id,p_lease:job.lease,p_source:pill,p_plan:plan,p_manifest:manifest});
    if (result.error) throw result.error;
    console.log('Bozza', result.data);
  } catch (e) {
    const message =
      /^(Memoria editoriale non disponibile|Piano narrativo incompleto|Servono almeno quattro titoli|Titolo fuori misura|Foto insufficienti|Archivio fotografico|Servono almeno due|Nessuna foto nuova|Quota ChatGPT|Pill aggiornata|Fotografia mancante|Testo troppo lungo|La revisione|Serve una fotografia)/.test(
        e.message,
      )
        ? e.message.slice(0, 145)
        : 'Controlla la richiesta e riprova.';
    console.error(id, stage, e.code || e.name, message);
    await update({
      status: 'failed',
      lease: null,
      step: 'Da riprovare',
      note: stage + ' · ' + message,
    });
  }
}
do {
  try {
    await run();
  } catch (e) {
    console.error('Coda non disponibile', e.code || e.name);
    if (!process.argv.includes('--watch')) process.exitCode = 1;
  }
  if (!process.argv.includes('--watch')) break;
  await new Promise((resolve) => setTimeout(resolve, 30000));
} while (true);
