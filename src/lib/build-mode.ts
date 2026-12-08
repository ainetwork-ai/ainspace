import type { ItemTileData, TileLayers } from '@/stores/useBuildStore';

export type BuildCategory = 'map' | 'item';
export type BuildTool = 'paint' | 'erase';
export type BrushSize = 1 | 2 | 3;

export interface BuildMapTileSpec {
    index: number;
    id: string;
    label: string;
    image: string;
}

export interface BuildItemSpec {
    index: number;
    id: string;
    label: string;
    image: string;
    width: number;
    height: number;
}

export interface GeneratedBuildAsset {
    id: string;
    category: BuildCategory;
    label: string;
    prompt: string;
    model: string;
    image: string;
    width: number;
    height: number;
    createdBy: string;
    createdAt: number;
}

export const ITEM_SIZE_PRESETS: ReadonlyArray<{ label: string; width: number; height: number }> = [
    { label: '3×3', width: 3, height: 3 },
    { label: '3×4', width: 3, height: 4 },
    { label: '5×3', width: 5, height: 3 },
    { label: '4×4', width: 4, height: 4 },
] as const;

export interface SolidColorTileSpec {
    id: string;
    label: string;
    hex: string;
    value: string; // "color:#RRGGBB"
}

export const SOLID_COLOR_TILES: readonly SolidColorTileSpec[] = [
    { id: 'pure-ocean', label: 'Ocean', hex: '#0284C7', value: 'color:#0284C7' },
    { id: 'deep-sea', label: 'Deep Sea', hex: '#1D4ED8', value: 'color:#1D4ED8' },
    { id: 'shallow-sea', label: 'Shallow Sea', hex: '#38BDF8', value: 'color:#38BDF8' },
    { id: 'pure-blue', label: 'Pure Blue', hex: '#2563EB', value: 'color:#2563EB' },
    { id: 'meadow', label: 'Meadow', hex: '#4ADE80', value: 'color:#4ADE80' },
    { id: 'sand', label: 'Sand', hex: '#FDE68A', value: 'color:#FDE68A' },
    { id: 'snow', label: 'Snow', hex: '#F8FAFC', value: 'color:#F8FAFC' },
    { id: 'night', label: 'Space', hex: '#0F172A', value: 'color:#0F172A' },
] as const;

export function isValidColorTile(value: unknown): value is string {
    return typeof value === 'string' && /^color:#[0-9a-fA-F]{6}$/.test(value);
}

export function colorTileHex(value: string): string | null {
    return isValidColorTile(value) ? value.slice(6) : null;
}

export function toColorTileValue(hex: string): string | null {
    const clean = hex.trim();
    const normalized = clean.startsWith('#') ? clean : `#${clean}`;
    return /^#[0-9a-fA-F]{6}$/.test(normalized) ? `color:${normalized.toUpperCase()}` : null;
}

export function buildAssetGenerationPrompt(
    prompt: string,
    category: BuildCategory,
    transparentBg: boolean = category === 'item'
): string {
    const clean = prompt.trim().replace(/\s+/g, ' ');
    if (transparentBg) {
        return `Single isolated 2D top-down RPG pixel art sprite of ${clean}, centered in the middle of the frame with generous empty margin on a completely flat uniform pure magenta (#FF00FF) chroma-key background. Zero ground, zero grass, zero floor, zero shadow, zero gradient, zero scenery, no frame, no border, no grid lines, no text. Crisp pixel art outline around the object.`;
    }
    return `Seamless tileable 2D top-down RPG flat surface texture of ${clean}. Completely uniform even lighting across the entire square with zero vignette, zero border, zero frame, zero shadows at edges, zero shoreline or grass unless explicitly requested, edge-to-edge repeating texture filling 100% of the canvas, crisp pixel art, no text, no grid lines.`;
}

