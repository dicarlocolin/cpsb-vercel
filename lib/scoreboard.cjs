const {totalVulns} = require('./vulns.cjs');
const {firebaseStore} = require('./store.cjs');
const {snapshots} = require('./snapshot.cjs');

const upstream = 'https://scoreboard.uscyberpatriot.org';
async function fetchRemote(url, signal) {
  const response = await fetch(url, {headers:{'Cache-Control':'no-cache'}, signal});
  if (!response.ok) throw Error('Upstream request failed');
  return response.json();
}

function createScoreboard({fetchJSON = fetchRemote, now = Date.now, store = firebaseStore()} = {}) {
  const get = snapshots(store, now);
  return async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const send = (status, body) => {res.statusCode = status; res.end(JSON.stringify(body));};
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET'); return send(405, {error:'Method not allowed.'});
    }
    const {pathname, searchParams:params} = new URL(req.url, 'http://localhost');
    const detail = pathname === '/api/team';
    if (!detail && pathname !== '/api/scores') return send(404, {error:'Not found.'});
    const teams = [...new Set(params.getAll('team'))];
    if ((detail && teams.length !== 1) || teams.length > 50 || teams.some(id => !id || id.length > 40)) {
      return send(400, {error:'Request at most 50 valid team IDs.'});
    }
    const extras = !detail && params.get('extras') === '1';
    const signal = AbortSignal.timeout(extras ? 25000 : 45000);
    const options = {signal, cached:params.get('cached') === '1', manual:params.get('fresh') === '1'};
    const remote = path => fetchJSON(upstream + path, AbortSignal.any([signal, AbortSignal.timeout(20000)]));
    const unavailable = () => send(502, {error:'Scoreboard unavailable. Please try again shortly.'});
    try {
      // Local Vercel functions may not share process memory. Bootstrap activity there if needed.
      const reuseBoard = detail || extras;
      const board = await get('board', reuseBoard ? {...options, manual:false} : options, reuseBoard && !store.local ? null : async previous => {
        const [scores, recent] = await Promise.all([
          remote('/api/team/scores.php'), remote('/api/team/scores.php?recent=5').catch(() => null)
        ]);
        if (!Array.isArray(scores?.data) || !scores.data.length || scores.data.some(row => !row?.team_number)) {
          throw Error('Empty or invalid scoreboard');
        }
        const listed = Array.isArray(recent?.data) ? new Set(recent.data.map(row => String(row.team_number))) : null;
        const clocks = Object.create(null);
        const activeTeams = listed ? [] : null;
        for (const row of scores.data) {
          const id = String(row.team_number);
          if (!listed?.has(id)) continue;
          const last = previous?.clocks?.[id];
          const unchanged = /^\d+:\d{2}:\d{2}$/.test(row.play_time) && last?.time === row.play_time
            ? last.unchanged + 1 : 0;
          clocks[id] = {time:row.play_time, unchanged};
          if (unchanged < 3) activeTeams.push(id);
        }
        return {rows:scores.data, activeTeams, clocks};
      });
      if (!board.data) {
        if (options.cached || board.pending) return send(200, {data:null, pending:!!board.pending});
        return unavailable();
      }
      const {rows, activeTeams} = board.data;
      const live = !board.stale && !board.pending && now()-board.at < 300000;
      const active = new Set(live ? activeTeams : []);
      let pending = !!board.pending;
      async function teamData(id, kind, reported = false) {
        const key = kind+'/'+Buffer.from(id).toString('base64url');
        // Finished teams may have scored before anyone followed them.
        const opening = detail && params.get('open') === '1';
        const fillOnly = !active.has(id) && !(opening && options.manual);
        const canFetch = active.has(id) || opening || (live && reported);
        const result = await get(key, {...options, fillOnly}, !canFetch ? null : async () => {
          const response = await remote('/api/image/'+kind+'.php?'+new URLSearchParams({team:id}));
          const values = kind === 'chart' ? response?.rows : response?.data;
          if (!Array.isArray(values) || !values.length || (kind === 'chart' && !Array.isArray(response.cols))) {
            throw Error('Empty or invalid team data');
          }
          return response;
        });
        if (result.pending) pending = true;
        return result.data;
      }
      const requested = new Set(teams);
      const queue = rows.filter(row => requested.has(String(row.team_number)));
      if (detail) {
        if (!queue.length) return send(404, {error:'Team unavailable.'});
        const [chart, images] = await Promise.all(['chart','scores'].map(kind => teamData(teams[0], kind)));
        return send(200, {chart:chart ?? null, images:images ?? {data:[]}, pending});
      }
      const vulnTotals = Object.create(null), imageScores = Object.create(null);
      const includeVulns = params.get('vulns') === '1', includeImages = params.get('images') === '1';
      async function collect() {
        while (queue.length && !signal.aborted) {
          const row = queue.shift();
          const id = String(row.team_number);
          const reported = Number(row.images) > 0 || row.ccs_score != null;
          const images = await teamData(id, 'scores', reported).catch(() => null);
          if (includeImages) imageScores[id] = images?.data ?? null;
          if (includeVulns) vulnTotals[id] = images ? totalVulns(images.data) : {found:null, remaining:null};
        }
      }
      if (includeImages || includeVulns) await Promise.all(Array.from({length:Math.min(4,queue.length)}, collect));
      if (extras) return send(200, {vulnTotals, imageScores});
      return send(200, {data:rows, fetchedAt:board.at/1000, stale:board.stale, pending,
        nextCheckMs:Math.max(0,board.checked+30000-now()),
        activeTeams:live ? activeTeams : null, activeFetchedAt:live && activeTeams ? board.at/1000 : null,
        vulnTotals, imageScores});
    } catch { return unavailable(); }
  };
}
module.exports = {createScoreboard};
