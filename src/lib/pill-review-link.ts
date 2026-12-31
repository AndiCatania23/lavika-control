const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isPillReviewId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}
export function pillReviewPath(id: string): string {
  if (!isPillReviewId(id)) throw Error('ID pillola non valido');
  return '/pills?filter=draft&pill=' + id;
}
export function readPillReview(search: { getAll(name: string): string[] }) {
  const pills = search.getAll('pill');
  if (!pills.length) return { mode: 'list' } as const;
  const filters = search.getAll('filter');
  if (pills.length !== 1 || filters.length !== 1 || filters[0] !== 'draft' || !isPillReviewId(pills[0])) {
    return { mode: 'invalid' } as const;
  }
  return { mode: 'review', id: pills[0] } as const;
}
/** Only the exact canonical relative review URL can survive sign-in. */
export function safePillReviewReturn(value: string | null): string | null {
  if (!value || !value.startsWith('/pills?') || value.includes('#')) return null;
  const search = new URLSearchParams(value.slice('/pills?'.length));
  const parsed = readPillReview(search);
  return parsed.mode === 'review' && value === pillReviewPath(parsed.id) ? value : null;
}
