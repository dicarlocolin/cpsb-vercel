const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createScoreboard} = require('../lib/scoreboard.cjs');

const {memoryStore} = require('../lib/store.cjs');
function fixture(fetchJSON, now, store = memoryStore()) {
  const handler = createScoreboard({fetchJSON, now, store});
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
  let calls = 0, time = 100000;
  const request = fixture(async () => {calls++; return {data: [{team_number: '19-a', ccs_score: 20}]};}, () => time);
  let response = await request('/api/scores');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  assert.deepEqual(data.activeTeams, ['19-a']);
  assert.equal(data.data[0].ccs_score, 20);
  await request('/api/scores'); assert.equal(calls, 2);
  await request('/api/scores?fresh=1'); assert.equal(calls, 2);
  time += 5000;
  await request('/api/scores?fresh=1'); assert.equal(calls, 4);
});

test('cold function instances serve details without a local history file', async () => {
  const calls = [], store = memoryStore();
  await fixture(async () => ({data:[{team_number:'19-a'}]}), Date.now, store)('/api/scores');
  const request = fixture(async address => {
    calls.push(address);
    return address.includes('chart.php') ? {cols: [], rows: [{c:[]}]} : {data: [{image: 'Windows', ccs_score: 50}]};
  }, Date.now, store);
  const response = await request('/api/team?team=19-a&fresh=1');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.chart, {cols: [], rows: [{c:[]}]});
  assert.equal(body.images.data[0].ccs_score, 50);
  assert.equal(calls.length, 2);
  assert.equal((await request('/api/team')).status, 400);
  assert.equal((await request('/api/team?team=' + 'a'.repeat(41))).status, 400);
});

test('activity and optional image failures degrade gracefully; score failures preserve the last snapshot', async () => {
  let broken = false, time = 100000;
  const request = fixture(async address => {
    if (broken || address.includes('recent=5') || address.includes('/image/')) throw Error('offline');
    return {data: [{team_number: '19-a', ccs_score: 20}]};
  }, () => time);
  let response = await request('/api/scores?vulns=1&images=1&team=19-a&fresh=1');
  const body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.activeTeams, null);
  assert.deepEqual(body.vulnTotals['19-a'], {found: null, remaining: null});
  assert.equal(body.imageScores['19-a'], null);
  broken = true; time += 30000;
  response = await request('/api/scores?fresh=1');
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.stale,true); assert.equal(saved.fetchedAt,body.fetchedAt);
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
    if (address.includes('/api/team/')) return {data:[{team_number:'19-a'}]};
    if (address.includes('chart.php')) throw Error('unavailable');
    return {data: [{image: 'Windows', ccs_score: 0, play_time: '00:10:00'}]};
  });
  await request('/api/scores');
  const response = await request('/api/team?team=19-a');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    pending:false, chart: null, images: {data: [{image: 'Windows', ccs_score: 0, play_time: '00:10:00'}]}
  });
});

test('viewers share a refresh and cache-only reads never contact the source, even after round end', async () => {
  let time = 100000, calls = 0, ended = false;
  const store = memoryStore();
  const viewer = () => fixture(async address => {
    calls++;
    if (ended) return {data:[]};
    if (address.includes('/image/')) {
      assert.match(address,/team=live/);
      return address.includes('chart') ? {cols:[{}],rows:[{c:[{v:null}]}]} : {data:[{image:'Win',ccs_score:45}]};
    }
    return {data:address.includes('recent') ? [{team_number:'live'}] : [{team_number:'live'},{team_number:'idle'}]};
  }, () => time, store);
  const path='/api/scores?team=live&team=idle&images=1';
  await viewer()(path+'&cached=1');
  assert.equal(calls,0);
  await Promise.all(Array.from({length:20},()=>viewer()(path)));
  assert.equal(calls,3);
  await viewer()('/api/team?team=idle&fresh=1');
  await viewer()('/api/team?team=live');
  assert.equal(calls,4);
  time+=3600000; ended=true;
  const preview=await (await viewer()(path+'&cached=1')).json();
  assert.equal(calls,4);
  assert.equal(preview.imageScores.live[0].ccs_score,45);
  const last=await (await viewer()(path)).json();
  assert.equal(last.stale,true);
  assert.equal(last.activeTeams,null);
  assert.equal(last.fetchedAt,100);
  assert.deepEqual(last.data,preview.data);
  const details=await (await viewer()('/api/team?team=live')).json();
  assert.deepEqual(details.chart.rows,[{c:[{v:null}]}]);
  assert.equal(calls,6);
});

