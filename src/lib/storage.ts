import { storageClient, StorageSubscriber, onStorageWrite } from './storage-client';
import { readAgentsByUrls } from './backend/agents-by-url';
import { AgentStateForDB } from './agent';
import { AgentCard } from '@a2a-js/sdk';
import { Thread } from '@/types/thread';
import { generateAgentComboId } from './hash';
import { BackendAgentListItem, itemA2aUrl, normalizeA2aUrl } from './backend/agent-mapping';

export async function getStorageClient() {
    return storageClient;
}

/**
 * Scan for keys matching a pattern using SCAN command (non-blocking alternative to KEYS)
 * @param pattern - The pattern to match (e.g., 'agents:*', 'auth:*')
 * @param count - Hint for number of keys to return per iteration (default: 100)
 * @returns Array of all matching keys
 */
const SCAN_TTL_MS = 10_000;
const scanCache = new Map<string, { at: number; keys: Promise<string[]> }>();
// A write here drops every cached scan, so this instance always sees its own changes.
onStorageWrite(() => scanCache.clear());

/**
 * Scans read every record head on the chain. Page loads scan agents:* and auth:* each time, so a few
 * visitors exhausted the AIN validators' rate limit (2026-10-29). Concurrent and repeated scans of a
 * pattern within SCAN_TTL_MS share one result; another instance sees new keys within that window.
 */
export async function scanKeys(pattern: string, count: number = 100): Promise<string[]> {
    const cached = scanCache.get(pattern);
    if (cached && Date.now() - cached.at < SCAN_TTL_MS) return [...await cached.keys];
    const keys = scanUncached(pattern, count);
    scanCache.set(pattern, { at: Date.now(), keys });
    keys.catch(() => { if (scanCache.get(pattern)?.keys === keys) scanCache.delete(pattern); });
    return [...await keys];
}

async function scanUncached(pattern: string, count: number): Promise<string[]> {
    try {
        const storage = await getStorageClient();
        const keys: string[] = [];

        for await (const batch of storage.scanIterator({
            MATCH: pattern,
            COUNT: count
        })) {
            keys.push(...batch);
        }

        return keys;
    } catch (error) { throw error; }
}

// --- Presence types & functions (EPIC23) ---

import { DIRECTION } from '@/constants/game';

export interface PlayerPresence {
    userId: string;
    x: number;
    y: number;
    direction: DIRECTION;
    displayName: string;
    spriteKey: string;
}

const subscriber = new StorageSubscriber();
export async function getStorageSubscriber() {
    return subscriber;
}

export async function savePlayerPresence(
    villageSlug: string | null | undefined,
    userId: string,
    data: Omit<PlayerPresence, 'userId'>
): Promise<void> {
    if (!villageSlug) return;
    try {
        const storage = await getStorageClient();
        const presence: PlayerPresence = {
            ...data,
            userId,
        };
        await storage.hSet(`village:${villageSlug}:players`, userId, JSON.stringify(presence));
    } catch (error) { throw error; }
}

export async function removePlayerPresence(villageSlug: string, userId: string): Promise<void> {
    try {
        const storage = await getStorageClient();
        await storage.hDel(`village:${villageSlug}:players`, userId);
        await publishVillageEvent(villageSlug, { type: 'PLAYER_LEFT', userId });
    } catch (error) { throw error; }
}

export async function publishVillageEvent(
    villageSlug: string,
    event: Record<string, unknown>
): Promise<void> {
    try {
        const storage = await getStorageClient();
        await storage.publish(`village:${villageSlug}:events`, JSON.stringify(event));
    } catch (error) { throw error; }
}

