import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readObject, resetObjectStorageClient, validAssetKey } from './object-storage';

// A stand-in blob store. `mode` controls how it answers the next GETs.
type Mode = 'ok' | 'stall' | 'missing';
let server: Server;
let mode: Mode = 'ok';
const sockets = new Set<string>();
const stalled: ServerResponse[] = [];
const BODY = Buffer.alloc(64 * 1024, 7);

function handle(req: IncomingMessage, res: ServerResponse) {
    sockets.add(`${req.socket.remoteAddress}:${req.socket.remotePort}`);
    if (mode === 'missing') {
        res.writeHead(404, { 'Content-Type': 'application/xml' });
        res.end('<Error><Code>NoSuchKey</Code></Error>');
        return;
    }
    if (mode === 'stall') {
        stalled.push(res); // headers never sent; client must give up on its own
        return;
    }
    res.writeHead(200, { 'Content-Type': 'image/png', ETag: '"abc"', 'Content-Length': String(BODY.length) });
    res.end(BODY);
}

beforeEach(async () => {
    mode = 'ok';
    sockets.clear();
    stalled.length = 0;
    server = createServer(handle);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    process.env.S3_ENDPOINT = `http://127.0.0.1:${port}`;
    process.env.S3_BUCKET = 'app';
    process.env.S3_ACCESS_KEY_ID = 'test';
    process.env.S3_SECRET_ACCESS_KEY = 'test';
    process.env.S3_MAX_SOCKETS = '1';
    process.env.S3_REQUEST_TIMEOUT_MS = '300';
    process.env.S3_CONNECTION_TIMEOUT_MS = '300';
    resetObjectStorageClient();
});

afterEach(async () => {
    resetObjectStorageClient();
    for (const res of stalled) res.destroy();
    await new Promise<void>((r) => server.close(() => r()));
});

const withDeadline = <T>(p: Promise<T>, ms: number, label: string) =>
    Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} did not settle within ${ms}ms`)), ms))]);

test('readObject drains the body so the single pooled socket serves back-to-back reads', async () => {
    // With one socket in the pool, the second read can only start if the first
    // one released its socket (i.e. the body was fully consumed, not left streaming).
    for (let i = 0; i < 3; i++) {
        const object = await withDeadline(readObject('villages/v/map.tmj'), 2_000, `read #${i + 1}`);
        assert.ok(object);
        assert.equal(object.body.byteLength, BODY.length);
        assert.equal(object.contentType, 'image/png');
        assert.equal(object.etag, '"abc"');
    }
    assert.equal(sockets.size, 1, 'keep-alive socket should have been reused for all reads');
});

test('readObject gives up on a store that never answers instead of parking the socket forever', async () => {
    mode = 'stall';
    const started = Date.now();
    await assert.rejects(withDeadline(readObject('villages/v/map.tmj'), 5_000, 'stalled read'), (err: Error) => {
        assert.ok(!/did not settle/.test(err.message), err.message);
        return true;
    });
    assert.ok(Date.now() - started < 4_000, 'should fail by the request timeout');
    // and the pool is usable again right away
    mode = 'ok';
    const object = await withDeadline(readObject('villages/v/map.tmj'), 2_000, 'read after stall');
    assert.equal(object?.body.byteLength, BODY.length);
});

test('readObject honours the caller abort signal', async () => {
    mode = 'stall';
    const controller = new AbortController();
    const pending = readObject('villages/v/map.tmj', { signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    await assert.rejects(withDeadline(pending, 2_000, 'aborted read'), (err: Error) => {
        assert.ok(!/did not settle/.test(err.message), err.message);
        return true;
    });
});

test('readObject maps a 404 to null', async () => {
    mode = 'missing';
    assert.equal(await withDeadline(readObject('villages/v/none.png'), 2_000, 'missing read'), null);
});

test('validAssetKey permits villages/ and build-assets/ and rejects traversal', () => {
    assert.equal(validAssetKey('villages/happy-village/map.tmj'), true);
    assert.equal(validAssetKey('build-assets/item/item_abc123.png'), true);
    assert.equal(validAssetKey('build-assets/../secrets.txt'), false);
    assert.equal(validAssetKey('other/foo.png'), false);
});
