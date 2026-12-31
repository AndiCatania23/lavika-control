import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

test('Control video analytics: require validated admin before all six metric reads', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-service-key';
  const original = globalThis.fetch;
  const require = createRequire(import.meta.url);
  const admin = 'fixture-admin-000000000000';
  const regular = 'fixture-reader-00000000000';
  const actor = n => '11111111-1111-4111-8111-11111111111' + n;
  let offline = false;
  let reads = 0;
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    assert.equal(url.host, 'fixture.invalid');
    const token = req.headers.get('authorization');
    if (url.pathname === '/auth/v1/user') {
      if (token === 'Bearer ' + admin) return Response.json({ id: actor(1) });
      if (token === 'Bearer ' + regular) return Response.json({ id: actor(2) });
      return Response.json({message:'Session expired'}, {status:401});
    }
    if (url.pathname === '/rest/v1/dev_admins') {
      if (offline) return Response.json({message:'Unavailable'}, {status:400});
      return Response.json(url.searchParams.get('user_id') === 'eq.' + actor(1) ? [{user_id:actor(1)}] : []);
    }
    reads++;
    assert.equal(url.pathname, '/rest/v1/content_events');
    return Response.json([]);
  };
  try {
    for (const prefix of ['total', 'user']) for (const scope of ['format', 'season', 'episode']) {
      const slug = prefix + '-per-' + scope;
      const { GET } = require('../../src/app/api/metrics/views/' + slug + '/route.ts');
      const check = async (login, status) => {
        const headers = login ? {authorization:'Bearer ' + login} : {};
        const result = await GET(new Request('https://control.invalid/api/metrics/views/' + slug + '?format_id=test', {headers}));
        assert.equal(result.status, status, slug);
        assert.equal(result.headers.get('cache-control'), 'private, no-store');
        assert.equal(result.headers.get('vary'), 'Authorization');
        if (status !== 200) assert.deepEqual(Object.keys(await result.json()), ['error']);
      };
      const before = reads;
      await check(null, 401);
      await check('fixture-invalid-0000000000', 401);
      await check(regular, 403);
      offline = true;
      await check(admin, 503);
      offline = false;
      assert.equal(reads, before);
      await check(admin, 200);
      assert.equal(reads, before + 1);
    }
  } finally { globalThis.fetch = original; }
});

