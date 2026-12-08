import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BUILD_ITEMS,
    BUILD_MAP_TILES,
    buildAssetGenerationPrompt,
    buildCollisionMapFromLayer1,
    countPendingChanges,
    countPlacedItemsByIndex,
    createItemTileEntries,
    getBrushCells,
    getEffectiveTileLayers,
    parseTileKey,
    resolveTargetKeysAt,
    sanitizeDeletedTileKeys,
    sanitizeGeneratedBuildAsset,
    sanitizeTileLayers,
} from './build-mode';
import { useBuildStore } from '@/stores/useBuildStore';

test('parseTileKey parses integer world coordinates and rejects malformed keys', () => {
    assert.deepEqual(parseTileKey('0,0'), { x: 0, y: 0 });
    assert.deepEqual(parseTileKey('-12,34'), { x: -12, y: 34 });
    assert.equal(parseTileKey('0'), null);
    assert.equal(parseTileKey('abc,1'), null);
    assert.equal(parseTileKey('1.5,2'), null);
});

test('sanitizeTileLayers strips malformed legacy records while keeping valid terrain, items, and AI asset URLs', () => {
    const item = createItemTileEntries(BUILD_ITEMS[0], 10, 20);
    const cleaned = sanitizeTileLayers({
        layer0: {
            '0': 'x',
            '0,0': { tileId: 'grass', type: 'terrain' },
            '1,2': '/tempBuild/map/1.png',
            '-3,4': '/api/assets/build-assets/map/map_123.png',
            'bad': '/tempBuild/map/2.png',
        },
        layer1: {
            ...item,
            '5,5': { type: 'object', assetId: 'broken' },
        },
        layer2: {
            '0,0': { type: 'object', assetId: 'test-object' },
            '2,3': 'https://ainspace.ainetwork.ai/api/assets/build-assets/item/x.png',
        },
    });

    assert.deepEqual(cleaned.layer0, {
        '1,2': '/tempBuild/map/1.png',
        '-3,4': '/api/assets/build-assets/map/map_123.png',
    });
    assert.equal(Object.keys(cleaned.layer1).length, BUILD_ITEMS[0].width * BUILD_ITEMS[0].height);
    assert.deepEqual(cleaned.layer2, {
        '2,3': 'https://ainspace.ainetwork.ai/api/assets/build-assets/item/x.png',
    });
});

test('getEffectiveTileLayers overlays drafts and removes deleted published keys', () => {
    const published = {
        layer0: { '0,0': '/tempBuild/map/1.png', '1,0': '/tempBuild/map/2.png' },
        layer1: createItemTileEntries(BUILD_ITEMS[3], 5, 5),
        layer2: {},
    };
    const draft = {
        layer0: { '2,0': '/tempBuild/map/3.png', '1,0': '/tempBuild/map/4.png' },
        layer1: {},
        layer2: {},
    };
    const deleted = {
        layer0: ['0,0'],
        layer1: resolveTargetKeysAt(published.layer1, '6,6'),
        layer2: [],
    };

    const effective = getEffectiveTileLayers(published, draft, deleted);
    assert.deepEqual(effective.layer0, {
        '1,0': '/tempBuild/map/4.png',
        '2,0': '/tempBuild/map/3.png',
    });
    assert.deepEqual(effective.layer1, {});
});

test('resolveTargetKeysAt resolves entire multi-tile footprint from any secondary tile', () => {
    const entries = createItemTileEntries(BUILD_ITEMS[0], 4, 8); // 5x3
    const keysFromSecondary = resolveTargetKeysAt(entries, '8,10');
    assert.equal(keysFromSecondary.length, 15);
    assert.ok(keysFromSecondary.includes('4,8'));
    assert.ok(keysFromSecondary.includes('8,10'));
    assert.deepEqual(resolveTargetKeysAt(entries, '99,99'), []);
});

test('buildCollisionMapFromLayer1 marks every occupied cell of placed structures', () => {
    const entries = createItemTileEntries(BUILD_ITEMS[4], -2, 3); // 3x5 pine tree
    const collision = buildCollisionMapFromLayer1(entries);
    assert.equal(Object.keys(collision).length, 15);
    assert.equal(collision['-2,3'], true);
    assert.equal(collision['0,7'], true);
    assert.equal(collision['1,7'], undefined);
});

