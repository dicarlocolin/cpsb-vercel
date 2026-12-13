const {test} = require('node:test');
const assert = require('node:assert/strict');
const {inflateSync} = require('node:zlib');
const {exportFile, setupExport} = require('../public/export.mjs');

const table = {title:'A & B', headers:['Team','PPM'], rows:[['<script>','2.50'],['B','—']]};

test('HTML is standalone and escapes aliases and the title', async () => {
  const file = await exportFile(table, 'html');
  assert.equal(file.type, 'text/html');
  const html = await file.text();
  assert.match(html, /A &amp; B/);
  assert.match(html, /<td>&lt;script&gt;<\/td><td>2.50<\/td>/);
  assert.doesNotMatch(html, /<script>/);
});

test('SVG preserves displayed text and PDF repeats headers with correct binary offsets', async t => {
  const context = {
    measureText: s => ({width:s.length*10}), drawImage(){},
    getImageData: () => ({data:Uint8ClampedArray.from([1,2,3,255,4,5,6,255])})
  };
  global.document = {createElement: () => ({
    getContext: () => context,
    toBlob: (callback,type) => callback(new Blob([], {type}))
  })};
  const rendered = [];
  global.Image = class {
    width = 1;
    height = 0.5;
    async decode(){rendered.push(await (await fetch(this.src)).text())}
  };
  t.after(() => {delete global.document; delete global.Image});
  assert.equal((await exportFile(table, 'png')).type, 'image/png');
  assert.match(rendered.pop(), /&lt;script&gt;/);
  const rows = Array.from({length:31}, (_,i) => ['Team '+i,'1.25']);
  const pdf = await exportFile({...table,rows}, 'pdf');
  assert.equal(rendered.length, 2);
  for (const svg of rendered) assert.match(svg, />PPM<\/text>/);
  assert.doesNotMatch(rendered[0], />Team 30</);
  assert.match(rendered[1], />Team 30</);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  const text = bytes.toString('latin1');
  const start = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.slice(start).startsWith('xref\n0 9\n'));
  const offsets = text.slice(start).split('\n').slice(3,11);
  offsets.forEach((line,i) => assert.ok(text.slice(Number(line.slice(0,10))).startsWith((i+1)+' 0 obj')));
  const stream = text.indexOf('stream\n', text.indexOf('/FlateDecode'))+7;
  assert.deepEqual([...inflateSync(bytes.subarray(stream))], [1,2,3,4,5,6]);
});

test('dialog freezes image scores and exports only checked teams and fields', async t => {
  const elements = {};
  const element = () => ({
    children:[], append(...items){this.children.push(...items)}, replaceChildren(){this.children=[]},
    showModal(){}, close(){}, querySelectorAll(){return []},
    click(){this.downloaded = fetch(this.href).then(r => r.text())}
  });
  const $ = id => elements[id] ??= element();
  let anchor;
  global.document = {getElementById:$, createElement: tag => tag === 'a' ? anchor = element() : element()};
  t.after(() => {delete global.document});
  t.mock.timers.enable({apis:['setTimeout']});
  const cells = values => values.map(textContent => ({textContent}));
  $('title').textContent = table.title;
  $('head').rows = [{cells:cells(['Team','Windows 11','PPM'])}];
  $('rows').rows = table.rows.map((row,i) => ({cells:cells([row[0],String(95-i),row[1]]),dataset:{teamId:String(i)},querySelector(){}}));
  $('exportFormat').value = 'html';
  setupExport(()=>{});
  $('export').onclick();
  $('rows').rows[1].cells[1].textContent = 'new score';
  $('rows').rows.reverse();
  $('allColumns').checked = false;
  $('allColumns').onchange();
  assert.equal($('download').disabled,true);
  $('exportColumns').children[1].children[0].checked = true;
  $('exportColumns').onchange();
  $('exportTeams').children[0].children[0].checked = false;
  $('exportTeams').onchange();
  assert.equal($('download').disabled,false);
  await $('exportForm').onsubmit({preventDefault(){}});
  const html = await anchor.downloaded;
  assert.match(html, /<th>Windows 11<\/th>/);
  assert.match(html, /<tbody><tr><td>94<\/td><\/tr><\/tbody>/);
  assert.doesNotMatch(html, /Team|new score|2\.50|<h1>/);
  t.mock.timers.tick(60000);
});
