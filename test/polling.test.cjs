const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source=fs.readFileSync(require.resolve('../public/app.js'),'utf8');

test('show saved rows before the live reply, pause hidden tabs and distinguish manual refresh',async()=>{
  const events={}, nodes={updated:{},status:{}}, shown=[], requests=[];
  const listen=(name,fn)=>{events[name]=fn;};
  const document={hidden:false,addEventListener:listen};
  const tracker={observe:()=>false};
  let scheduled, finish, delay, now=130000;
  const context={
    document,window:{addEventListener:listen},URLSearchParams,
    Date:{now:()=>now},setTimeout:(fn,ms)=>{scheduled=fn;delay=ms;},clearTimeout:()=>{scheduled=null;},
    $:id=>nodes[id],config:{refreshSeconds:30,teams:'a',columns:[],showImageScores:true},
    lastFetch:0,selected:null,imageScores:new Map(),vulnTotals:{},data:[],
    scoreHighlights:tracker,totalScoreHighlights:tracker,scoreGains:tracker,
    observations:{record(){}},render:()=>shown.push(context.data[0].ccs_score),
    fetch:async url=>{
      requests.push(url);
      const reply=score=>({ok:true,json:async()=>({data:[{team_number:'a',ccs_score:score}],fetchedAt:123})});
      if(url.includes('cached=1'))return reply(10);
      if(url.includes('fresh=1'))return reply(30);
      return new Promise(resolve=>{finish=()=>resolve(reply(20));});
    }
  };
  const load=vm.runInNewContext(source.slice(source.indexOf('let refreshTimer'),source.indexOf('let activeTeams'))+
    source.slice(source.indexOf('async function load('),source.indexOf('const graphTooltip'))+';load',context);
  const initial=load();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(shown,[10]);
  assert.doesNotMatch(requests[1],/fresh=1/);
  now+=12000;finish();await initial;
  assert.equal(delay,30000);
  assert.deepEqual(shown,[10,20]);
  assert.equal(scheduled,load);
  document.hidden=true;events.visibilitychange();
  assert.equal(scheduled,null);
  await load();assert.equal(requests.length,2);
  document.hidden=false;events.visibilitychange();
  assert.equal(scheduled,load);
  await nodes.updated.onclick();
  assert.match(requests[2],/fresh=1/);
  assert.deepEqual(shown,[10,20,30]);
  context.config.refreshSeconds=60;
  context.fetch=async()=>({ok:true,json:async()=>({pending:true,data:null})});
  await scheduled();
  assert.equal(delay,60000);
  context.selected='a';
  context.rows=()=>[{TeamID:'a'}];
  context.fetch=async()=>({ok:true,json:async()=>({data:[{team_number:'a',ccs_score:31}],fetchedAt:124})});
  context.details=()=>new Promise(resolve=>{finish=resolve});
  const refreshing=scheduled();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(scheduled,null);
  now+=10000;
  finish();
  await refreshing;
  assert.equal(delay,60000);
});