test('getBrushCells, countPlacedItemsByIndex, and countPendingChanges compute accurate counts', () => {
    assert.equal(getBrushCells(0, 0, 1).length, 1);
    assert.equal(getBrushCells(0, 0, 2).length, 4);
    assert.equal(getBrushCells(0, 0, 3).length, 9);

    const layer1 = {
        ...createItemTileEntries(BUILD_ITEMS[0], 0, 0),
        ...createItemTileEntries(BUILD_ITEMS[0], 10, 0),
        ...createItemTileEntries(BUILD_ITEMS[3], 20, 0),
    };
    assert.deepEqual(countPlacedItemsByIndex(layer1), { 0: 2, 3: 1 });

    const pending = countPendingChanges(
        { layer0: { '1,1': BUILD_MAP_TILES[0].image }, layer1, layer2: {} },
        sanitizeDeletedTileKeys({ layer0: ['2,2', 'bad'], layer1: [], layer2: [] })
    );
    assert.deepEqual(pending, { added: 4, removed: 1, total: 5 });
});

test('buildAssetGenerationPrompt and sanitizeGeneratedBuildAsset validate AI asset metadata', () => {
    assert.ok(buildAssetGenerationPrompt('mossy stone road', 'map').includes('terrain tile'));
    assert.ok(buildAssetGenerationPrompt('ramen shop', 'item').includes('game object sprite'));

    const valid = sanitizeGeneratedBuildAsset({
        id: 'item_abc123',
        category: 'item',
        label: 'Ramen Shop',
        prompt: 'cozy ramen shop',
        model: 'qwen-image-2512',
        image: '/api/assets/build-assets/item/item_abc123.png',
        width: 5,
        height: 3,
        createdBy: '0x123',
        createdAt: 1700000000000,
    });
    assert.ok(valid);
    assert.equal(valid.width, 5);
    assert.equal(sanitizeGeneratedBuildAsset({ id: '../evil', category: 'item', image: 'javascript:alert(1)' }), null);
});

test('useBuildStore supports undo/redo, collision recomputation, and AI asset selection', () => {
    const store = useBuildStore.getState();
    store.resetBuildState();
    store.setPublishedTiles({ layer0: {}, layer1: {}, layer2: {} });

    store.pushHistory();
    store.setCustomTiles({
        layer0: { '3,4': '/tempBuild/map/1.png' },
        layer1: createItemTileEntries(BUILD_ITEMS[0], 10, 10),
        layer2: {},
    });
    assert.equal(useBuildStore.getState().isBlocked(12, 11), true);
    assert.equal(useBuildStore.getState().history.length, 1);

    useBuildStore.getState().undo();
    assert.equal(useBuildStore.getState().isBlocked(12, 11), false);
    assert.deepEqual(useBuildStore.getState().customTiles.layer0, {});
    assert.equal(useBuildStore.getState().future.length, 1);

    useBuildStore.getState().redo();
    assert.equal(useBuildStore.getState().isBlocked(12, 11), true);
    assert.equal(useBuildStore.getState().customTiles.layer0['3,4'], '/tempBuild/map/1.png');

    const aiAsset = {
        id: 'map_ai_1',
        category: 'map' as const,
        label: 'Sakura Path',
        prompt: 'sakura stone path',
        model: 'qwen-image-2512',
        image: '/api/assets/build-assets/map/map_ai_1.png',
        width: 1,
        height: 1,
        createdBy: 'tester',
        createdAt: Date.now(),
    };
    useBuildStore.getState().addGeneratedAsset(aiAsset);
    useBuildStore.getState().setSelectedCustomAssetId(aiAsset.id);
    assert.equal(useBuildStore.getState().selectedCustomAssetId, 'map_ai_1');
    assert.equal(useBuildStore.getState().selectedCategory, 'map');
    assert.equal(useBuildStore.getState().selectedMapTileIndex, null);

    useBuildStore.getState().resetBuildState();
});