export function sanitizeGeneratedBuildAsset(raw: unknown): GeneratedBuildAsset | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Partial<GeneratedBuildAsset>;
    if (
        typeof obj.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{4,64}$/.test(obj.id) ||
        (obj.category !== 'map' && obj.category !== 'item') ||
        typeof obj.label !== 'string' ||
        !obj.label.trim() ||
        typeof obj.prompt !== 'string' ||
        typeof obj.model !== 'string' ||
        !isValidImagePath(obj.image) ||
        typeof obj.width !== 'number' ||
        !Number.isInteger(obj.width) ||
        obj.width < 1 ||
        obj.width > 6 ||
        typeof obj.height !== 'number' ||
        !Number.isInteger(obj.height) ||
        obj.height < 1 ||
        obj.height > 6
    ) {
        return null;
    }
    return {
        id: obj.id,
        category: obj.category,
        label: obj.label.trim().slice(0, 60),
        prompt: obj.prompt.trim().slice(0, 300),
        model: obj.model.trim().slice(0, 100),
        image: obj.image,
        width: obj.category === 'map' ? 1 : obj.width,
        height: obj.category === 'map' ? 1 : obj.height,
        createdBy: typeof obj.createdBy === 'string' && obj.createdBy.trim() ? obj.createdBy.trim() : 'anonymous',
        createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now(),
    };
}

export interface DeletedTileKeys {
    layer0: string[];
    layer1: string[];
    layer2: string[];
}

export const EMPTY_TILE_LAYERS: TileLayers = {
    layer0: {},
    layer1: {},
    layer2: {},
};

export const EMPTY_DELETED_KEYS: DeletedTileKeys = {
    layer0: [],
    layer1: [],
    layer2: [],
};

export const BUILD_MAP_TILES: readonly BuildMapTileSpec[] = [
    { index: 0, id: 'grass', label: 'Grass', image: '/tempBuild/map/1.png' },
    { index: 1, id: 'forest', label: 'Forest', image: '/tempBuild/map/2.png' },
    { index: 2, id: 'beach', label: 'Beach', image: '/tempBuild/map/3.png' },
    { index: 3, id: 'wood-light', label: 'Light Wood', image: '/tempBuild/map/4.png' },
    { index: 4, id: 'wood-dark', label: 'Dark Wood', image: '/tempBuild/map/5.png' },
    { index: 5, id: 'tile-blue', label: 'Blue Tile', image: '/tempBuild/map/6.png' },
] as const;

export const BUILD_ITEMS: readonly BuildItemSpec[] = [
    { index: 0, id: 'thatched-house', label: 'Thatched House', image: '/tempBuild/item/1.png', width: 5, height: 3 },
    { index: 1, id: 'hanok-house', label: 'Hanok House', image: '/tempBuild/item/2.png', width: 5, height: 3 },
    { index: 2, id: 'cottage', label: 'Cottage', image: '/tempBuild/item/3.png', width: 5, height: 3 },
    { index: 3, id: 'leafy-tree', label: 'Leafy Tree', image: '/tempBuild/item/4.png', width: 3, height: 4 },
    { index: 4, id: 'pine-tree', label: 'Pine Tree', image: '/tempBuild/item/5.png', width: 3, height: 5 },
    { index: 5, id: 'oak-tree', label: 'Oak Tree', image: '/tempBuild/item/6.png', width: 3, height: 4 },
] as const;

export const ITEM_DIMENSIONS: Record<number, { width: number; height: number }> = Object.fromEntries(
    BUILD_ITEMS.map((item) => [item.index, { width: item.width, height: item.height }])
);

/**
 * Valid world coordinate key: "x,y" with finite integers.
 */
export function parseTileKey(key: string): { x: number; y: number } | null {
    const match = /^(-?\d+),(-?\d+)$/.exec(key);
    if (!match) return null;
    return { x: Number(match[1]), y: Number(match[2]) };
}

export function isValidImagePath(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    return value.startsWith('/') || value.startsWith('https://') || value.startsWith('http://');
}

export function isValidTileSurface(value: unknown): value is string {
    return isValidImagePath(value) || isValidColorTile(value);
}

