import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';

process.env.NEXT_PUBLIC_A2A_ORCHESTRATION_BASE_URL = 'https://reports.example/api';
process.env.INGEST_TOKEN = 'service-token';
process.env.BACKEND_BASE_URL = 'https://backend.example';

const JOB = '11111111-1111-4111-8111-111111111111';
const ctx = (jobId = JOB) => ({ params: Promise.resolve({ jobId }) });
const request = (method: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/reports/${JOB}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test('a report cannot be changed or deleted without an admin session', async (t) => {
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    sent.push(String(url));
    return new Response('', { status: 401 });
  });
  const { PATCH, DELETE } = await import('./route');
  for (const call of [PATCH, DELETE]) {
    const method = call === PATCH ? 'PATCH' : 'DELETE';
    assert.equal((await call(request(method), ctx())).status, 400);
    assert.equal((await call(request(method, { userId: '0xadmin' }), ctx('not-a-job'))).status, 400);
    assert.ok([401, 403].includes((await call(request(method, { userId: '0xadmin', title: 'x' }), ctx())).status));
  }
  assert.equal(sent.filter((url) => url.startsWith('https://reports.example')).length, 0);
});

test('the browser goes through this server, never to the report service itself', () => {
  const source = readFileSync('src/components/report/ReportListItem.tsx', 'utf8');
  assert.ok(!source.includes('REPORT_API_BASE_URL'));
  assert.equal(source.match(/bffAuthFetch\(`\/api\/reports\//g)?.length, 2);
});
