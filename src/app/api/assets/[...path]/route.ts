import { NextRequest, NextResponse } from 'next/server';
import { readObject, usesObjectStorage, validAssetKey } from '@/lib/object-storage';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const { path } = await params;
    const key = path.join('/');
    if (path.some((part) => /[\\/]/.test(part)) || !validAssetKey(key)) return new NextResponse(null, { status: 400 });
    if (!usesObjectStorage()) return new NextResponse(null, { status: 503 });
    try {
        const object = await readObject(key);
        if (!object?.Body) return new NextResponse(null, { status: 404 });
        const headers = new Headers({
            'Content-Type': object.ContentType || 'application/octet-stream',
            'Cache-Control': 'public, max-age=60',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Access-Control-Allow-Origin': '*'
        });
        if (object.ETag) headers.set('ETag', object.ETag);
        if (object.ContentLength !== undefined) headers.set('Content-Length', String(object.ContentLength));
        return new NextResponse(object.Body.transformToWebStream(), { headers });
    } catch (error) {
        console.error('Asset read failed:', error instanceof Error ? error.name : 'unknown');
        return new NextResponse(null, { status: 502 });
    }
}
