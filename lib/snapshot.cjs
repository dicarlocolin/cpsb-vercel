const {randomUUID} = require('node:crypto');
const {gzipSync, gunzipSync} = require('node:zlib');

// Store opaque compressed JSON so Firebase preserves nulls, arrays and chart keys.
function unpack(entry, flags = {}) {
  const snapshot = entry?.payload && JSON.parse(gunzipSync(Buffer.from(entry.payload, 'base64')));
  return {...snapshot, checked:entry?.checked, stale: Boolean(entry?.failed), ...flags};
}

function snapshots(store, now) {
  return async function get(key, {signal, cached, manual, fillOnly}, refresh) {
    const {version, value:old} = await store.read(key, signal);
    if (cached || !refresh || (fillOnly && old?.payload)) return unpack(old);
    // Back off on missing final results while still allowing a manual retry.
    if (fillOnly && old?.failed && !manual && now() - old.checked < 300000) return unpack(old);
    if (old?.until > now()) return unpack(old, {pending:true});
    if (old && now() - old.checked < (manual ? 5000 : 30000)) return unpack(old);

    // A crashed worker loses its lease. An expired owner can never overwrite a newer result.
    const owner = randomUUID();
    const checked = now();
    const lease = {...old, owner, until:checked+30000};
    if (!await store.replace(key, version, lease, signal)) return unpack(old, {pending:true});
    let next;
    try {
      const data = await refresh(unpack(old).data);
      const payload = gzipSync(JSON.stringify({at:now(), data})).toString('base64');
      next = {payload, checked};
    } catch {
      next = {payload:old?.payload, checked, failed:true};
    }
    const current = await store.read(key, signal);
    if (current.value?.owner !== owner || !await store.replace(key, current.version, next, signal)) {
      return unpack((await store.read(key, signal)).value, {pending:true});
    }
    return unpack(next);
  };
}
module.exports = {snapshots};