export function isValidItemTileData(value: unknown): value is ItemTileData {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<ItemTileData>;
    return (
        isValidImagePath(candidate.image) &&
        typeof candidate.width === 'number' &&
        Number.isFinite(candidate.width) &&
        candidate.width > 0 &&
        typeof candidate.height === 'number' &&
        Number.isFinite(candidate.height) &&
        candidate.height > 0 &&
        typeof candidate.topLeftX === 'number' &&
        Number.isFinite(candidate.topLeftX) &&
        typeof candidate.topLeftY === 'number' &&
        Number.isFinite(candidate.topLeftY)
    );
}

/**
 * Strip malformed legacy entries (e.g. non-coordinate keys or non-image test objects)
 * so rendering and collision maps never break on old storage records.
 */
export function sanitizeTileLayers(raw: unknown): TileLayers {
    if (!raw || typeof raw !== 'object') {
        return { layer0: {}, layer1: {}, layer2: {} };
    }
    const input = raw as Partial<Record<keyof TileLayers, Record<string, unknown>>>;
    const layer0: Record<string, string> = {};
    const layer1: Record<string, string | ItemTileData> = {};
    const layer2: Record<string, string> = {};

    if (input.layer0 && typeof input.layer0 === 'object') {
        for (const [k, v] of Object.entries(input.layer0)) {
            if (parseTileKey(k) && isValidTileSurface(v)) {
                layer0[k] = v;
            }
        }
    }

    if (input.layer1 && typeof input.layer1 === 'object') {
        for (const [k, v] of Object.entries(input.layer1)) {
            if (!parseTileKey(k)) continue;
            if (isValidItemTileData(v) || isValidImagePath(v)) {
                layer1[k] = v;
            }
        }
    }

    if (input.layer2 && typeof input.layer2 === 'object') {
        for (const [k, v] of Object.entries(input.layer2)) {
            if (parseTileKey(k) && isValidImagePath(v)) {
                layer2[k] = v;
            }
        }
    }

    return { layer0, layer1, layer2 };
}

/**
 * Compute effective visible tiles by applying draft additions and pending deletions on top of published tiles.
 */
export function getEffectiveTileLayers(
    published: TileLayers,
    draft: TileLayers,
    deleted: DeletedTileKeys = EMPTY_DELETED_KEYS
): TileLayers {
    const applyLayer = <T,>(
        pub: Record<string, T> | undefined,
        drf: Record<string, T> | undefined,
        del: string[] | undefined
    ): Record<string, T> => {
        const result: Record<string, T> = { ...(pub || {}) };
        if (del) {
            for (const k of del) {
                delete result[k];
            }
        }
        if (drf) {
            for (const [k, v] of Object.entries(drf)) {
                result[k] = v;
            }
        }
        return result;
    };

    return {
        layer0: applyLayer(published.layer0, draft.layer0, deleted.layer0),
        layer1: applyLayer(published.layer1, draft.layer1, deleted.layer1),
        layer2: applyLayer(published.layer2, draft.layer2, deleted.layer2),
    };
}

/**
 * Build collision lookup from all active layer1 tiles (buildings & trees).
 */
export function buildCollisionMapFromLayer1(
    layer1: Record<string, string | ItemTileData>
): Record<string, boolean> {
    const map: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(layer1)) {
        if (!parseTileKey(key)) continue;
        if (isValidItemTileData(value)) {
            for (let dy = 0; dy < value.height; dy++) {
                for (let dx = 0; dx < value.width; dx++) {
                    map[`${value.topLeftX + dx},${value.topLeftY + dy}`] = true;
                }
            }
        } else if (isValidImagePath(value)) {
            map[key] = true;
        }
    }
    return map;
}

/**
 * Return all grid coordinates covered by a square terrain brush anchored at (worldX, worldY).
 */
export function getBrushCells(worldX: number, worldY: number, brushSize: BrushSize): Array<{ x: number; y: number }> {
    const cells: Array<{ x: number; y: number }> = [];
    for (let dy = 0; dy < brushSize; dy++) {
        for (let dx = 0; dx < brushSize; dx++) {
            cells.push({ x: worldX + dx, y: worldY + dy });
        }
    }
    return cells;
}

/**
 * Return all tile keys occupied by a multi-tile item.
 */