export async function joinVillage(
    userId: string,
    villageSlug: string,
    playerData: Omit<PlayerPresence, 'userId'>,
    prevVillageSlug?: string | null
): Promise<void> {
    try {
        // Clean up previous village if different
        if (prevVillageSlug && prevVillageSlug !== villageSlug) {
            const storage = await getStorageClient();
            await storage.hDel(`village:${prevVillageSlug}:players`, userId);
            await publishVillageEvent(prevVillageSlug, { type: 'PLAYER_LEFT', userId });
        }
        await savePlayerPresence(villageSlug, userId, playerData);
        const storage = await getStorageClient();
        await storage.expire(`village:${villageSlug}:players`, 3600);
        await publishVillageEvent(villageSlug, { type: 'PLAYER_JOINED', userId, ...playerData });
    } catch (error) { throw error; }
}

export async function getVillagePlayers(villageSlug: string): Promise<PlayerPresence[]> {
    try {
        const storage = await getStorageClient();
        const raw = await storage.hGetAll(`village:${villageSlug}:players`);
        if (!raw || Object.keys(raw).length === 0) return [];

        // Stale detection based on heartbeat hash (60s threshold)
        const heartbeats = await storage.hGetAll(`village:${villageSlug}:heartbeat`);
        const now = Date.now();
        const staleThreshold = now - 60000;
        const players: PlayerPresence[] = [];
        const staleIds: string[] = [];

        for (const [uid, json] of Object.entries(raw)) {
            try {
                const lastHeartbeat = Number(heartbeats[uid] || 0);
                if (lastHeartbeat < staleThreshold) {
                    staleIds.push(uid);
                    continue;
                }
                const p: PlayerPresence = JSON.parse(json);
                players.push(p);
            } catch {
                staleIds.push(uid);
            }
        }

        if (staleIds.length > 0) {
            staleIds.forEach(uid => publishVillageEvent(villageSlug, { type: 'PLAYER_LEFT', userId: uid }));
            storage.hDel(`village:${villageSlug}:players`, staleIds).catch(() => {});
            storage.hDel(`village:${villageSlug}:heartbeat`, staleIds).catch(() => {});
        }

        return players;
    } catch (error) { throw error; }
}

export async function cleanupStale(villageSlug: string): Promise<void> {
    await getVillagePlayers(villageSlug);
}

import {
    sanitizeGeneratedBuildAsset,
    sanitizeTileLayers,
    type DeletedTileKeys,
    type GeneratedBuildAsset,
} from './build-mode';
import type { ItemTileData } from '@/stores/useBuildStore';

export type TileLayers = {
    layer0: { [key: string]: string };
    layer1: { [key: string]: string | ItemTileData };
    layer2: { [key: string]: string };
};

export interface CustomTilesData {
    tiles: TileLayers;
    lastUpdated: string;
}

export interface SaveCustomTilesOptions {
    deletedKeys?: Partial<DeletedTileKeys>;
    replace?: boolean;
}

export async function saveCustomTiles(
    _userId: string,
    customTiles: Partial<TileLayers>,
    options: SaveCustomTilesOptions = {}
): Promise<CustomTilesData> {
    try {
        const storage = await getStorageClient();

        // Get existing global tiles directly
        const globalTilesData = await storage.hGetAll('global-tiles');
        let existingTiles: TileLayers = { layer0: {}, layer1: {}, layer2: {} };

        if (!options.replace && globalTilesData && Object.keys(globalTilesData).length > 0) {
            const parsedTiles = JSON.parse(globalTilesData.tiles || '{}');
            existingTiles = sanitizeTileLayers(parsedTiles);
        }

        const sanitizedIncoming = sanitizeTileLayers(customTiles);

        // Merge new tiles with existing ones (new tiles take precedence)
        const mergedTiles: TileLayers = options.replace
            ? sanitizedIncoming
            : {
                layer0: { ...(existingTiles.layer0 || {}), ...(sanitizedIncoming.layer0 || {}) },
                layer1: { ...(existingTiles.layer1 || {}), ...(sanitizedIncoming.layer1 || {}) },
                layer2: { ...(existingTiles.layer2 || {}), ...(sanitizedIncoming.layer2 || {}) },
            };

        // Apply explicit deletions (keys removed in build mode)
        if (options.deletedKeys) {
            for (const key of options.deletedKeys.layer0 ?? []) {
                delete mergedTiles.layer0[key];
            }
            for (const key of options.deletedKeys.layer1 ?? []) {
                delete mergedTiles.layer1[key];
            }
            for (const key of options.deletedKeys.layer2 ?? []) {
                delete mergedTiles.layer2[key];
            }
        }

        const newGlobalTilesData: CustomTilesData = {
            tiles: mergedTiles,
            lastUpdated: new Date().toISOString()
        };

        // Save to global key (no userId)
        await storage.hSet('global-tiles', {
            tiles: JSON.stringify(newGlobalTilesData.tiles),
            lastUpdated: newGlobalTilesData.lastUpdated
        });
        // No expiration for global tiles - they persist forever
        return newGlobalTilesData;
    } catch (error) { throw error; }
}

