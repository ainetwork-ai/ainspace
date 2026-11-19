import { NextRequest, NextResponse } from 'next/server';
import { getStorageClient, scanKeys, type StoredAgent } from '@/lib/storage';
import { getAllVillages } from '@/lib/village-storage';
import { REAL_PLACES, buildPlaceManifest } from '@/lib/real-places';

/**
 * GET /api/places/<id> — a real-world place and who lives in its AINSpace villages (lib/real-places.ts).
 * Public and read-only: other products (SoulFiction at the real building) read it to join the two worlds.
 */
const CORS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=60, stale-while-revalidate=600' };

export async function GET(request: NextRequest, { params }: { params: Promise<{ place: string }> }) {
  const { place: id } = await params;
  const place = Object.hasOwn(REAL_PLACES, id) ? REAL_PLACES[id] : null;
  if (!place) return NextResponse.json({ error: 'unknown place' }, { status: 404, headers: CORS });
  try {
    const [villages, keys] = await Promise.all([getAllVillages(), scanKeys('agents:*')]);
    const storage = await getStorageClient();
    const agents = (keys.length ? await storage.mGet(keys) : [])
      .map((value) => { try { return value ? (JSON.parse(value) as StoredAgent) : null; } catch { return null; } })
      .filter((a): a is StoredAgent => !!a && !!a.url && !!a.card);
    const base = process.env.NEXT_PUBLIC_URL || new URL(request.url).origin;
    return NextResponse.json(buildPlaceManifest(place, villages, agents, base), { headers: CORS });
  } catch (error) {
    console.error('place manifest failed:', error);
    return NextResponse.json({ error: 'the place could not be read right now' }, { status: 503, headers: { ...CORS, 'Cache-Control': 'no-store' } });
  }
}