export function getItemFootprintKeys(topLeftX: number, topLeftY: number, width: number, height: number): string[] {
    const keys: string[] = [];
    for (let dy = 0; dy < height; dy++) {
        for (let dx = 0; dx < width; dx++) {
            keys.push(`${topLeftX + dx},${topLeftY + dy}`);
        }
    }
    return keys;
}

/**
 * Create the multi-tile layer1 entries for placing an item (built-in or AI-generated) at (worldX, worldY).
 */
export function createItemTileEntries(
    item: Pick<BuildItemSpec, 'image' | 'width' | 'height'>,
    worldX: number,
    worldY: number
): Record<string, ItemTileData> {
    const entries: Record<string, ItemTileData> = {};
    for (let dy = 0; dy < item.height; dy++) {
        for (let dx = 0; dx < item.width; dx++) {
            const key = `${worldX + dx},${worldY + dy}`;
            entries[key] = {
                image: item.image,
                width: item.width,
                height: item.height,
                topLeftX: worldX,
                topLeftY: worldY,
                isSecondaryTile: dx !== 0 || dy !== 0,
            };
        }
    }
    return entries;
}

/**
 * Resolve all tile keys belonging to the item or tile at `key` on a given layer.
 */
export function resolveTargetKeysAt(
    layerData: Record<string, string | ItemTileData>,
    key: string
): string[] {
    const entry = layerData[key];
    if (!entry) return [];
    if (isValidItemTileData(entry)) {
        return getItemFootprintKeys(entry.topLeftX, entry.topLeftY, entry.width, entry.height);
    }
    return [key];
}

/**
 * Count placed item instances per item index (anchors only, ignoring secondary tiles).
 */
export function countPlacedItemsByIndex(
    layer1: Record<string, string | ItemTileData>
): Record<number, number> {
    const counts: Record<number, number> = {};
    const seenAnchors = new Set<string>();
    for (const [key, tile] of Object.entries(layer1)) {
        let image: string | null = null;
        let anchorKey = key;
        if (isValidItemTileData(tile)) {
            if (tile.isSecondaryTile) continue;
            image = tile.image;
            anchorKey = `${tile.topLeftX},${tile.topLeftY}`;
        } else if (isValidImagePath(tile)) {
            image = tile;
        }
        if (!image || seenAnchors.has(anchorKey)) continue;
        seenAnchors.add(anchorKey);
        const match = image.match(/\/tempBuild\/item\/(\d+)\.png/);
        if (match) {
            const idx = parseInt(match[1], 10) - 1;
            counts[idx] = (counts[idx] || 0) + 1;
        }
    }
    return counts;
}

/**
 * Summarize pending draft additions & deletions for Publish UI.
 */
export function countPendingChanges(
    draft: TileLayers,
    deleted: DeletedTileKeys
): { added: number; removed: number; total: number } {
    const addedLayer0 = Object.keys(draft.layer0 || {}).length;
    const addedLayer1Anchors = Object.values(draft.layer1 || {}).filter(
        (v) => !(typeof v === 'object' && v !== null && v.isSecondaryTile)
    ).length;
    const addedLayer2 = Object.keys(draft.layer2 || {}).length;

    const removedLayer0 = deleted.layer0.length;
    const removedLayer1 = deleted.layer1.length > 0 ? Math.max(1, deleted.layer1.length) : 0;
    const removedLayer2 = deleted.layer2.length;

    const added = addedLayer0 + addedLayer1Anchors + addedLayer2;
    const removed = removedLayer0 + removedLayer1 + removedLayer2;
    return { added, removed, total: added + removed };
}

export function sanitizeDeletedTileKeys(raw: unknown): DeletedTileKeys {
    if (!raw || typeof raw !== 'object') {
        return { layer0: [], layer1: [], layer2: [] };
    }
    const input = raw as Partial<Record<keyof DeletedTileKeys, unknown>>;
    const clean = (arr: unknown): string[] =>
        Array.isArray(arr) ? arr.filter((k): k is string => typeof k === 'string' && parseTileKey(k) !== null) : [];
    return {
        layer0: clean(input.layer0),
        layer1: clean(input.layer1),
        layer2: clean(input.layer2),
    };
}
