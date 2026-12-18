import { plan, outline } from './editor.mjs';
import { checkStory } from './story.mjs';

export async function memory(db) {
  const [preferences, history] = await Promise.all([
    db
      .from('editorial_preferences')
      .select('principle')
      .eq('active', true)
      .order('created_at', { ascending: false }),
    db
      .from('social_variants')
      .select(
        'slides:asset_meta->editorial->slides,angle:asset_meta->editorial->>angle',
      )
      .eq('platform', 'instagram')
      .eq('format', 'carousel')
      .eq('asset_meta->>recipe', 'editorial_v1')
      .order('created_at', { ascending: false })
      .limit(10),
  ]);
  if (preferences.error || history.error)
    throw Error('Memoria editoriale non disponibile');
  return {
    principles: preferences.data.map((p) => p.principle),
    recent: history.data.map(({ slides, angle }) => ({
      headline: slides?.[0] ? headline(slides[0]) : '',
      angle,
    })),
  };
}
export const headline = (s) => [s.title, s.italic].join(' ').trim();
const key = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export function checkHeadline(s) {
  if (
    !s.title.trim() ||
    s.title.length > 26 ||
    s.italic.length > 34 ||
    /\b(oggi|domani|ieri|stasera)\b/i.test(headline(s))
  )
    throw Error('Titolo fuori misura o data relativa');
}
export function checkIdeas(ideas) {
  const choices = ideas.candidates;
  if (
    choices.length < 4 ||
    new Set(choices.map((c) => key(headline(c)))).size !== choices.length ||
    new Set(choices.map((c) => key(c.angle)).filter(Boolean)).size < 3
  )
    throw Error(
      'Servono almeno quattro titoli distinti con tre prospettive diverse',
    );
  choices.forEach(checkHeadline);
}
export async function direct(pill, context = {}) {
  let ideas,
    error = '';
  for (let i = 0; i < 3; i++) {
    if (!ideas) {
      const next = await plan(null, [], [], null, null, {
        brainstorm: true,
        pill,
        context,
        error,
      });
      try {
        checkIdeas(next);
        ideas = next;
        error = '';
      } catch (e) {
        error = e.message;
        continue;
      }
    }
    const decision = await outline(pill, error, ideas, context);
    try {
      const beats = checkStory(decision, pill);
      const chosen = ideas.candidates[decision.winner - 1];
      if (
        !chosen ||
        !decision.reason.trim() ||
        !decision.path.trim() ||
        beats.some((b) => !b.question.trim() || !b.payoff.trim())
      )
        throw Error('Scelta o filo narrativo incompleto');
      return {
        beats,
        direction: {
          ...ideas,
          chosen,
          reason: decision.reason,
          path: decision.path,
          version: 2,
        },
      };
    } catch (e) {
      error = e.message;
    }
  }
  throw Error(error);
}
export function challenge(direction, alternative) {
  checkHeadline(alternative);
  if (
    !alternative.reason.trim() ||
    key(headline(direction.chosen)) === key(headline(alternative))
  )
    throw Error(
      'Revisione del titolo priva di una proposta distinta e motivata',
    );
  direction.chosen = { title: alternative.title, italic: alternative.italic };
  direction.reason = alternative.reason;
  direction.revised = true;
}
export function align(p, direction) {
  const { title, italic } = direction.chosen;
  Object.assign(p.slides[0], { title, italic });
}