// Get global tiles (for backward compatibility, still accepts optional userId but ignores it)
export async function getCustomTiles(_userId?: string): Promise<CustomTilesData | null> {
    try {
        const storage = await getStorageClient();
        const globalTilesData = await storage.hGetAll('global-tiles');

        if (!globalTilesData || Object.keys(globalTilesData).length === 0) {
            return null;
        }

        const parsedTiles = JSON.parse(globalTilesData.tiles || '{}');

        // Handle legacy single-layer format and convert to multi-layer
        if (!parsedTiles.layer0 && !parsedTiles.layer1 && !parsedTiles.layer2) {
            return {
                tiles: sanitizeTileLayers({
                    layer0: parsedTiles,
                    layer1: {},
                    layer2: {}
                }),
                lastUpdated: globalTilesData.lastUpdated || new Date().toISOString()
            };
        }

        // Modern multi-layer format (sanitized to strip malformed legacy entries)
        return {
            tiles: sanitizeTileLayers(parsedTiles),
            lastUpdated: globalTilesData.lastUpdated || new Date().toISOString()
        };
    } catch (error) { throw error; }
}

// New function to get global tiles
export async function getGlobalTiles(): Promise<TileLayers | null> {
    try {
        const storage = await getStorageClient();
        const globalTilesData = await storage.hGetAll('global-tiles');

        if (!globalTilesData || Object.keys(globalTilesData).length === 0) {
            return null;
        }

        const parsedTiles = JSON.parse(globalTilesData.tiles || '{}');

        // Handle legacy single-layer format and convert to multi-layer
        if (!parsedTiles.layer0 && !parsedTiles.layer1 && !parsedTiles.layer2) {
            // Legacy format - move all tiles to layer0
            return {
                layer0: parsedTiles,
                layer1: {},
                layer2: {}
            };
        }

        // Modern multi-layer format
        return {
            layer0: parsedTiles.layer0 || {},
            layer1: parsedTiles.layer1 || {},
            layer2: parsedTiles.layer2 || {}
        };
    } catch (error) { throw error; }
}

export async function deleteCustomTiles(userId: string): Promise<void> {
    try {
        const storage = await getStorageClient();
        await storage.del(`custom-tiles:${userId}`);
    } catch (error) { throw error; }
}

