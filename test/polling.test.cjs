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
    document,window:{addEventListener:listen},URLSearchParams,AbortSignal,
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

test('LASA standings and refresh control are usable before slow image requests finish',async()=>{
  const {applyPreset}=await import('../public/presets.mjs');
  const config=applyPreset(new URL('https://example.org/?preset=lasa'),null,{replaceState(){}});
  const nodes={updated:{},status:{}}, requests=[], tracker={observe:()=>false};
  const listener={addEventListener(){}};
  let complete;
  const context={
    document:listener,window:listener,URLSearchParams,AbortSignal,config,
    setTimeout(){},clearTimeout(){},$:id=>nodes[id],
    lastFetch:0,selected:null,imageScores:new Map(),vulnTotals:{},data:[],
    scoreHighlights:tracker,totalScoreHighlights:tracker,scoreGains:tracker,
    observations:{record(){}},render(){},
    fetch:async url=>{
      const params=new URL(url,'https://example.org').searchParams;
      requests.push(params);
      const reply=body=>({ok:true,json:async()=>body});
      if(params.has('cached'))return reply({data:null});
      if(params.has('extras'))return new Promise(resolve=>{complete=()=>resolve(reply({
        imageScores:{'19-3340':[{image:'Windows',ccs_score:75}]},
        vulnTotals:{'19-3340':{found:9}}
      }))});
      return reply({data:[{team_number:'19-3340',ccs_score:75}],fetchedAt:Date.now()/1000});
    }
  };
  const load=vm.runInNewContext(source.slice(source.indexOf('let refreshTimer'),source.indexOf('let activeTeams'))+
    source.slice(source.indexOf('async function load('),source.indexOf('const graphTooltip'))+';load',context);
  await load();
  assert.equal(context.data[0].ccs_score,75);
  assert.equal(nodes.updated.disabled,false);
  assert.equal(requests[0].has('team'),false);
  assert.equal(requests[1].has('team'),false);
  assert.equal(requests[2].getAll('team').length,14);
  assert.equal(requests[2].get('images'),'1');
  assert.equal(requests[2].get('vulns'),'1');
  assert.equal(context.imageScores.size,0);
  complete();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(context.imageScores.get('19-3340')[0].ccs_score,75);
  assert.equal(context.vulnTotals['19-3340'].found,9);
});
