const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = name => fs.readFileSync(require.resolve('../public/'+name),'utf8');

test('search discovery points to the production scoreboard without requiring scripts', () => {
  const page = read('index.html');
  const root = 'https://dicar.lol/';
  assert.ok(page.includes('<link rel="canonical" href="'+root+'">'));
  assert.match(page, /<title>CyberPatriot Leaderboard/i);
  assert.match(page, /<meta name="description" content="[^"]*CyberPatriot/i);
  assert.match(page, /<summary>[^<]*CyberPatriot leaderboard/i);
  assert.doesNotMatch(page, /noindex/i);
  assert.ok(read('robots.txt').includes('Sitemap: '+root+'sitemap.xml'));
  assert.ok(read('sitemap.xml').includes('<loc>'+root+'</loc>'));
});