export interface StoredAgent {
    url: string;
    card: AgentCard;
    state: AgentStateForDB;
    spriteUrl?: string;
    spriteHeight?: number;
    isPlaced: boolean;
    creator: string;
    timestamp: number;
    // EPIC15: cached backend user UUID resolved from `GET /agents` (a2aUrl match).
    // Populated lazily so DM creation can skip the backend lookup next time.
    backendUuid?: string;
    // EPIC16: backend roster availability. 'inactive' = left/deleted/unavailable
    // in the workspace -> shown disabled in AgentTab. Set by syncAgentsFromRoster.
    backendStatus?: 'active' | 'inactive';
    // AIN integration: cross-product agent identity `"<registryIssuer>#<agentId>"`
    // (contract agentKey). Set when the agent was imported from the shared-agent
    // list; stored beside backendUuid so Space can join Teams/Ainize views of the
    // same agent. Optional — URL-imported and roster-synced agents have none.
    commonAgentId?: string;
    // AIN integration (plan 17.3): version of the last Ainize agent.* event applied
    // to backendStatus (lib/ain-integration/agent-events.ts). Older events never
    // roll a newer status back. Placement is untouched by those events.
    ainStatusVersion?: number;
    // AIN integration (plan 17.3): owner of the shared agent that the village
    // placement was accepted with (`kind:issuer#subject`, observed from the
    // Ainize registry by the server) and, when the registry now shows a
    // different owner, the pending change the village owner must re-confirm.
    // Placement is kept while pending (lib/ain-integration/agent-ownership.ts).
    ainOwnerKey?: string;
    ainOwnerChange?: { from: string | null; to: string; detectedAt: string };
}

const AGENTS_KEY = 'agents:';

/**
 * AIN integration: persist one StoredAgent under its `agents:<base64(url)>` key
 * (same key form as PUT /api/agents). Throws on AIN storage failure so the caller can
 * report it — status changes must not be silently dropped.
 */
export async function saveStoredAgent(agent: StoredAgent): Promise<void> {
    const storage = await getStorageClient();
    await storage.set(`${AGENTS_KEY}${Buffer.from(agent.url).toString('base64')}`, JSON.stringify(agent));
}

/**
 * Get all registered agents from AIN storage
 */
export async function getAgents(): Promise<StoredAgent[]> {
    try {
        const keys = await scanKeys(`${AGENTS_KEY}*`);

        if (keys.length === 0) {
            return [];
        }

        const storage = await getStorageClient();
        const values = await storage.mGet(keys);
        const agents = values
            .filter(value => value !== null)
            .map(value => JSON.parse(value as string) as StoredAgent)
            .filter(agent => agent && agent.url && agent.card);

        return agents.sort((a, b) => b.timestamp - a.timestamp);
    } catch (error) { throw error; }
}

/** Resolve only the selected chat agents without scanning the entire catalogue. */
export async function getAgentsByUrls(urls: string[]): Promise<StoredAgent[]> {
    if (urls.length === 0) return [];
    try {
        return await readAgentsByUrls(await getStorageClient(), urls);
    } catch (error) { throw error; }
}

/**
 * EPIC15: cache the backend user UUID onto a stored agent so future DM
 * creation can skip the `GET /agents` lookup. Best-effort — never throws;
 * a missing agent record is a no-op. Agent key format matches the PUT
 * /api/agents route: `agents:<base64(url)>`.
 */
export async function setAgentBackendUuid(agentUrl: string, backendUuid: string): Promise<void> {
    try {
        const storage = await getStorageClient();
        const agentKey = `${AGENTS_KEY}${Buffer.from(agentUrl).toString('base64')}`;
        const value = await storage.get(agentKey);
        if (!value) return;
        const agent = JSON.parse(value) as StoredAgent;
        if (agent.backendUuid === backendUuid) return;
        agent.backendUuid = backendUuid;
        await storage.set(agentKey, JSON.stringify(agent));
    } catch (error) { throw error; }
}

// EPIC16: per-user roster-sync freshness marker. The key itself expires after
// AGENTS_SYNC_TTL_SEC, so its presence == "synced within the window". When it's
// gone (expired or never set), the caller pulls the roster again and re-sets it.
const AGENTS_SYNC_KEY = 'agents_sync:';
const AGENTS_SYNC_TTL_SEC = 30 * 60;

