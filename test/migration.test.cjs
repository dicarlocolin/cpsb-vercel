const {test} = require('node:test');
const assert = require('node:assert/strict');
const {migrate, OLD, NEW} = require('../public/migration.mjs');

const key = 'cypat-config';
const config = {name:'Björk ⚡', teams:'19-0512, Alpha #1 & B\n19-1111, 100%', columns:['Score'],
  formulas:'PPM = Score / TimeMinutes', format:'HH:MM', refreshSeconds:90,
  localTimes:true, showImageScores:false, scoreVersion:1};

function fixture(t, source, existing) {
  const nodes = {move:{showModal(){this.open=true}},moveAction:{},moveOther:{},moveMessage:{}};
  const data = new Map([[key,JSON.stringify(source) ?? null],['cypat-observations-v1','x'.repeat(90000)]]);
  global.window = global;
  global.top = global;
  global.document = {referrer:OLD+'/',getElementById:id=>nodes[id]};
  global.location = {href:OLD+'/?other=1',replace:href=>{global.location=new URL(href)}};
  global.localStorage = {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  global.history = {replaceState:(_,__,href)=>{global.location=new URL(href)}};
  t.after(()=>{for(const k of ['window','top','location','localStorage','document','history'])delete global[k]});
  return {nodes,data,async send(){
    await continueFromOldSite(nodes);
    assert.equal(location.origin,NEW);
    assert.equal(location.searchParams.get('preset'),'move');
    assert.ok(location.href.length<2000);
    assert.equal(data.get(key),JSON.stringify(source)??null);
    data.clear();
    if(existing)data.set(key,existing);
    return location.href;
  }};
}

for (const alert of [undefined,{soundId:'private-id',teamId:''},{dataUrl:'data:audio/wav;base64,private'}]) {
  test('same-tab preset excludes history and warns only for saved audio '+(alert?.soundId||alert?.dataUrl||'none'),async t=>{
    const {nodes,data,send}=fixture(t,{...config,soundAlert:alert});
    const href=await send();
    assert.doesNotMatch(decodeURIComponent(href),/private|soundAlert|observations/);
    assert.equal(await migrate(),true);
    assert.equal(location.href,NEW+'/?other=1');
    assert.deepEqual(JSON.parse(data.get(key)),config);
    assert.equal(/audio.*WAV/.test(nodes.moveMessage.textContent),!!alert);
    data.set(key,'newer');
    global.location=new URL(href);
    await migrate();
    assert.equal(data.get(key),'newer');
  });
}

test('existing settings stay intact when the user declines',async t=>{
  const {nodes,data,send}=fixture(t,{...config,soundAlert:{soundId:'wav'}},'current');
  await send();
  const pending=migrate();
  assert.match(nodes.moveMessage.textContent,/audio/);
  nodes.move.returnValue='no';
  nodes.move.onclose();
  await pending;
  assert.equal(data.get(key),'current');
});

test('missing referrer uses an in-page confirmation',async t=>{
  const {nodes,data,send}=fixture(t,config);
  await send();
  document.referrer='';
  const pending=migrate();
  assert.equal(data.has(key),false);
  nodes.move.returnValue='yes';
  nodes.move.onclose();
  await pending;
  assert.deepEqual(JSON.parse(data.get(key)),config);
});

test('malformed preset never replaces a saved board',async t=>{
  const {data,send}=fixture(t,config,'current');
  await send();
  location.hash='%bad';
  await migrate();
  assert.equal(data.get(key),'current');
  assert.equal(location.hash,'');
});

test('explicit LASA shortcut stays a named preset',async t=>{
  const {nodes}=fixture(t,config);
  location.href=OLD+'/?preset=lasa';
  await continueFromOldSite(nodes);
  assert.equal(location.href,NEW+'/?preset=lasa');
});

async function continueFromOldSite(nodes) {
  const pending = migrate();
  assert.equal(new URL(location.href).origin, OLD);
  assert.equal(nodes.move.open, true);
  assert.equal(nodes.moveAction.textContent, 'Continue to dicar.lol');
  nodes.move.open = false;
  nodes.move.returnValue = 'yes';
  nodes.move.onclose();
  assert.equal(await pending, false);
}

test('every old-domain visit shows the reminder, even after migration', async t=>{
  const {nodes,data}=fixture(t,config);
  for (const status of ['copied','kept']) {
    data.set('cypat-moved-v1',status);
    global.location={href:OLD+'/',replace:href=>{global.location=new URL(href)}};
    await continueFromOldSite(nodes);
    assert.equal(location.href,NEW+'/');
    assert.equal(await migrate(),true);
    assert.equal(nodes.move.open,false);
  }
});

test('successful and empty transfers do not repeat the reminder on dicar.lol', async t=>{
  for (const source of [config,undefined]) {
    const {nodes,send}=fixture(t,source);
    await send();
    assert.equal(await migrate(),true);
    assert.equal(nodes.move.open,false);
  }
});
