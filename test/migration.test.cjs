const {test} = require('node:test');
const assert = require('node:assert/strict');
const {snapshot,restore,fragment,migrate,OLD,NEW} = require('../public/migration.mjs');

function storage(initial={}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem:key=>data.get(key) ?? null,
    setItem:(key,value)=>data.set(key,value),
    removeItem:key=>data.delete(key)
  };
}
const key = 'cypat-config';
const config = {name:'Björk ⚡',teams:'19-0512, Alpha #1 & B',columns:['Score'],formulas:''};
const saved = {
  [key]:JSON.stringify(config),
  'cypat-observations-v1':'{"19-0512":[[123,99]]}',
  'cypat-details-height':'0.65'
};

test('copy only scoreboard keys and never replay over later changes',async()=>{
  const old = storage({...saved,unrelated:'secret'});
  const packet = await snapshot(old);
  assert.deepEqual(packet.values,saved);
  const dest = storage();
  assert.equal(await restore(dest,null,packet),'copied');
  assert.deepEqual((await snapshot(dest)).values,saved);
  dest.setItem(key,'newer');
  assert.equal(await restore(dest,null,packet),'seen');
  assert.equal(dest.getItem(key),'newer');
  assert.equal(old.getItem(key),saved[key]);
});

test('keep a conflicting destination unless replacement is chosen',async()=>{
  const packet = await snapshot(storage(saved));
  const dest = storage({[key]:'current'});
  assert.equal(await restore(dest,null,packet,()=>false),'kept');
  assert.equal(dest.getItem(key),'current');
  assert.equal(await restore(dest,null,packet,()=>true),'seen');
  const other = storage({[key]:'current'});
  assert.equal(await restore(other,null,packet,()=>true),'copied');
  assert.equal(other.getItem(key),saved[key]);
});

test('recordings use a tab and get a new ID, with rollback on quota failure',async()=>{
  const old = storage({ ...saved,[key]:JSON.stringify({...config,soundAlert:{soundId:'old'}}) });
  const sound = {name:'test.wav',bytes:new ArrayBuffer(16)};
  const packet = await snapshot(old,{get:async id=>id==='old'?sound:null});
  assert.equal(fragment(packet),null);
  let removed;
  const sounds = {save:async data=>{assert.equal(data,sound);return 'new'},remove:async id=>{removed=id}};
  const dest = storage();
  await restore(dest,sounds,packet);
  assert.equal(JSON.parse(dest.getItem(key)).soundAlert.soundId,'new');
  const full = storage({[key]:'existing'});
  const write = full.setItem;
  full.setItem=(k,v)=>{if(k==='cypat-observations-v1')throw Error('quota');write(k,v)};
  await assert.rejects(restore(full,sounds,packet,()=>true),/quota/);
  assert.equal(full.getItem(key),'existing');
  assert.equal(full.getItem('cypat-details-height'),null);
  assert.equal(full.getItem('cypat-moved-v1'),null);
  assert.equal(removed,'new');
  await assert.rejects(snapshot(old,{get:async()=>null}),/Missing/);
});

test('large histories and legacy inline sounds stay out of the URL',()=>{
  assert.equal(fragment({values:{'cypat-observations-v1':'x'.repeat(70000)}}),null);
  assert.equal(fragment({values:{[key]:JSON.stringify({...config,soundAlert:{dataUrl:'data:audio/wav;base64,AAAA'}})}}),null);
});

test('old origin waits for readiness, redirects, and only confirmed imports get success copy',async t=>{
  const nodes = {move:{showModal(){this.open=true}},moveAction:{},moveOther:{},moveMessage:{}};
  let target;
  global.window=global;
  global.top=global;
  global.location={origin:OLD,search:'?preset=lasa',replace:url=>{target=url}};
  global.localStorage=storage(saved);
  global.document={referrer:OLD+'/',getElementById:id=>nodes[id]};
  global.history={replaceState:(_,__,url)=>{global.location=new URL(url,NEW)}};
  t.after(()=>{for(const k of ['window','top','location','localStorage','document','history'])delete global[k]});
  const fetch=t.mock.method(global,'fetch',async()=>({ok:false}));
  assert.equal(await migrate(),true);
  assert.equal(target,undefined);
  fetch.mock.mockImplementation(async()=>({ok:true,text:async()=>'cpsb-migration-v1'}));
  assert.equal(await migrate(),false);
  assert.equal(new URL(target).origin,NEW);
  assert.equal(new URL(target).search,'?preset=lasa');
  global.location=new URL(target);
  global.localStorage=storage();
  assert.equal(await migrate(),true);
  assert.equal(location.href,NEW+'/?preset=lasa');
  assert.equal(localStorage.getItem(key),saved[key]);
  assert.equal(nodes.moveMessage.textContent,'You can now access it from dicar.lol on any device. Your data has been migrated automatically.');
  global.location=new URL(target);
  global.localStorage=storage();
  document.referrer='https://example.org/';
  await migrate();
  assert.equal(localStorage.getItem(key),null);
  assert.match(nodes.moveMessage.textContent,/couldn’t copy/);
});