// Returns the last-sync timestamp, or 0 if the marker has expired / never set
// (i.e. a roster pull is due).
export async function getAgentsSyncedAt(wallet: string): Promise<number> {
    try {
        const storage = await getStorageClient();
        const v = await storage.get(`${AGENTS_SYNC_KEY}${wallet}`);
        return v ? (parseInt(v, 10) || 0) : 0;
    } catch (error) { throw error; }
}

export async function setAgentsSyncedAt(wallet: string, ts: number): Promise<void> {
    try {
        const storage = await getStorageClient();
        await storage.set(`${AGENTS_SYNC_KEY}${wallet}`, String(ts), { EX: AGENTS_SYNC_TTL_SEC });
    } catch (error) { throw error; }
}

const agentKeyFor = (url: string) => `${AGENTS_KEY}${Buffer.from(url).toString('base64')}`;

export interface RosterItemExtras {
    /** AIN common agent id to record on the StoredAgent (see StoredAgent.commonAgentId). */
    commonAgentId?: string;
    /**
     * AIN integration (plan 17.3): owner baseline (`kind:issuer#subject`) observed from the
     * Ainize registry at import time (agent-ownership `registryOwnerKey`). Recorded on a new
     * agent, when the commonAgentId changes, or on an unplaced agent that has no baseline yet.
     */
    ainOwnerKey?: string;
}

/**
 * EPIC16: reconcile a user's StoredAgents against the backend workspace roster.
 * - roster item matched to a local agent -> refresh backendUuid + backendStatus
 * - roster item with no local agent      -> create a default (unplaced) StoredAgent
 * - local agent missing from roster      -> mark backendStatus 'inactive' (disabled)
 *
 * Placement/coords/full card and any existing sprite are NEVER overwritten — only
 * backendUuid/backendStatus are touched on existing agents. `roster` must already
 * be filtered to this user's owned agents (`isOwnedByMe`).
 */
// EPIC16/17: produce the StoredAgent to persist for one backend roster item.
// - existing agent  -> update only backendUuid/backendStatus (placement/card/sprite preserved)
// - no existing      -> create a default (unplaced) StoredAgent, card from agentCardJson
// Returns null if the item carries no usable a2a url. `changed` is false when an
// existing agent already matches (no write needed).
export function applyRosterItem(
    wallet: string,
    b: BackendAgentListItem,
    existing?: StoredAgent,
    extras: RosterItemExtras = {},
): { agent: StoredAgent; changed: boolean } | null {
    const key = itemA2aUrl(b);
    if (!key || !b.id) return null;
    // Roster items are already active workspace members; only an explicit
    // unavailable marker downgrades them. (Exact status tokens unconfirmed.)
    const backendStatus: 'active' | 'inactive' =
        b.status === 'unavailable' || b.status === 'agentCardUnavailable' ? 'inactive' : 'active';

    if (existing) {
        const commonChanged = !!extras.commonAgentId && existing.commonAgentId !== extras.commonAgentId;
        // 17.3 baseline: a different shared agent gets a fresh baseline (and no stale pending change);
        // an unplaced agent without one gets it now. A placed agent without a baseline is left for the
        // village owner to confirm (agent-ownership flags it on first observation).
        const baselineNow = !!extras.ainOwnerKey && !commonChanged && !existing.ainOwnerKey && !existing.isPlaced;
        if (existing.backendUuid === b.id && existing.backendStatus === backendStatus && !commonChanged && !baselineNow) {
            return { agent: existing, changed: false };
        }
        existing.backendUuid = b.id;
        existing.backendStatus = backendStatus;
        if (commonChanged) {
            existing.commonAgentId = extras.commonAgentId;
            delete existing.ainOwnerChange;
            if (extras.ainOwnerKey) existing.ainOwnerKey = extras.ainOwnerKey; else delete existing.ainOwnerKey;
        } else if (baselineNow) {
            existing.ainOwnerKey = extras.ainOwnerKey;
        }
        return { agent: existing, changed: true };
    }

    // Prefer the backend's serialized card (full A2A card); fall back to a minimal
    // card. Avoids re-fetching from the agent URL (which 404s for builder agents).
    const acj = b.agentCardJson;
    const card: AgentCard = acj && acj.name
        ? (acj as AgentCard)
        : ({ name: b.displayName ?? '', url: key } as unknown as AgentCard);
    const created: StoredAgent = {
        url: key,
        card,
        state: { x: 0, y: 0, behavior: 'random', color: '#ffffff', moveInterval: 600 + Math.random() * 400 },
        spriteUrl: b.avatarUrl ?? undefined,
        isPlaced: false,
        creator: wallet,
        timestamp: Date.now(),
        backendUuid: b.id,
        backendStatus,
        ...(extras.commonAgentId ? { commonAgentId: extras.commonAgentId } : {}),
        ...(extras.commonAgentId && extras.ainOwnerKey ? { ainOwnerKey: extras.ainOwnerKey } : {}),
    };
    return { agent: created, changed: true };
}

