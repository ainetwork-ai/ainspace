import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCaller } from './caller';

const WALLET = '0xAbC0000000000000000000000000000000000001';

test('only the wallet or user id the backend confirms is the caller', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.match(url, /\/auth\/me$/);
    const token = new Headers(init.headers).get('authorization');
    if (token === 'Bearer broken') return new Response('', { status: 500 });
    if (token !== 'Bearer good') return new Response('', { status: 401 });
    return Response.json({ user: { id: 'user-1', ainAddress: WALLET } });
  });
  assert.equal(await matchCaller('Bearer good', WALLET.toLowerCase()), 'match');
  assert.equal(await matchCaller('Bearer good', 'user-1'), 'match');
  assert.equal(await matchCaller('Bearer good', '0xsomeoneelse'), 'mismatch');
  for (const nobody of ['', undefined, null, ['user-1']]) assert.equal(await matchCaller('Bearer good', nobody), 'mismatch');
  assert.equal(await matchCaller('Bearer forged', WALLET), 'signed_out');
  assert.equal(await matchCaller(null, WALLET), 'signed_out');
  await assert.rejects(matchCaller('Bearer broken', WALLET));
});
