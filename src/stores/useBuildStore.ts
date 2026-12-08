import { create } from 'zustand';
import {
    buildCollisionMapFromLayer1,
    getEffectiveTileLayers,
    type BrushSize,
    type BuildCategory,
    type BuildTool,
    type DeletedTileKeys,
    type GeneratedBuildAsset,
} from '@/lib/build-mode';

// Helper function to load an image
function loadImagePromise(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

// Data structure for multi-tile items
export interface ItemTileData {
    image: string;
    width: number;  // in tiles
    height: number; // in tiles
    topLeftX: number; // original placement X coordinate
    topLeftY: number; // original placement Y coordinate
    isSecondaryTile?: boolean; // true for tiles that are not the top-left anchor
}

export type TileLayers = {
    layer0: { [key: string]: string };
    layer1: { [key: string]: string | ItemTileData };
    layer2: { [key: string]: string };
};

interface PublishStatus {
    type: 'success' | 'error';
    message: string;
}

interface BuildHistorySnapshot {
    customTiles: TileLayers;
    deletedTiles: DeletedTileKeys;
}

const MAX_HISTORY = 50;

function cloneTileLayers(tiles: TileLayers): TileLayers {
    return {
        layer0: { ...(tiles.layer0 || {}) },
        layer1: { ...(tiles.layer1 || {}) },
        layer2: { ...(tiles.layer2 || {}) },
    };
}

function cloneDeletedKeys(deleted: DeletedTileKeys): DeletedTileKeys {
    return {
        layer0: [...(deleted.layer0 || [])],
        layer1: [...(deleted.layer1 || [])],
        layer2: [...(deleted.layer2 || [])],
    };
}

function computeCollisionFromState(published: TileLayers, draft: TileLayers, deleted: DeletedTileKeys) {
    const effective = getEffectiveTileLayers(published, draft, deleted);
    return buildCollisionMapFromLayer1(effective.layer1);
}

interface BuildState {
    customTiles: TileLayers;
    publishedTiles: TileLayers;
    deletedTiles: DeletedTileKeys;
    selectedImage: string | null;
    buildMode: 'select' | 'paint';
    selectedCategory: BuildCategory;
    activeTool: BuildTool;
    selectedMapTileIndex: number | null;
    selectedItemIndex: number | null;
    selectedCustomAssetId: string | null;
    selectedSolidColor: string | null;
    generatedAssets: GeneratedBuildAsset[];
    availableImageModels: string[];
    brushSize: BrushSize;
    showGrid: boolean;
    isPublishing: boolean;
    publishStatus: PublishStatus | null;
    actionHint: string | null;
    showCollisionMap: boolean;
    collisionMap: { [key: string]: boolean };
    history: BuildHistorySnapshot[];
    future: BuildHistorySnapshot[];

    // Actions
    setCustomTiles: (tiles: TileLayers | ((prev: TileLayers) => TileLayers)) => void;
    setPublishedTiles: (tiles: TileLayers | ((prev: TileLayers) => TileLayers)) => void;
    setDeletedTiles: (deleted: DeletedTileKeys | ((prev: DeletedTileKeys) => DeletedTileKeys)) => void;
    setSelectedImage: (image: string | null) => void;
    setBuildMode: (mode: 'select' | 'paint') => void;
    setSelectedCategory: (category: BuildCategory) => void;
    setActiveTool: (tool: BuildTool) => void;
    setSelectedMapTileIndex: (index: number | null) => void;
    setSelectedItemIndex: (index: number | null) => void;
    setSelectedCustomAssetId: (assetId: string | null) => void;
    setSelectedSolidColor: (colorValue: string | null) => void;
    setGeneratedAssets: (assets: GeneratedBuildAsset[]) => void;
    addGeneratedAsset: (asset: GeneratedBuildAsset) => void;
    setAvailableImageModels: (models: string[]) => void;
    setBrushSize: (size: BrushSize) => void;
    setShowGrid: (show: boolean) => void;
    toggleGrid: () => void;
    setIsPublishing: (isPublishing: boolean) => void;
    setPublishStatus: (status: PublishStatus | null) => void;
    setActionHint: (hint: string | null) => void;
    setShowCollisionMap: (show: boolean) => void;
    toggleCollisionMap: () => void;
    setCollisionMap: (map: { [key: string]: boolean }) => void;
    recomputeCollisionMap: () => void;
    pushHistory: () => void;
    undo: () => void;
    redo: () => void;
    clearDrafts: () => void;
    clearHistory: () => void;
    updateCollisionMapFromImage: (imageSrc: string) => Promise<void>;
    isBlocked: (worldX: number, worldY: number) => boolean;
    clearPublishStatusAfterDelay: (delay: number) => void;
    resetBuildState: () => void;
    updateTileOnLayer: (layer: 0 | 1 | 2, key: string, value: string) => void;
    removeTileFromLayer: (layer: 0 | 1 | 2, key: string) => void;
}

export const useBuildStore = create<BuildState>((set, get) => ({
    customTiles: {
        layer0: {},
        layer1: {},
        layer2: {}
    },
    publishedTiles: {
        layer0: {},
        layer1: {},
        layer2: {}
    },
    deletedTiles: {
        layer0: [],
        layer1: [],
        layer2: []
    },
    selectedImage: null,
    buildMode: 'select',
    selectedCategory: 'item',
    activeTool: 'paint',
    selectedMapTileIndex: 0,
    selectedItemIndex: null,
    selectedCustomAssetId: null,
    selectedSolidColor: null,
    generatedAssets: [],
    availableImageModels: ['qwen-image-2512', 'qwen-image-2.1'],
    brushSize: 1,
    showGrid: true,
    isPublishing: false,
    publishStatus: null,
    actionHint: null,
    showCollisionMap: false,
    collisionMap: {},
    history: [],
    future: [],

    setCustomTiles: (tiles) =>
        set((state) => {
            const nextCustom = typeof tiles === 'function' ? tiles(state.customTiles) : tiles;
            return {
                customTiles: nextCustom,
                collisionMap: computeCollisionFromState(state.publishedTiles, nextCustom, state.deletedTiles),
            };
        }),

    setPublishedTiles: (tiles) =>
        set((state) => {
            const nextPublished = typeof tiles === 'function' ? tiles(state.publishedTiles) : tiles;
            return {
                publishedTiles: nextPublished,
                collisionMap: computeCollisionFromState(nextPublished, state.customTiles, state.deletedTiles),
            };
        }),

    setDeletedTiles: (deleted) =>
        set((state) => {
            const nextDeleted = typeof deleted === 'function' ? deleted(state.deletedTiles) : deleted;
            return {
                deletedTiles: nextDeleted,
                collisionMap: computeCollisionFromState(state.publishedTiles, state.customTiles, nextDeleted),
            };
        }),

    setSelectedImage: (image) => set({ selectedImage: image }),
    setBuildMode: (mode) => set({ buildMode: mode }),
    setSelectedCategory: (category) =>
        set((state) => {
            const currentCustom = state.generatedAssets.find((a) => a.id === state.selectedCustomAssetId);
            const keepCustom = currentCustom?.category === category ? state.selectedCustomAssetId : null;
            const keepSolid = category === 'map' ? state.selectedSolidColor : null;
            return {
                selectedCategory: category,
                activeTool: 'paint',
                selectedCustomAssetId: keepCustom,
                selectedSolidColor: keepSolid,
                selectedMapTileIndex:
                    category === 'map' && !keepCustom && !keepSolid && state.selectedMapTileIndex === null
                        ? 0
                        : state.selectedMapTileIndex,
                actionHint: null,
            };
        }),
    setActiveTool: (tool) => set({ activeTool: tool, actionHint: null }),
    setSelectedMapTileIndex: (index) =>
        set({
            selectedMapTileIndex: index,
            selectedCustomAssetId: null,
            selectedSolidColor: null,
            activeTool: 'paint',
            actionHint: null,
        }),
    setSelectedItemIndex: (index) =>
        set({
            selectedItemIndex: index,
            selectedCustomAssetId: null,
            selectedSolidColor: null,
            activeTool: 'paint',
            actionHint: null,
        }),
    setSelectedCustomAssetId: (assetId) =>
        set((state) => {
            if (!assetId) return { selectedCustomAssetId: null };
            const asset = state.generatedAssets.find((a) => a.id === assetId);
            return {
                selectedCustomAssetId: assetId,
                selectedCategory: asset ? asset.category : state.selectedCategory,
                selectedMapTileIndex: asset?.category === 'map' ? null : state.selectedMapTileIndex,
                selectedItemIndex: asset?.category === 'item' ? null : state.selectedItemIndex,
                selectedSolidColor: null,
                activeTool: 'paint',
                actionHint: null,
            };
        }),
    setSelectedSolidColor: (colorValue) =>
        set({
            selectedSolidColor: colorValue,
            selectedCategory: 'map',
            selectedMapTileIndex: colorValue ? null : 0,
            selectedCustomAssetId: null,
            activeTool: 'paint',
            actionHint: null,
        }),
    setGeneratedAssets: (assets) => set({ generatedAssets: assets }),
    addGeneratedAsset: (asset) =>
        set((state) => ({
            generatedAssets: [asset, ...state.generatedAssets.filter((a) => a.id !== asset.id)],
        })),
    setAvailableImageModels: (models) =>
        set((state) => ({
            availableImageModels: models.length > 0 ? models : state.availableImageModels,
        })),
    setBrushSize: (size) => set({ brushSize: size }),
    setShowGrid: (show) => set({ showGrid: show }),
    toggleGrid: () => set((state) => ({ showGrid: !state.showGrid })),
    setIsPublishing: (isPublishing) => set({ isPublishing }),
    setPublishStatus: (status) => set({ publishStatus: status }),
    setActionHint: (hint) => set({ actionHint: hint }),
    setShowCollisionMap: (show) => set({ showCollisionMap: show }),
    toggleCollisionMap: () => set((state) => ({ showCollisionMap: !state.showCollisionMap })),
    setCollisionMap: (map) => set({ collisionMap: map }),
    recomputeCollisionMap: () =>
        set((state) => ({
            collisionMap: computeCollisionFromState(state.publishedTiles, state.customTiles, state.deletedTiles),
        })),

    pushHistory: () =>
        set((state) => {
            const snapshot: BuildHistorySnapshot = {
                customTiles: cloneTileLayers(state.customTiles),
                deletedTiles: cloneDeletedKeys(state.deletedTiles),
            };
            const nextHistory = [...state.history, snapshot].slice(-MAX_HISTORY);
            return { history: nextHistory, future: [] };
        }),

    undo: () =>
        set((state) => {
            if (state.history.length === 0) return state;
            const previous = state.history[state.history.length - 1];
            const current: BuildHistorySnapshot = {
                customTiles: cloneTileLayers(state.customTiles),
                deletedTiles: cloneDeletedKeys(state.deletedTiles),
            };
            const nextHistory = state.history.slice(0, -1);
            const nextFuture = [current, ...state.future].slice(0, MAX_HISTORY);
            return {
                customTiles: previous.customTiles,
                deletedTiles: previous.deletedTiles,
                history: nextHistory,
                future: nextFuture,
                collisionMap: computeCollisionFromState(state.publishedTiles, previous.customTiles, previous.deletedTiles),
                actionHint: null,
            };
        }),

    redo: () =>
        set((state) => {
            if (state.future.length === 0) return state;
            const next = state.future[0];
            const current: BuildHistorySnapshot = {
                customTiles: cloneTileLayers(state.customTiles),
                deletedTiles: cloneDeletedKeys(state.deletedTiles),
            };
            const nextHistory = [...state.history, current].slice(-MAX_HISTORY);
            const nextFuture = state.future.slice(1);
            return {
                customTiles: next.customTiles,
                deletedTiles: next.deletedTiles,
                history: nextHistory,
                future: nextFuture,
                collisionMap: computeCollisionFromState(state.publishedTiles, next.customTiles, next.deletedTiles),
                actionHint: null,
            };
        }),

    clearDrafts: () =>
        set((state) => {
            const emptyCustom = { layer0: {}, layer1: {}, layer2: {} };
            const emptyDeleted = { layer0: [], layer1: [], layer2: [] };
            return {
                customTiles: emptyCustom,
                deletedTiles: emptyDeleted,
                history: [],
                future: [],
                collisionMap: computeCollisionFromState(state.publishedTiles, emptyCustom, emptyDeleted),
                actionHint: null,
            };
        }),

    clearHistory: () => set({ history: [], future: [] }),

    updateCollisionMapFromImage: async (imageSrc: string) => {
        // Legacy fallback retained for compatibility
        const layerName = imageSrc.includes('land_layer_1') ? 'land_layer_1' : 'land_layer_0';

        const TILE_CONFIG = {
            tileSize: 840,
            tilesPerSide: 5,
            gameTilesPerImageTile: 21
        };

        const newCollisionMap: { [key: string]: boolean } = {};

        for (let row = 0; row < TILE_CONFIG.tilesPerSide; row++) {
            for (let col = 0; col < TILE_CONFIG.tilesPerSide; col++) {
                try {
                    const img = await loadImagePromise(`/map/tiles/${layerName}/tile_${row}_${col}.webp`);
                    const canvas = document.createElement('canvas');
                    canvas.width = TILE_CONFIG.tileSize;
                    canvas.height = TILE_CONFIG.tileSize;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) continue;

                    ctx.drawImage(img, 0, 0);
                    const imageData = ctx.getImageData(0, 0, TILE_CONFIG.tileSize, TILE_CONFIG.tileSize);
                    const data = imageData.data;
                    const gameTilePixelSize = TILE_CONFIG.tileSize / TILE_CONFIG.gameTilesPerImageTile;

                    for (let localY = 0; localY < TILE_CONFIG.gameTilesPerImageTile; localY++) {
                        for (let localX = 0; localX < TILE_CONFIG.gameTilesPerImageTile; localX++) {
                            const worldX = col * TILE_CONFIG.gameTilesPerImageTile + localX;
                            const worldY = row * TILE_CONFIG.gameTilesPerImageTile + localY;
                            const startX = Math.floor(localX * gameTilePixelSize);
                            const startY = Math.floor(localY * gameTilePixelSize);
                            const endX = Math.floor((localX + 1) * gameTilePixelSize);
                            const endY = Math.floor((localY + 1) * gameTilePixelSize);

                            let opaquePixelCount = 0;
                            let totalPixelCount = 0;

                            for (let py = startY; py < endY; py++) {
                                for (let px = startX; px < endX; px++) {
                                    const index = (py * TILE_CONFIG.tileSize + px) * 4;
                                    const alpha = data[index + 3];
                                    totalPixelCount++;
                                    if (alpha > 50) {
                                        opaquePixelCount++;
                                    }
                                }
                            }

                            if (totalPixelCount > 0 && opaquePixelCount / totalPixelCount >= 0.5) {
                                newCollisionMap[`${worldX},${worldY}`] = true;
                            }
                        }
                    }
                } catch (error) {
                    console.error(`Failed to load tile for collision: ${layerName}/tile_${row}_${col}.webp`, error);
                }
            }
        }

        set({ collisionMap: newCollisionMap });
    },

    isBlocked: (worldX: number, worldY: number) => {
        const state = get();
        return state.collisionMap[`${worldX},${worldY}`] === true;
    },

    clearPublishStatusAfterDelay: (delay) => {
        setTimeout(() => {
            set({ publishStatus: null });
        }, delay);
    },

    resetBuildState: () =>
        set((state) => {
            const emptyCustom = { layer0: {}, layer1: {}, layer2: {} };
            const emptyDeleted = { layer0: [], layer1: [], layer2: [] };
            return {
                customTiles: emptyCustom,
                deletedTiles: emptyDeleted,
                selectedImage: null,
                buildMode: 'select',
                history: [],
                future: [],
                actionHint: null,
                collisionMap: computeCollisionFromState(state.publishedTiles, emptyCustom, emptyDeleted),
            };
        }),

    updateTileOnLayer: (layer, key, value) =>
        set((state) => {
            const nextCustom = {
                ...state.customTiles,
                [`layer${layer}`]: {
                    ...state.customTiles[`layer${layer}`],
                    [key]: value
                }
            };
            return {
                customTiles: nextCustom,
                collisionMap: computeCollisionFromState(state.publishedTiles, nextCustom, state.deletedTiles),
            };
        }),

    removeTileFromLayer: (layer, key) =>
        set((state) => {
            const layerKey = `layer${layer}` as keyof TileLayers;
            const newLayer = { ...state.customTiles[layerKey] };
            delete newLayer[key];
            const nextCustom = {
                ...state.customTiles,
                [layerKey]: newLayer
            };
            return {
                customTiles: nextCustom,
                collisionMap: computeCollisionFromState(state.publishedTiles, nextCustom, state.deletedTiles),
            };
        })
}));
