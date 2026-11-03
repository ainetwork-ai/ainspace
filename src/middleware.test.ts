import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { middleware } from './middleware';

test('both migration origins use the same CORS and verified-admin policy', t => {
  const oldOrigin = process.env.ADMIN_DASHBOARD_URL, oldSecret = process.env.ADMIN_API_SECRET;
  process.env.ADMIN_DASHBOARD_URL = 'https://legacy.example, https://admin.example';
  process.env.ADMIN_API_SECRET = 'test-only-secret';
  t.after(() => {
    if (oldOrigin === undefined) delete process.env.ADMIN_DASHBOARD_URL; else process.env.ADMIN_DASHBOARD_URL = oldOrigin;
    if (oldSecret === undefined) delete process.env.ADMIN_API_SECRET; else process.env.ADMIN_API_SECRET = oldSecret;
  });
  for (const origin of ['https://legacy.example', 'https://admin.example']) {
    const preflight = middleware(new NextRequest('https://app.example/api/agents', { method: 'OPTIONS', headers: { origin } }));
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    const valid = middleware(new NextRequest('https://app.example/api/agents', { headers: { origin, 'x-admin-secret': 'test-only-secret' } }));
    assert.equal(valid.headers.get('x-middleware-request-x-admin-verified'), 'true');
    const invalid = middleware(new NextRequest('https://app.example/api/agents', { headers: { origin, 'x-admin-secret': 'wrong', 'x-admin-verified': 'true' } }));
    assert.equal(invalid.headers.get('x-middleware-request-x-admin-verified'), null);
  }
  const foreign = middleware(new NextRequest('https://app.example/api/agents', { headers: { origin: 'https://foreign.example', 'x-admin-secret': 'test-only-secret', 'x-admin-verified': 'true' } }));
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  assert.equal(foreign.headers.get('x-middleware-request-x-admin-verified'), null);
});