test('inactive, frozen and unknown teams pause optional requests until activity resumes', async () => {
  let time=100000, images=0, listed=true, play_time='00:01:00';
  const request=fixture(async address=>{
    if(address.includes('/image/')){ images++; return {data:[{image:'Win'}]}; }
    if(address.includes('recent') && !listed)throw Error('offline');
    return {data:[{team_number:'a',play_time}]};
  },()=>time);
  async function poll(){
    time+=30000;
    return (await request('/api/scores?team=a&images=1')).json();
  }
  for(let i=0;i<3;i++)await poll();
  assert.deepEqual((await poll()).activeTeams,[]);
  assert.equal(images,3);
  listed=false; await poll();
  assert.equal(images,3);
  listed=true; play_time='00:03:00'; await poll();
  assert.equal(images,4);
});

test('opening an inactive team fills missing history once without starting background polling', async () => {
  let time=100000, calls=0;
  const request=fixture(async address=>{
    if(address.includes('recent'))return {data:[]};
    if(address.includes('/api/team/'))return {data:[{team_number:'idle'}]};
    calls++;
    return address.includes('chart') ? {cols:[{}, {label:'Win'}], rows:[{c:[{v:'12/12 14:00'},{v:88}]}]} : {data:[{image:'Win'}]};
  },()=>time);
  await request('/api/scores');
  const path='/api/team?team=idle';
  assert.equal((await (await request(path)).json()).chart,null);
  assert.equal(calls,0);
  const details=await (await request(path+'&open=1')).json();
  assert.equal(details.chart.rows[0].c[1].v,88);
  assert.equal(calls,2);
  time+=60000;
  await request('/api/scores');
  await request(path);
  await request(path+'&open=1');
  assert.equal(calls,2);
});

test('optional columns reuse standings without returning or refreshing the whole board',async()=>{
  let boardCalls=0;
  const request=fixture(async url=>{
    if(url.includes('/image/'))return {data:[{image:'Windows',found:7,remaining:2}]};
    boardCalls++;
    return {data:[{team_number:'19-3340'}]};
  },Date.now,{...memoryStore(),local:false});
  await request('/api/scores');
  const result=await (await request('/api/scores?extras=1&team=19-3340&images=1&vulns=1')).json();
  assert.equal(boardCalls,2);
  assert.equal(result.data,undefined);
  assert.equal(result.imageScores['19-3340'][0].image,'Windows');
  assert.equal(result.vulnTotals['19-3340'].found,7);
});

test('missing image columns load once for finished teams even when activity is unavailable', async()=>{
  for(const recent of [[],null]){
    let time=100000, calls=0;
    const store={...memoryStore(),local:false};
    const images=[{image:'Windows',ccs_score:0,found:2,remaining:1},{image:'Ubuntu',ccs_score:45,found:3,remaining:0}];
    const viewer=()=>fixture(async url=>{
      if(url.includes('recent'))return {data:recent};
      if(url.includes('/image/')){calls++;return {data:images};}
      return {data:[{team_number:'done',images:2,ccs_score:45}]};
    },()=>time,store);
    const path='/api/scores?team=done&images=1&vulns=1';
    await viewer()('/api/scores');
    await viewer()(path+'&cached=1');
    assert.equal(calls,0);
    const first=await (await viewer()(path+(recent?'&extras=1':''))).json();
    assert.deepEqual(first.imageScores.done,images);
    assert.deepEqual(first.vulnTotals.done,{found:5,remaining:1});
    time+=60000;
    assert.deepEqual((await (await viewer()(path)).json()).imageScores.done,images);
    assert.equal(calls,1);
  }
});

test('failed image fills back off for idle teams and allow manual retry', async()=>{
  let time=100000, calls=0;
  const request=fixture(async url=>{
    if(url.includes('recent'))return {data:[]};
    if(url.includes('/image/'))return {data:++calls===1?[]:[{image:'Win',ccs_score:0}]};
    return {data:[{team_number:'done',ccs_score:0}]};
  },()=>time);
  const path='/api/scores?images=1&team=done';
  await request(path);
  time+=30000;
  await request(path);
  assert.equal(calls,1);
  const result=await (await request(path+'&fresh=1')).json();
  assert.equal(result.imageScores.done[0].ccs_score,0);
  assert.equal(calls,2);
});