export async function syncAgentsFromRoster(
    wallet: string,
    roster: BackendAgentListItem[],
): Promise<StoredAgent[]> {
    const storage = await getStorageClient();
    const mine = (await getAgents()).filter((a) => a.creator === wallet);
    const byNormUrl = new Map<string, StoredAgent>();
    for (const a of mine) byNormUrl.set(normalizeA2aUrl(a.url), a);

    const seen = new Set<string>();
    const writes: Promise<unknown>[] = [];
    const save = (a: StoredAgent) => writes.push(storage.set(agentKeyFor(a.url), JSON.stringify(a)));

    for (const b of roster) {
        const key = itemA2aUrl(b);
        if (!key) continue;
        const norm = normalizeA2aUrl(key);
        // Mark present for any item with a usable url — even if it can't be
        // materialized (e.g. missing id) — so the inactive-sweep below never
        // deactivates a roster-present agent.
        seen.add(norm);
        const res = applyRosterItem(wallet, b, byNormUrl.get(norm));
        if (!res) continue;
        if (res.changed) save(res.agent);
        if (!byNormUrl.has(norm)) {
            byNormUrl.set(norm, res.agent);
            mine.push(res.agent);
        }
    }

    // Local agents absent from the roster -> disabled (left/deleted in teams).
    for (const a of mine) {
        if (seen.has(normalizeA2aUrl(a.url)) || a.backendStatus === 'inactive') continue;
        a.backendStatus = 'inactive';
        save(a);
    }

    await Promise.all(writes);
    return mine;
}

/**
 * EPIC17: materialize a single invited agent (no inactive-sweep — unlike
 * syncAgentsFromRoster, which treats its roster as the complete set). Matches an
 * existing local agent by normalized a2aUrl so a re-invite updates in place
 * rather than creating a duplicate under a different url form.
 */
export async function upsertAgentFromRosterItem(
    wallet: string,
    item: BackendAgentListItem,
    extras: RosterItemExtras = {},
): Promise<StoredAgent | null> {
    const key = itemA2aUrl(item);
    if (!key) return null;
    const norm = normalizeA2aUrl(key);
    const existing = (await getAgents()).find(
        (a) => a.creator === wallet && normalizeA2aUrl(a.url) === norm,
    );
    const res = applyRosterItem(wallet, item, existing, extras);
    if (!res) return null;
    if (res.changed) {
        const storage = await getStorageClient();
        await storage.set(agentKeyFor(res.agent.url), JSON.stringify(res.agent));
    }
    return res.agent;
}


/**
 * Save thread for a user
 */
export async function saveThread(
    userId: string,
    thread: Thread
): Promise<void> {
    try {
        const storage = await getStorageClient();

        // Save to user-specific thread hash (key: thread id)
        await storage.hSet(`user:${userId}:threads`, {
            [thread.id]: JSON.stringify(thread),
        });

        // Save agent combo mapping
        await storage.hSet(`user:${userId}:agent_combos`, {
            [thread.agentComboId]: thread.id
        });

        // Set expiration to 30 days
        await storage.expire(`user:${userId}:threads`, 86400 * 30);
        await storage.expire(`user:${userId}:agent_combos`, 86400 * 30);
    } catch (error) { throw error; }
}

