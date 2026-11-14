const {test} = require('node:test');
const assert = require('node:assert/strict');
const images = import('../public/images.mjs');

test('image play time uses the image duration and keeps zero and unavailable durations distinct', async () => {
  const {imagePlaySeconds} = await images;
  assert.equal(imagePlaySeconds({play_time: '1:24:30'}), 5070);
  assert.equal(imagePlaySeconds({image_time: 75}), 75);
  assert.equal(imagePlaySeconds({play_time: '00:00:00'}), 0);
  for (const play_time of [undefined, null, '', 'null', '1:60:00', -1, false]) {
    assert.ok(Number.isNaN(imagePlaySeconds({play_time, score_time: '03:00:00'})));
  }
});

test('reporting spans use only each image’s own valid reports, including zero scores', async () => {
  const {imageReportSpans} = await images;
  const chart = {
    cols: ['Time', 'Ubuntu', 'Windows', 'Debian'].map(label => ({label})),
    rows: [
      ['01/01 00:15', 40, 'null', null],
      ['12/31 23:50', 0, null, null],
      ['01/01 00:00', 'null', 0, 90],
      ['01/01 00:10', null, 10, ''],
      ['invalid', 99, 99, 99]
    ].map(row => ({c: row.map(v => ({v}))}))
  };
  const spans = imageReportSpans(chart, Date.UTC(2026, 0, 1));
  assert.equal(spans.get('Ubuntu'), 25 * 60);
  assert.equal(spans.get('Windows'), 10 * 60);
  assert.equal(spans.has('Debian'), false);
  assert.equal(imageReportSpans(null, Date.UTC(2026, 0, 1)).size, 0);
});
