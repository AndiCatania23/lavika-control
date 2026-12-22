const rome = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function romeInput(date: Date) {
  return rome.format(date).replace(' ', 'T');
}

// Reject the missing spring hour and ambiguous autumn hour.
export function romeInstant(input: string) {
  const local = Date.parse(input + ':00Z');
  if (!Number.isFinite(local)) return null;
  const matches = [1, 2].map(offset => new Date(local - offset * 3600000))
    .filter(date => romeInput(date) === input);
  return matches.length === 1 ? matches[0].toISOString() : null;
}

export function publicationPatch(status: string, scheduledAt: unknown, now = Date.now()) {
  // Both actions use the same queue. Its worker publishes before sending the push.
  if (status === 'published' || status === 'scheduled') {
    const time = status === 'published' ? now : typeof scheduledAt === 'string' ? Date.parse(scheduledAt) : NaN;
    if (!Number.isFinite(time) || time < now || (status === 'scheduled' && time === now)) {
      throw new Error('Scegli una data e un’ora future oppure usa “Pubblica ora”.');
    }
    return { status: 'scheduled', scheduled_at: new Date(time).toISOString(), is_published: false, published_at: null };
  }
  if (status === 'draft' || status === 'rejected') {
    return { status, scheduled_at: null, is_published: false, published_at: null };
  }
  throw new Error('Stato non valido');
}
