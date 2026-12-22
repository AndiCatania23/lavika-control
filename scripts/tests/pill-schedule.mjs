import assert from 'node:assert/strict';
import { romeInstant, romeInput, publicationPatch } from '../../src/lib/pillSchedule.ts';

const now = Date.parse('2026-12-22T09:00:00Z');
assert.equal(romeInstant('2026-12-22T10:30'), '2026-12-22T09:30:00.000Z');
assert.equal(romeInstant('2027-07-22T10:30'), '2027-07-22T08:30:00.000Z');
assert.equal(romeInput(new Date(now)), '2026-12-22T10:00');
for (const date of ['2027-03-28T02:30','2027-10-31T02:30','']) assert.equal(romeInstant(date), null);
for (const date of [null, undefined, 'invalid', new Date(now).toISOString(), '2026-01-01']) {
  assert.throws(() => publicationPatch('scheduled',date,now));
}
const future = '2026-12-23T12:00:00.000Z';
assert.equal(publicationPatch('scheduled',future,now).scheduled_at, future);
assert.deepEqual(publicationPatch('published',future,now), {
  status:'scheduled',scheduled_at:new Date(now).toISOString(),is_published:false,published_at:null
});
assert.equal(publicationPatch('draft',future,now).scheduled_at,null);
