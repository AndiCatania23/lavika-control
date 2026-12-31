import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

test('Control: authenticated published Pill only, no identifiers, partial data never means zero', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-service-key';
  const id = '11111111-1111-4111-8111-111111111111';
  const actor = n => '22222222-2222-4222-8222-22222222222' + n;
  const from = '2026-01-01T11:00:00Z', later = '2026-01-01T11:10:00Z';
  const admin = 'fixture-admin-000000000000';
  const orig = globalThis.fetch;
  const log = [];
  let mode = '';
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init), url = new URL(req.url);
    const table = url.pathname.split('/').pop(), q = url.searchParams;
    log.push({ table, q, host: url.host, method: req.method });
    const rows = (items, size = items.length) => Response.json(items, {headers:{'Content-Range':'*/'+size}});
    if (table === 'user') return Response.json({ id: req.headers.get('authorization') === 'Bearer '+admin ? actor(1) : actor(2) });
    if (table === 'dev_admins') return rows(q.get('user_id') === 'eq.'+actor(1) ? [{user_id:actor(1)}] : []);
    if (table === 'pills') return rows(mode==='draft' ? [] : [{published_at:from}]);
    if (mode==='error' || mode===table) return Response.json({message:'fixture error'}, {status:400});
    if (mode==='empty') return rows([]);
    if (table === 'v_insights_events') {
      const events = [1,1,2,3,4].map((n,i)=>({id:String(i),user_id:actor(n),occurred_at:later}));
      if (mode==='truncated') return rows(events,6);
      if (mode==='paged') return rows(q.get('offset')==='0'?events.slice(0,2):events.slice(2),5);
      return rows(events);
    }
    if (table === 'user_profiles') return rows([1,2,3].map(n=>({id:actor(n),created_at:n===3?'2026-01-02T00:00:00Z':from})));
    if (table === 'notification_deliveries') return rows([1,1,2,3].map((n,i)=>({id:i+1,user_id:actor(n),clicked_at:n===3?null:later})));
    throw Error('Unexpected request');
  };
  try {
    const { GET } = createRequire(import.meta.url)('../../src/app/api/dev/pills/metrics/route.ts');
    const run = async (token=admin, pill=id) => {
      const res = await GET(new Request('https://control.invalid/api/dev/pills/metrics?id='+pill,
        {headers:token?{authorization:'Bearer '+token}:{}}));
      assert.equal(res.headers.get('cache-control'),'private, no-store');
      assert.equal(res.headers.get('vary'),'Authorization');
      return res;
    };
    assert.equal((await run('')).status,401);
    assert.equal((await run('fixture-other-000000000000')).status,403);
    assert.equal((await run(admin,'broken')).status,400);
    assert.ok(!log.some(x=>x.table==='pills'));
    mode='draft'; assert.equal((await run()).status,404);
    assert.ok(!log.some(x=>x.table==='v_insights_events'));
    const pub=log.find(x=>x.table==='pills').q;
    assert.equal(pub.get('status'),'eq.published');
    assert.equal(pub.get('is_published'),'eq.true');
    for (mode of ['', 'paged']) {
      const result = await (await run()).json();
      assert.deepEqual(result, {at:result.at,from,uniqueOpens:2,completedReads:null,sent:4,clickers:2});
    }
    const query=log.find(x=>x.table==='v_insights_events').q;
    for(const [key,value] of Object.entries({event_name:'core_action',content_type:'pill',content_id:id,'metadata->>action':'open'}))
      assert.equal(query.get(key),'eq.'+value);
    assert.ok(query.getAll('occurred_at').includes('gte.'+from));
    assert.equal(log.find(x=>x.table==='notification_deliveries').q.get('episode_id'),'eq.'+id);
    for (mode of ['truncated','v_insights_events','user_profiles']) {
      const partial=await (await run()).json();
      assert.equal(partial.uniqueOpens,null);
      assert.equal(partial.sent,4);
    }
    mode='notification_deliveries';
    const partial=await (await run()).json();
    assert.equal(partial.uniqueOpens,2); assert.equal(partial.sent,null);
    mode='empty';const empty=await (await run()).json();
    assert.equal(empty.uniqueOpens,0); assert.equal(empty.clickers,null); assert.equal(empty.completedReads,null);
    mode='error'; assert.equal((await run()).status,503);
    assert.ok(log.every(x=>x.host==='fixture.invalid' && x.method==='GET'));
  } finally { globalThis.fetch=orig; }
});
