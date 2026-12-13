const {sign} = require('node:crypto');

// Each store exposes a versioned read and a conditional replacement.
function memoryStore() {
  const entries = new Map();
  return {
    local:true,
    async read(key) { return entries.get(key) || {version: 0}; },
    async replace(key, version, value) {
      if ((entries.get(key)?.version || 0) !== version) return false;
      entries.set(key, {version: version + 1, value});
      return true;
    }
  };
}

function firebaseStore(env = process.env, request = fetch) {
  const address = env.FIREBASE_DATABASE_URL;
  const credentials = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!address && !credentials) return memoryStore();
  if (!address || !credentials) throw Error('Set both Firebase environment variables.');
  const url = new URL(address);
  if (url.protocol !== 'https:' || !/\.(firebaseio\.com|firebasedatabase\.app)$/.test(url.hostname)) {
    throw Error('Expected a Firebase Realtime Database URL.');
  }
  const account = JSON.parse(credentials);
  const audience = 'https://oauth2.googleapis.com/token';
  let token, expires = 0, pending;
  async function authorize() {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const iat = Math.floor(Date.now()/1000);
    const claims = {iss: account.client_email, aud: audience, iat, exp: iat + 3600,
      scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email'};
    const payload = encode({alg:'RS256',typ:'JWT'}) + '.' + encode(claims);
    const signature = sign('RSA-SHA256', Buffer.from(payload), account.private_key).toString('base64url');
    const result = await request(audience, {method:'POST', signal:AbortSignal.timeout(5000),
      body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion:payload+'.'+signature})});
    if (!result.ok) throw Error('Firebase authorization failed');
    const auth = await result.json();
    token = auth.access_token;
    expires = Date.now() + (auth.expires_in - 60)*1000;
  }
  async function send(key, signal, version, value) {
    if (Date.now() >= expires) await (pending ??= authorize().finally(() => { pending = null; }));
    const headers = {Authorization:'Bearer '+token};
    const options = {headers, signal:AbortSignal.any([signal, AbortSignal.timeout(6000)])};
    if (version === undefined) headers['X-Firebase-ETag'] = 'true';
    else {
      if (!version) throw Error('Missing Firebase version');
      headers['if-match'] = version;
      headers['Content-Type'] = 'application/json';
      options.method = 'PUT';
      options.body = JSON.stringify(value);
    }
    const response = await request(url.origin+'/cpsb/v1/'+key+'.json', options);
    if (!response.ok && response.status !== 412) throw Error('Firebase request failed');
    return response;
  }
  return {
    async read(key, signal) {
      const response = await send(key, signal);
      return {version:response.headers.get('etag'), value:await response.json()};
    },
    async replace(key, version, value, signal) {
      const response = await send(key, signal, version, value);
      await response.body?.cancel();
      return response.ok;
    }
  };
}
module.exports = {firebaseStore, memoryStore};