/**
 * Get all threads for a user
 */
export async function getThreads(userId: string): Promise<{ [id: string]: Thread }> {
    try {
        const storage = await getStorageClient();
        const threadsData = await storage.hGetAll(`user:${userId}:threads`);

        if (!threadsData || Object.keys(threadsData).length === 0) {
            return {};
        }

        const threads: { [id: string]: Thread } = {};
        for (const [id, data] of Object.entries(threadsData)) {
            threads[id] = JSON.parse(data);
        }

        return threads;
    } catch (error) { throw error; }
}

/**
 * Find thread by agent combination
 */
export async function findThreadByAgentCombo(
    userId: string,
    agentNames: string[]
): Promise<Thread | null> {
    try {
        const storage = await getStorageClient();
        const agentComboId = await generateAgentComboId(agentNames);

        // Get thread id from agent combo mapping
        const id = await storage.hGet(`user:${userId}:agent_combos`, agentComboId);
        if (!id) return null;

        // Get thread data
        const threadStr = await storage.hGet(`user:${userId}:threads`, id);
        return threadStr ? JSON.parse(threadStr) : null;
    } catch (error) { throw error; }
}

/**
 * Delete thread for a user
 */
export async function deleteThread(
    userId: string,
    id: string
): Promise<void> {
    try {
        const storage = await getStorageClient();

        // Get thread data to retrieve agentComboId
        const threadStr = await storage.hGet(`user:${userId}:threads`, id);
        if (threadStr) {
            const thread: Thread = JSON.parse(threadStr);
            // Delete agent combo mapping
            await storage.hDel(`user:${userId}:agent_combos`, thread.agentComboId);
        }

        // Delete thread data
        await storage.hDel(`user:${userId}:threads`, id);
    } catch (error) { throw error; }
}

/**
 * Update last message timestamp for a thread
 */
export async function updateThreadLastMessage(userId: string, id: string): Promise<void> {
    try {
        const storage = await getStorageClient();
        const threadDataStr = await storage.hGet(`user:${userId}:threads`, id);

        if (threadDataStr) {
            const threadData: Thread = JSON.parse(threadDataStr);
            threadData.lastMessageAt = new Date().toISOString();

            await storage.hSet(`user:${userId}:threads`, {
                [id]: JSON.stringify(threadData),
            });
        }
    } catch (error) { throw error; }
}

/**
 * Add an agent to user's placed agents list
 */
export async function addPlacedAgent(userId: string, agentUrl: string): Promise<void> {
    try {
        const storage = await getStorageClient();
        const agentKey = Buffer.from(agentUrl).toString('base64');

        await storage.hSet(`user:${userId}:placed_agents`, {
            [agentKey]: JSON.stringify({
                url: agentUrl,
                placedAt: new Date().toISOString()
            })
        });
    } catch (error) { throw error; }
}

/**
 * Remove an agent from user's placed agents list
 */
export async function removePlacedAgent(userId: string, agentUrl: string): Promise<void> {
    try {
        const storage = await getStorageClient();
        const agentKey = Buffer.from(agentUrl).toString('base64');

        await storage.hDel(`user:${userId}:placed_agents`, agentKey);
    } catch (error) { throw error; }
}

/**
 * Get all placed agents for a user
 */
export async function getPlacedAgents(userId: string): Promise<{ url: string; placedAt: string }[]> {
    try {
        const storage = await getStorageClient();
        const placedAgentsData = await storage.hGetAll(`user:${userId}:placed_agents`);

        if (!placedAgentsData || Object.keys(placedAgentsData).length === 0) {
            return [];
        }

        return Object.values(placedAgentsData).map(data => JSON.parse(data));
    } catch (error) { throw error; }
}

