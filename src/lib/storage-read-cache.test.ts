import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { storageClient, resetStorageReadCache, READ_TTL_MS } from './storage-client';

function configure(t:import('node:test').TestContext) {
  for(const [key,value] of Object.entries({AINSPACE_STORAGE_URL:'https://storage.example/api/storage',AINSPACE_STORAGE_TOKEN:'fixture-token'})) {
    const old=process.env[key];process.env[key]=value;
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
  }
}
type Cmd={operation:string;key?:string;keys?:string[]};
function gateway(t:import('node:test').TestContext, answer:(c:Cmd)=>Response|Promise<Response>) {
  const calls:Cmd[]=[];
  t.mock.method(globalThis,'fetch',async(_url:unknown,options:RequestInit)=>{ const c=JSON.parse(options.body as string) as Cmd; calls.push(c); return answer(c); });
  return calls;
}
beforeEach(()=>resetStorageReadCache());

test('concurrent polls of the same world data share one gateway read',async t=>{
  configure(t);
  let release!:()=>void; const gate=new Promise<void>(r=>{release=r;});
  const calls=gateway(t,async()=>{ await gate; return Response.json({result:['a','b']}); });
  const reads=Array.from({length:20},()=>storageClient.mGet(['agents:1','agents:2']));
  release();
  for(const r of await Promise.all(reads)) assert.deepEqual(r,['a','b']);
  assert.equal(calls.length,1);
});

test('within the TTL a repeat read is served from memory; callers cannot corrupt the cached value',async t=>{
  configure(t);
  const calls=gateway(t,()=>Response.json({result:{slug:'x',name:'X'}}));
  const first=await storageClient.hGetAll('village:x');
  first.name='mutated';
  assert.deepEqual(await storageClient.hGetAll('village:x'),{slug:'x',name:'X'});
  assert.equal(calls.length,1);
});

test('when the gateway fails (429/504) the last good answer is served instead of an error',async t=>{
  configure(t);
  let fail=false;
  t.mock.timers.enable({apis:['Date'],now:1_000_000});
  const calls=gateway(t,()=>fail?new Response('busy',{status:429}):Response.json({result:['villa']}));
  assert.deepEqual(await storageClient.sMembers('villages:all'),['villa']);
  fail=true;
  t.mock.timers.tick(READ_TTL_MS+1);
  assert.deepEqual(await storageClient.sMembers('villages:all'),['villa']);
  assert.equal(calls.length,2,'it did try the gateway again');
});

test('with nothing good to fall back on, the failure is still an error',async t=>{
  configure(t);
  gateway(t,()=>new Response('timeout',{status:504}));
  await assert.rejects(storageClient.hGetAll('village:none'),/\(504\)/);
});

test('a write drops cached reads of the keys it touched, and scans of their prefix',async t=>{
  configure(t);
  let n=0;
  const calls=gateway(t,(c)=>Response.json({result:c.operation==='scan'?[`agents:${++n}`]:c.operation==='hSet'?1:{v:String(++n)}}));
  await storageClient.hGetAll('village:x'); await storageClient.keys('agents:*');
  await storageClient.hSet('village:x','name','Y');
  await storageClient.set('agents:new','{}');
  await storageClient.hGetAll('village:x'); await storageClient.keys('agents:*');
  assert.deepEqual(calls.map(c=>c.operation),['hGetAll','scan','hSet','set','hGetAll','scan']);
});

test('auth and session reads are never cached',async t=>{
  configure(t);
  const calls=gateway(t,()=>Response.json({result:'role'}));
  await storageClient.get('auth:user'); await storageClient.get('auth:user');
  assert.equal(calls.length,2);
});
