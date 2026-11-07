import { NextRequest, NextResponse } from 'next/server';
import { readObject, usesObjectStorage, validAssetKey } from '@/lib/object-storage';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const { path } = await params;
    const key = path.join('/');
    if (path.some((part) => /[\\/]/.test(part)) || !validAssetKey(key)) return new NextResponse(null, { status: 400 });
    if (!usesObjectStorage()) return new NextResponse(null, { status: 503 });
    try {
        // Buffered read: the blob-store socket is back in the pool before we answer,
        // so a browser that navigates away mid-download cannot pin it (the kiosk
        // outage of 2026-11-07 was 50 pinned sockets and a queue of thousands).
        const object = await readObject(key, { signal: request.signal });
        if (!object) return new NextResponse(null, { status: 404 });
        const headers = new Headers({
            'Content-Type': object.contentType || 'application/octet-stream',
            'Content-Length': String(object.body.byteLength),
            'Cache-Control': 'public, max-age=60',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Access-Control-Allow-Origin': '*'
        });
        if (object.etag) headers.set('ETag', object.etag);
        return new NextResponse(object.body, { headers });
    } catch (error) {
        if (request.signal.aborted) return new NextResponse(null, { status: 499 });
        console.error('Asset read failed:', key, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown');
        return new NextResponse(null, { status: 502 });
    }
}
