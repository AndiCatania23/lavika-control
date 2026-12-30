import { requireMediaAdmin } from '@/lib/requireMediaAdmin';
import { supabaseServer } from '@/lib/supabaseServer';
import { NextResponse } from 'next/server';

export async function editorialGuard(req: Request, column: 'draft_id' | 'id', id: string) {
  const result = await supabaseServer!.from('social_variants')
    .select('id').eq(column, id).in('asset_meta->>recipe', ['editorial_v1','editorial_private_v1']).limit(1);
  if (result.error) return NextResponse.json({error:'Verifica editoriale non disponibile'}, {status:503});
  return result.data.length ? requireMediaAdmin(req) : null;
}
