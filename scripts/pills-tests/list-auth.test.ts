import { test } from 'node:test';
import assert from 'node:assert/strict';

test('GET list verifies caller before pills/RPC, rejects unavailable and preserves authorized list', async () => {
  // Deliberately unreachable synthetic URL and keys. No real network permitted.
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-service-key';
  const admin = 'fixture-admin-token-00000000000';
  const other = 'fixture-nonadmin-token-00000000';
  const calls: string[] = [];
  let failList = false;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.host, 'fixture.invalid');
    calls.push(url.pathname);
    const json = (body: unknown, status=200) => Response.json(body, { status });
    if (url.pathname === '/auth/v1/user') {
      const token = request.headers.get('authorization');
      if(token === `Bearer ${admin}`) return json({ id:'fixture-admin' });
      if(token === `Bearer ${other}`) return json({ id:'fixture-other' });
      return json({message:'Invalid token'},401);
    }
    if(url.pathname === '/rest/v1/dev_admins') return json(url.searchParams.get('user_id')==='eq.fixture-admin' ? [{user_id:'fixture-admin'}] : []);
    if(url.pathname === '/rest/v1/pills') return failList ? json({message:'unavailable'},503) : json([{id:'fixture-pill',status:'draft',views:1}]);
    if(url.pathname === '/rest/v1/rpc/pill_view_stats') return json([{pill_id:'fixture-pill',views:4,unique_sessions:3}]);
    throw Error('Unexpected request');
  };
  try {
    const { GET } = await import('../../src/app/api/dev/pills/route');
    const run = async (token?:string) => {
      const response = await GET(new Request('https://control.invalid/api/dev/pills',{headers:token ? {Authorization:`Bearer ${token}`} : {}}));
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      assert.equal(response.headers.get('vary'),'Authorization');
      return response;
    };
    assert.equal((await run()).status,401);
    assert.equal(calls.length,0);
    assert.equal((await run('fixture-invalid-token-000000')).status,401);
    assert.equal((await run(other)).status,403);
    assert.ok(!calls.some(p=>p.includes('/pills')||p.includes('/rpc/')));
    const ok = await run(admin); assert.equal(ok.status,200);
    assert.deepEqual(await ok.json(),[{id:'fixture-pill',status:'draft',views:4,impressions:4}]);
    failList = true;
    const failed = await run(admin); assert.equal(failed.status,503);
    assert.ok(!Array.isArray(await failed.json()));
  } finally { globalThis.fetch=original; }
});
