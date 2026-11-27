import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireMediaAdmin } from '@/lib/requireMediaAdmin';
import { supabaseServer } from '@/lib/supabaseServer';

const uuid = z.uuid();
const date = z.iso.date();
const money = z.number().int().max(100_000_000_000);
const entity = z.enum(['agreement', 'payment']);
const tables = { agreement: 'sponsor_agreements', payment: 'sponsor_payments' } as const;
const edit = z.discriminatedUnion('entity', [
  z.object({ entity: z.literal('agreement'), data: z.object({
    id: uuid.optional(), sponsor_id: uuid,
    title: z.string().trim().min(1).max(150),
    amount_cents: money.nonnegative(),
    coverage: z.array(z.enum(['home_card', 'home_logo', 'pills_card', 'pills_logo', 'video_spot']))
      .min(1).max(5).transform(spaces => [...new Set(spaces)]),
    coverage_notes: z.string().trim().max(2500).nullable(),
    starts_on: date, ends_on: date,
    status: z.enum(['draft', 'confirmed', 'cancelled']),
  }).refine(value => value.starts_on <= value.ends_on) }),
  z.object({ entity: z.literal('payment'), data: z.object({
    id: uuid.optional(), agreement_id: uuid, amount_cents: money.positive(),
    due_on: date.nullable(), paid_on: date.nullable(), note: z.string().trim().max(500).nullable(),
  }).refine(value => !!(value.due_on || value.paid_on)) }),
]);

const agreementFields = 'id,sponsor_id,title,amount_cents,coverage,coverage_notes,starts_on,ends_on,status';
const paymentFields = 'id,agreement_id,amount_cents,due_on,paid_on,note';
const noCache = { headers: { 'Cache-Control': 'private, no-store' } };
type Payment = { id: string; amount_cents: number; paid_on: string | null };

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { ...noCache, status });
}

function databaseError(problem: { code: string; message: string }) {
  switch (problem.message) {
    case 'sponsor_payment_over_agreed': return error('La somma dei pagamenti supera l’importo pattuito.', 409);
    case 'sponsor_payment_status': return error('Conferma l’accordo prima di registrare un incasso. Gli accordi annullati non accettano nuovi pagamenti.', 409);
    case 'sponsor_agreement_has_receipts': return error('L’accordo ha già incassi registrati. Deve restare confermato.', 409);
  }
  if (problem.code === '23503') return error('Controlla che l’accordo esista e scollega assegnazioni o pagamenti prima di eliminarlo.', 409);
  if (problem.code === '23514') return error('I dati dell’accordo o del pagamento non sono validi.', 400);
  console.error('[sponsor agreements] database error', problem.code, problem.message);
  return error('Accordi sponsor non disponibili', 503);
}

export async function GET(request: Request) {
  const denied = await requireMediaAdmin(request);
  if (denied) return denied;
  if (!supabaseServer) return error('Accordi sponsor non disponibili', 503);
  const query = new URL(request.url).searchParams;
  if (query.get('summary') === '1') {
    const { data, error: problem } = await supabaseServer.rpc('sponsor_revenue_summary');
    if (problem) return databaseError(problem);
    return NextResponse.json(data, noCache);
  }

  const sponsor = uuid.safeParse(query.get('sponsor_id'));
  if (!sponsor.success) return error('Sponsor non valido', 400);
  const { data, error: problem } = await supabaseServer.from(tables.agreement)
    .select(`${agreementFields},sponsor_payments(${paymentFields})`)
    .eq('sponsor_id', sponsor.data).order('starts_on', { ascending: false }).order('id')
    .order('due_on', { referencedTable: 'sponsor_payments', nullsFirst: false })
    .order('id', { referencedTable: 'sponsor_payments' });
  if (problem) return databaseError(problem);

  const agreements = [];
  const payments = [];
  let agreed = 0;
  let collected = 0;
  for (const { sponsor_payments, ...agreement } of data) {
    agreements.push(agreement);
    payments.push(...sponsor_payments);
    if (agreement.status !== 'confirmed') continue;
    agreed += agreement.amount_cents;
    collected += sponsor_payments.reduce(
      (sum: number, payment: Payment) => sum + (payment.paid_on ? payment.amount_cents : 0), 0,
    );
  }
  return NextResponse.json({
    agreements, payments,
    totals: { agreed_cents: agreed, collected_cents: collected, outstanding_cents: agreed - collected },
  }, noCache);
}

export async function POST(request: Request) {
  const denied = await requireMediaAdmin(request);
  if (denied) return denied;
  if (!supabaseServer) return error('Accordi sponsor non disponibili', 503);
  const parsed = edit.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error('Verifica l’importo, le date e la copertura indicati.', 400);
  const { entity: type, data } = parsed.data;
  if (type === 'payment' && 'paid_on' in data && data.paid_on) {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
    if (data.paid_on > today) return error('La data di incasso non può essere futura.', 400);
  }

  const { id, ...attributes } = data;
  const table = supabaseServer.from(tables[type]);
  const saved = await (id ? table.update(attributes).eq('id', id) : table.insert(attributes)).select('id').maybeSingle();
  if (saved.error) return databaseError(saved.error);
  if (!saved.data) return error('Elemento non trovato', 404);
  return NextResponse.json({ id: saved.data.id }, noCache);
}

export async function DELETE(request: Request) {
  const denied = await requireMediaAdmin(request);
  if (denied) return denied;
  if (!supabaseServer) return error('Accordi sponsor non disponibili', 503);
  const query = new URL(request.url).searchParams;
  const type = entity.safeParse(query.get('entity'));
  const id = uuid.safeParse(query.get('id'));
  if (!type.success || !id.success) return error('Identificativo non valido', 400);
  const removed = await supabaseServer.from(tables[type.data]).delete().eq('id', id.data).select('id').maybeSingle();
  if (removed.error) return databaseError(removed.error);
  if (!removed.data) return error('Elemento non trovato', 404);
  return NextResponse.json({ ok: true }, noCache);
}
