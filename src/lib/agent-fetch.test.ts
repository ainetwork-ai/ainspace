import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentFetch, assertAgentUrl } from './agent-fetch';

test('private, loopback and non-http addresses are refused in every spelling', () => {
  for (const u of ['http://127.0.0.1:3000/', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://0.0.0.0/', 'http://localhost:3000/',
    'http://localhost./', 'http://a.localhost/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://192.168.1.41:3402/', 'http://10.0.0.1/', 'http://172.17.0.1/',
    'http://169.254.169.254/', 'http://redis:6379/', 'file:///etc/passwd', 'not a url']) assert.throws(() => assertAgentUrl(u), /not allowed/, u);
  for (const u of ['https://ainize.ai/agents/x/.well-known/agent.json', 'http://ainize.ai/agents/x', 'https://1.1.1.1/']) assert.ok(assertAgentUrl(u));
});

test('redirects are followed to public addresses only', async (t) => {
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    seen.push(url.href);
    const to = { '/ok': 'https://ainize.ai/card', '/bad': 'http://127.0.0.1:3000/', '/loop': '/loop' }[url.pathname];
    return to ? new Response(null, { status: 302, headers: { location: to } }) : new Response('card');
  });
  assert.equal(await (await agentFetch('https://agent.example/ok')).text(), 'card');
  await assert.rejects(agentFetch('https://agent.example/bad'));
  await assert.rejects(agentFetch('https://agent.example/loop'));
  assert.ok(!seen.some((u) => u.includes('127.0.0.1')));
});
