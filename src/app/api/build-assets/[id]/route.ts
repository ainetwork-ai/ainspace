import { NextRequest, NextResponse } from 'next/server';
import { getLocalBuildAsset } from '@/lib/build-asset-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
        return new NextResponse(null, { status: 400 });
    }
    const cached = getLocalBuildAsset(id);
    if (!cached) {
        return new NextResponse(null, { status: 404 });
    }
    return new NextResponse(new Uint8Array(cached.buffer), {
        status: 200,
        headers: {
            'Content-Type': cached.contentType,
            'Content-Length': String(cached.buffer.byteLength),
            'Cache-Control': 'public, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
        },
    });
}
