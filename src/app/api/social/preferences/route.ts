import { requireMediaAdmin } from '@/lib/requireMediaAdmin';
import { supabaseServer } from '@/lib/supabaseServer';
import { NextResponse } from 'next/server';

const fields = 'id,principle,active';
const invalid = () =>
  NextResponse.json({ error: 'Preferenza non valida' }, { status: 400 });
const failure = () =>
  NextResponse.json(
    { error: 'Memoria editoriale non disponibile' },
    { status: 503 },
  );

export async function GET(req: Request) {
  const denied = await requireMediaAdmin(req);
  if (denied) return denied;
  const { data, error } = await supabaseServer!
    .from('editorial_preferences')
    .select(fields)
    .order('created_at', { ascending: false });
  return error
    ? failure()
    : NextResponse.json(data, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
}
async function save(req: Request, insert: boolean) {
  const denied = await requireMediaAdmin(req);
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  const principle =
    typeof body?.principle === 'string' ? body.principle.trim() : '';
  if (
    principle.length < 10 ||
    principle.length > 400 ||
    typeof body.active !== 'boolean' ||
    typeof (insert ? body.draftId : body.id) !== 'string'
  )
    return invalid();
  const table = supabaseServer!.from('editorial_preferences');
  const row = { principle, active: body.active };
  const op = insert
    ? table.insert({ ...row, draft_id: body.draftId })
    : table.update(row).eq('id', body.id);
  const { data, error } = await op.select(fields).single();
  return error ? failure() : NextResponse.json(data);
}
export const POST = (req: Request) => save(req, true);
export const PATCH = (req: Request) => save(req, false);
