const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createScoreboard} = require('../lib/scoreboard.cjs');

function fixture(fetchJSON, now) {
  const handler = createScoreboard({fetchJSON, now});
  return async (url, {method = 'GET'} = {}) => {
    let response;
    const headers = new Headers();
    await handler({url, method}, {
      setHeader(name, value) {headers.set(name, value);},
      end(body) {response = new Response(body, {status: this.statusCode, headers});}
    });
    return response;
  };
}

test('API returns scores, caches ordinary reads, and fresh requests bypass cache', async () => {
  let calls = 0;
  const request = fixture(async () => {calls++; return {data: [{team_number: '19-a', ccs_score: 20}]};});
  let response = await request('/api/scores');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  assert.deepEqual(data.activeTeams, ['19-a']);
  assert.equal(data.data[0].ccs_score, 20);
  await request('/api/scores'); assert.equal(calls, 2);
  await request('/api/scores?fresh=1'); assert.equal(calls, 4);
});

test('cold function instances serve details without a local history file', async () => {
  const calls = [];
  const request = fixture(async address => {
    calls.push(address);
    return address.includes('chart.php') ? {cols: [], rows: []} : {data: [{image: 'Windows', ccs_score: 50}]};
  });
  const response = await request('/api/team?team=19-a&fresh=1');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.chart, {cols: [], rows: []});
  assert.equal(body.images.data[0].ccs_score, 50);
  assert.equal(calls.length, 2);
  assert.equal((await request('/api/team')).status, 400);
  assert.equal((await request('/api/team?team=' + 'a'.repeat(41))).status, 400);
});

test('activity and optional image failures degrade gracefully; score failures return 502', async () => {
  let broken = false;
  const request = fixture(async address => {
    if (broken || address.includes('recent=5') || address.includes('/image/')) throw Error('offline');
    return {data: [{team_number: '19-a', ccs_score: 20}]};
  });
  let response = await request('/api/scores?vulns=1&images=1&team=19-a&fresh=1');
  const body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.activeTeams, null);
  assert.deepEqual(body.vulnTotals['19-a'], {found: null, remaining: null});
  assert.equal(body.imageScores['19-a'], null);
  broken = true;
  response = await request('/api/scores?fresh=1');
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /Scoreboard unavailable/);
});

test('optional image requests cover only requested teams and preserve unknown totals', async () => {
  const ids = [];
  const request = fixture(async address => {
    const url = new URL(address);
    if (url.pathname.includes('/image/')) {
      ids.push(url.searchParams.get('team'));
      return {data: [
        {image: 'Windows', ccs_score: 0, found: '3', remaining: 0, play_time: '00:10:00'},
        {image: 'Ubuntu', ccs_score: 45, found: 2, remaining: null}
      ]};
    }
    return {data: [{team_number: '19-a'}, {team_number: '19-b'}]};
  });
  await request('/api/scores'); assert.deepEqual(ids, []);
  const body = await (await request('/api/scores?vulns=1&images=1&team=19-a&team=missing')).json();
  assert.deepEqual(ids, ['19-a']);
  assert.deepEqual(body.vulnTotals, {'19-a': {found: 5, remaining: null}});
  assert.deepEqual(Object.keys(body.imageScores), ['19-a']);
  assert.deepEqual(body.imageScores['19-a'].map(image => [image.image, image.ccs_score]), [['Windows', 0], ['Ubuntu', 45]]);
});

test('API rejects writes, oversized batches, unknown routes and malformed upstream JSON', async () => {
  const request = fixture(async () => ({}));
  const response = await request('/api/scores', {method: 'POST'});
  assert.equal(response.status, 405); assert.equal(response.headers.get('allow'), 'GET');
  assert.equal((await request('/api/unknown')).status, 404);
  assert.equal((await request('/api/scores?' + Array.from({length: 51}, (_, i) => 'team=' + i).join('&'))).status, 400);
  assert.equal((await request('/api/scores')).status, 502);
});
test('team details preserve image stats when the history feed fails', async () => {
  const request = fixture(async address => {
    if (address.includes('chart.php')) throw Error('unavailable');
    return {data: [{image: 'Windows', ccs_score: 0, play_time: '00:10:00'}]};
  });
  const response = await request('/api/team?team=19-a');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    chart: null, images: {data: [{image: 'Windows', ccs_score: 0, play_time: '00:10:00'}]}
  });
});