/**
 * Get count of placed agents for a user
 */
export async function getPlacedAgentCount(userId: string): Promise<number> {
    try {
        const storage = await getStorageClient();
        const count = await storage.hLen(`user:${userId}:placed_agents`);
        return count;
    } catch (error) { throw error; }
}

/**
 * Migrate threads from sessionId to walletAddress
 * Combines threads (walletAddress threads take precedence for conflicts by agentComboId)
 */
export async function migrateThreadsToWallet(
    sessionId: string,
    walletAddress: string
): Promise<{ migratedCount: number; skippedCount: number }> {
    try {
        const storage = await getStorageClient();

        const sessionThreads = await storage.hGetAll(`user:${sessionId}:threads`);
        const walletCombos = await storage.hGetAll(`user:${walletAddress}:agent_combos`);

        let migratedCount = 0;
        let skippedCount = 0;

        // Process each session thread
        for (const [threadId, threadDataStr] of Object.entries(sessionThreads)) {
            const thread: Thread = JSON.parse(threadDataStr);

            // Check if wallet already has a thread with the same agentComboId, skip if it does
            if (walletCombos[thread.agentComboId]) {
                skippedCount++;
                continue;
            }

            await storage.hSet(`user:${walletAddress}:threads`, {
                [threadId]: threadDataStr,
            });

            await storage.hSet(`user:${walletAddress}:agent_combos`, {
                [thread.agentComboId]: threadId
            });

            migratedCount++;
        }

        // Set expiration for wallet user data
        if (migratedCount > 0) {
            await storage.expire(`user:${walletAddress}:threads`, 86400 * 30);
            await storage.expire(`user:${walletAddress}:agent_combos`, 86400 * 30);
        }

        // Clean up session data after migration
        await storage.del(`user:${sessionId}:threads`);
        await storage.del(`user:${sessionId}:agent_combos`);

        console.log(`Thread migration completed: ${migratedCount} migrated, ${skippedCount} skipped`);

        return { migratedCount, skippedCount };
    } catch (error) { throw error; }
}

const BUILD_ASSETS_KEY = 'build-assets:catalog';
const MAX_BUILD_ASSETS = 60;

/**
 * Load persisted AI-generated build assets catalog from AIN storage.
 */
export async function getBuildAssets(): Promise<GeneratedBuildAsset[]> {
    try {
        const storage = await getStorageClient();
        const raw = await storage.get(BUILD_ASSETS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map((entry) => sanitizeGeneratedBuildAsset(entry))
            .filter((entry): entry is GeneratedBuildAsset => entry !== null)
            .sort((a, b) => b.createdAt - a.createdAt);
    } catch (error) {
        console.error('Failed to read build assets catalog:', error);
        return [];
    }
}

/**
 * Prepend a newly generated build asset into the persisted catalog.
 */
export async function addBuildAsset(asset: GeneratedBuildAsset): Promise<GeneratedBuildAsset[]> {
    const clean = sanitizeGeneratedBuildAsset(asset);
    if (!clean) {
        throw new Error('Invalid build asset metadata');
    }
    const existing = await getBuildAssets();
    const deduped = [clean, ...existing.filter((item) => item.id !== clean.id)].slice(0, MAX_BUILD_ASSETS);
    const storage = await getStorageClient();
    await storage.set(BUILD_ASSETS_KEY, JSON.stringify(deduped));
    return deduped;
}

/**
 * Remove a generated build asset from the catalog by id.
 */
export async function deleteBuildAsset(assetId: string): Promise<GeneratedBuildAsset[]> {
    const existing = await getBuildAssets();
    const next = existing.filter((item) => item.id !== assetId);
    const storage = await getStorageClient();
    await storage.set(BUILD_ASSETS_KEY, JSON.stringify(next));
    return next;
}
