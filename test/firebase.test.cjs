const {test} = require('node:test');
const assert = require('node:assert/strict');
const {generateKeyPairSync} = require('node:crypto');
const {firebaseStore} = require('../lib/store.cjs');
const {snapshots} = require('../lib/snapshot.cjs');

test('Firebase REST uses authenticated, conditional writes across workers and preserves nulls', async () => {
  const {privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
  const env = {FIREBASE_DATABASE_URL:'https://test.firebaseio.com',
    FIREBASE_SERVICE_ACCOUNT_JSON:JSON.stringify({client_email:'test@example.org',
      private_key:privateKey.export({format:'pem',type:'pkcs8'})})};
  let version=0, content=null, reads=0, writes=0, conflicts=0;
  async function request(url, options) {
    if(url==='https://oauth2.googleapis.com/token'){
      assert.equal(options.body.get('assertion').split('.').length,3);
      return Response.json({access_token:'test',expires_in:3600});
    }
    assert.equal(options.headers.Authorization,'Bearer test');
    assert.equal(url,'https://test.firebaseio.com/cpsb/v1/board.json');
    if(options.method==='PUT'){
      if(options.headers['if-match']!==String(version)){
        conflicts++;
        return Response.json(content,{status:412});
      }
      writes++; version++; content=JSON.parse(options.body);
    } else {
      reads++; assert.equal(options.headers['X-Firebase-ETag'],'true');
    }
    return Response.json(content,{headers:{etag:String(version)}});
  }
  const options={signal:AbortSignal.timeout(5000)};
  const worker=()=>snapshots(firebaseStore(env,request),Date.now);
  let upstream=0;
  const data={rows:[{v:null}],empty:[]};
  async function refresh(){upstream++;return data;}
  await Promise.all([worker()('board',options,refresh),worker()('board',options,refresh)]);
  assert.equal(upstream,1);assert.equal(writes,2);assert.equal(conflicts,1);
  assert.deepEqual((await worker()('board',{...options,cached:true},refresh)).data,data);
  assert.equal(reads,4);
});
