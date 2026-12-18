// Source policies identify the subject of an archive, never a particular frame.
export const clubFeeds = [
  { club: 'Perth Glory', host: 'perthglory.com.au', match: /\bPerth Glory\b/i },
];
export function newsClub(pill) {
  return clubFeeds.find((f) => f.match.test(pill.title + ' ' + pill.content))
    ?.club;
}
export function checkStory(brief, pill) {
  const story = brief.beats;
  if (!Array.isArray(story) || story.length < 2 || story.length > 8)
    throw Error('Piano narrativo incompleto');
  const corporate =
    /stipend|liquidit|scadenze? federal|propriet[àa]|bilancio|insolven|societari/i.test(
      pill.title + ' ' + pill.content,
    );
  const paragraphs = pill.content.split(/\n\s*\n/).filter((x) => x.trim());
  if (corporate && paragraphs.length >= 4 && story.length < 4)
    throw Error('La storia societaria richiede almeno quattro passaggi');
  const club = newsClub(pill);
  if (
    club &&
    pill.title.toLowerCase().startsWith(club.toLowerCase()) &&
    story[0].club !== club
  )
    throw Error('Il soggetto della copertina deve essere ' + club);
  for (const beat of story) {
    if (
      !beat.fact?.trim() ||
      !beat.evidence?.trim() ||
      !pill.content
        .replace(/\s+/g, ' ')
        .includes(beat.evidence.replace(/\s+/g, ' ').trim())
    )
      throw Error(
        'Ogni passaggio richiede una prova testuale letterale dalla Pill',
      );
    if (beat.club !== 'Catania' && beat.club !== club && beat.club !== 'altro')
      throw Error('Contesto non presente nella Pill');
    if (
      club &&
      new RegExp(club, 'i').test(beat.evidence) &&
      !/catania/i.test(beat.evidence) &&
      beat.club !== club
    )
      throw Error('Contesto fotografico errato nella scaletta');
  }
  return story;
}
export function checkCoverage(slides, photos, beats) {
  if (!beats) return;
  if (slides.length !== beats.length)
    throw Error(
      'Conserva i ' + beats.length + ' passaggi obbligatori, uno per slide',
    );
  for (const [i, s] of slides.entries()) {
    const beat = beats[i],
      club = photos[s.photo - 1]?.meta?.club;
    if (!club || club !== beat.club)
      throw Error(
        'Slide ' + (i + 1) + ': scegli una foto del contesto ' + beat.club,
      );
    if (s.beat !== i + 1)
      throw Error('Ordine narrativo errato, rispetta la scaletta');
  }
}
export function needs(brief) {
  const map = new Map();
  for (const b of brief.beats || [])
    map.set(b.club, (map.get(b.club) || 0) + 1);
  return map;
}
export function archiveLinks(html, feed, keys) {
  const links = [];
  for (const m of html.matchAll(
    /<a\b[^>]*href="([^"]+)"[^>]*class="entry-thumbnail[^"]*"[^>]*>\s*<img\b[^>]*?\bsrc="([^"]+)"/gi,
  )) {
    const [, page, raw] = m;
    if (
      !page.startsWith('https://' + feed.host + '/news/') ||
      !raw.startsWith('https://' + feed.host + '/wp-content/uploads/')
    )
      continue;
    const url = raw.split('?')[0],
      file = url.split('/').pop(),
      scene = page.split('/').filter(Boolean).pop().replaceAll('-', ' ');
    if (
      /\balw\b|\bnpl\b|women|girls|youth|academy|whatsapp|graphic|fixture|wallpaper|poster|composite|\bwide\b|ticket-sale|sponsor|badge|holding-graphic/i.test(
        file + ' ' + scene,
      )
    )
      continue;
    const score = keys.filter((k) => file.toLowerCase().includes(k)).length;
    const type = score
      ? 'subject'
      : /stadium|park|shed|ground|precinct|tunnel|stands|venue|pitch/i.test(
            file,
          )
        ? 'place'
        : /fans|crowd|flag|supporter/i.test(file)
          ? 'fans'
          : /players|team|huddle|group|squad|training/i.test(file)
            ? 'group'
            : /alm|ball|action|match/i.test(file + ' ' + scene)
              ? 'action'
              : 'other';
    links.push({
      page,
      url,
      club: feed.club,
      scene,
      credit: feed.host,
      kind: type,
      rank: score * 30 + (/cropped|web/i.test(file) ? 5 : 0),
    });
  }
  return links;
}
export function diverse(items) {
  const groups = new Map(),
    out = [];
  for (const x of items.sort((a, b) => b.rank - a.rank)) {
    if (!groups.has(x.kind)) groups.set(x.kind, []);
    groups.get(x.kind).push(x);
  }
  while (out.length < items.length)
    for (const g of groups.values()) if (g.length) out.push(g.shift());
  return out;
}
