/**
 * Real-world places that have a counterpart in AINSpace.
 *
 * The Uncommon Gallery is a building in Seoul and, here, three villages where its artists' agents live. A visitor who
 * stands at the gallery in the location game SoulFiction should be able to step into those villages, and a visitor of
 * the villages should be able to find the building. This module is that join: one record per real place, and the
 * manifest other products read at `GET /api/places/<id>` (public, read-only — only what a visitor of the village
 * already sees: names, descriptions, pictures, where the agent stands, how to reach it).
 *
 * The same agent answers in both worlds: `a2aUrl` is the agent's own endpoint, so SoulFiction talks to the artist's
 * agent itself, not to a copy.
 */
import type { StoredAgent } from './storage';
import type { VillageMetadata } from './village-storage';

export type RealPlace = {
  id: string; name: string; nameEn: string; lat: number; lng: number;
  /** Villages that ARE this place in AINSpace (the gallery's own halls). */
  villages: string[];
  /** An agent elsewhere belongs to the place when its own description says so (the artists' studios). */
  memberPattern: RegExp;
  /** The place's own guide, by agent name. */
  guideName?: string;
  /** Where the building can be visited on foot. */
  soulfiction: { url: string; label: string };
};

export const REAL_PLACES: Record<string, RealPlace> = {
  'uncommon-gallery': {
    id: 'uncommon-gallery', name: '언커먼 갤러리', nameEn: 'Uncommon Gallery', lat: 37.513237, lng: 127.055996,
    villages: ['uncommon-village', 'uncommon-opencall', 'uncommon-sound'],
    memberPattern: /언커먼|uncommon/i,
    guideName: 'Wony',
    soulfiction: { url: 'https://soulfiction-app.ainetwork.xyz/?portal=seoul-uncommon-gallery', label: 'SoulFiction에서 실제 갤러리로 가기' },
  },
};

/** The real place a village belongs to (its halls only), for the "this is a real building" link in the village. */
export function placeOfVillage(slug: string | null | undefined): RealPlace | null {
  if (!slug) return null;
  return Object.values(REAL_PLACES).find((p) => p.villages.includes(slug)) ?? null;
}

export type PlaceResident = {
  id: string; name: string; description: string; role: 'guide' | 'artist';
  image: string | null;
  village: { slug: string; name: string; kind: 'hall' | 'studio' };
  position: { x: number; y: number } | null;
  /** The agent's A2A endpoint (JSON-RPC `message/send`) and its card. */
  a2aUrl: string; cardUrl: string;
  /** Opens AINSpace in the agent's village, standing next to it. */
  ainspaceUrl: string;
};
export type PlaceManifest = {
  place: { id: string; name: string; nameEn: string; lat: number; lng: number };
  ainspace: { url: string; villages: { slug: string; name: string; kind: 'hall' | 'studio'; url: string; residents: number }[] };
  soulfiction: RealPlace['soulfiction'];
  residents: PlaceResident[];
  generatedAt: number;
};

const endpointOf = (url: string) => url.replace(/\/\.well-known\/agent(-card)?\.json$/, '').replace(/\/$/, '');
const idOf = (url: string) => endpointOf(url).split('/').pop() ?? '';
const absolute = (base: string, path: string | undefined) => (!path ? null : /^https?:\/\//.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`);

/** Pure: the manifest from the world's villages and agents. `base` is this deployment's public address. */
export function buildPlaceManifest(place: RealPlace, villages: VillageMetadata[], agents: StoredAgent[], base: string, now = Date.now()): PlaceManifest {
  const root = base.replace(/\/$/, '');
  const bySlug = new Map(villages.map((v) => [v.slug, v]));
  const byName = new Map(villages.map((v) => [v.name, v])); // a few old records carry the village's name instead of its slug
  const residents: PlaceResident[] = [];
  for (const agent of agents) {
    if (!agent?.url || !agent.card?.name || agent.isPlaced === false) continue;
    const mapName = agent.state?.mapName;
    const village = mapName ? bySlug.get(mapName) ?? byName.get(mapName) : undefined;
    if (!village) continue;
    const hall = place.villages.includes(village.slug);
    const description = String(agent.card.description ?? '').trim();
    if (!hall && !place.memberPattern.test(description)) continue;
    const x = Number(agent.state?.x), y = Number(agent.state?.y), located = Number.isFinite(x) && Number.isFinite(y);
    const id = idOf(agent.url), endpoint = endpointOf(agent.url);
    residents.push({
      id, name: agent.card.name, description: description.slice(0, 400),
      role: place.guideName && agent.card.name === place.guideName ? 'guide' : 'artist',
      image: absolute(root, agent.spriteUrl),
      village: { slug: village.slug, name: village.name, kind: hall ? 'hall' : 'studio' },
      position: located ? { x, y } : null,
      a2aUrl: endpoint, cardUrl: `${endpoint}/.well-known/agent-card.json`,
      ainspaceUrl: `${root}/?village=${encodeURIComponent(village.slug)}${located ? `&at=${x},${y}` : ''}&from=soulfiction`,
    });
  }
  // the guide first, then the halls in the place's own order, then the studios; a stable order inside each
  const hallOrder = (slug: string) => { const i = place.villages.indexOf(slug); return i < 0 ? place.villages.length : i; };
  residents.sort((a, b) => Number(b.role === 'guide') - Number(a.role === 'guide') || hallOrder(a.village.slug) - hallOrder(b.village.slug) || a.name.localeCompare(b.name));
  const counted = new Map<string, number>();
  for (const r of residents) counted.set(r.village.slug, (counted.get(r.village.slug) ?? 0) + 1);
  const listed = [...new Set([...place.villages.filter((s) => bySlug.has(s)), ...residents.map((r) => r.village.slug)])];
  return {
    place: { id: place.id, name: place.name, nameEn: place.nameEn, lat: place.lat, lng: place.lng },
    ainspace: { url: `${root}/?village=${encodeURIComponent(place.villages[0])}&from=soulfiction`,
      villages: listed.map((slug) => ({ slug, name: bySlug.get(slug)!.name, kind: place.villages.includes(slug) ? 'hall' as const : 'studio' as const,
        url: `${root}/?village=${encodeURIComponent(slug)}&from=soulfiction`, residents: counted.get(slug) ?? 0 })) },
    soulfiction: place.soulfiction, residents, generatedAt: now,
  };
}

/** `?at=x,y` of a link into a village: where the visitor should stand (beside an agent). */
export function parseAt(value: string | null | undefined): { x: number; y: number } | null {
  const m = /^(-?\d{1,6}),(-?\d{1,6})$/.exec(value ?? '');
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}
