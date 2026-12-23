'use client';

import React, { useEffect, useMemo, useCallback, useState } from 'react';
import { bffAuthFetch } from '@/lib/backend/bff-fetch';
import {
    Eraser,
    Grid3X3,
    Hammer,
    Paintbrush,
    Redo2,
    RotateCcw,
    Sparkles,
    Trash2,
    Undo2,
    Upload,
    Loader2,
    X,
} from 'lucide-react';
import BaseTabContent from './BaseTabContent';
import TileMap from '@/components/TileMap';
import PlayerJoystick from '@/components/controls/PlayerJoystick';
import { cn } from '@/lib/utils';
import { DIRECTION, TILE_SIZE } from '@/constants/game';
import {
    useAgentStore,
    useBuildStore,
    useGameStateStore,
    useUIStore,
    useUserStore,
    type TileLayers,
} from '@/stores';
import { useGameState } from '@/hooks/useGameState';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { useVillageStore } from '@/stores/useVillageStore';
import {
    BUILD_ITEMS,
    BUILD_MAP_TILES,
    ITEM_SIZE_PRESETS,
    SOLID_COLOR_TILES,
    colorTileHex,
    countPendingChanges,
    countPlacedItemsByIndex,
    getEffectiveTileLayers,
    toColorTileValue,
    type BrushSize,
} from '@/lib/build-mode';

interface BuildTabProps {
    isActive: boolean;
    isDarkMode?: boolean;
    publishedTiles: TileLayers;
    customTiles: TileLayers;
    setCustomTiles: (tiles: TileLayers | ((prev: TileLayers) => TileLayers)) => void;
    setPublishedTiles: (tiles: TileLayers | ((prev: TileLayers) => TileLayers)) => void;
    isPublishing: boolean;
    publishStatus: {
        type: 'success' | 'error';
        message: string;
    } | null;
    userId: string | null;
    onPublishTiles: () => void;
    isPositionValid?: (x: number, y: number) => boolean;
    onBuildTileClick?: (worldX: number, worldY: number) => void;
    onBuildEraseAt?: (worldX: number, worldY: number) => void;
    onBuildStrokeStart?: () => void;
}

const BRUSH_SIZES: BrushSize[] = [1, 2, 3];

export default function TempBuildTab({
    isActive,
    isDarkMode = false,
    publishedTiles,
    customTiles,
    isPublishing,
    publishStatus,
    userId,
    onPublishTiles,
    isPositionValid,
    onBuildTileClick,
    onBuildEraseAt,
    onBuildStrokeStart,
}: BuildTabProps) {
    const { isDesktop } = useIsDesktop();
    const isLoggedIn = useUserStore((s) => s.isLoggedIn());
    const setWalletModalOpen = useUIStore((s) => s.setWalletModalOpen);
    const agents = useAgentStore((s) => s.agents);
    const currentVillageName = useVillageStore((s) => s.currentVillage?.name);
    const villageIsCollisionAt = useVillageStore((s) => s.isCollisionAt);

    const {
        deletedTiles,
        selectedCategory,
        activeTool,
        selectedMapTileIndex,
        selectedItemIndex,
        selectedCustomAssetId,
        selectedSolidColor,
        generatedAssets,
        availableImageModels,
        brushSize,
        showGrid,
        actionHint,
        collisionMap,
        history,
        future,
        setSelectedCategory,
        setActiveTool,
        setSelectedMapTileIndex,
        setSelectedItemIndex,
        setSelectedCustomAssetId,
        setSelectedSolidColor,
        setGeneratedAssets,
        addGeneratedAsset,
        setBrushSize,
        toggleGrid,
        setShowCollisionMap,
        setActionHint,
        isBlocked,
        undo,
        redo,
        clearDrafts,
    } = useBuildStore();

    const [genPrompt, setGenPrompt] = useState('');
    const [genModel, setGenModel] = useState<string>('');
    const [genSizeIdx, setGenSizeIdx] = useState<number>(1); // default 3x4
    const [genTransparentBg, setGenTransparentBg] = useState<boolean>(true);
    const [customHexColor, setCustomHexColor] = useState<string>('#0284C7');
    const [isGenerating, setIsGenerating] = useState(false);
    const [genError, setGenError] = useState<string | null>(null);

    useEffect(() => {
        setGenTransparentBg(selectedCategory === 'item');
    }, [selectedCategory]);

    const effectiveModel = genModel && availableImageModels.includes(genModel)
        ? genModel
        : (availableImageModels[0] || 'qwen-image-2512');

    const { mapData, playerPosition, movePlayer, isAutonomous, worldPosition } = useGameState();
    const { playerDirection, isPlayerMoving, setIsPlayerMoving, lastMoveTime } = useGameStateStore();

    const effectiveTiles = useMemo(
        () => getEffectiveTileLayers(publishedTiles, customTiles, deletedTiles),
        [publishedTiles, customTiles, deletedTiles]
    );

    const placedItemCounts = useMemo(
        () => countPlacedItemsByIndex(effectiveTiles.layer1),
        [effectiveTiles.layer1]
    );

    const pendingChanges = useMemo(
        () => countPendingChanges(customTiles, deletedTiles),
        [customTiles, deletedTiles]
    );

    const categoryGeneratedAssets = useMemo(
        () => generatedAssets.filter((asset) => asset.category === selectedCategory),
        [generatedAssets, selectedCategory]
    );

    const selectedCustomAsset = useMemo(
        () => (selectedCustomAssetId ? generatedAssets.find((a) => a.id === selectedCustomAssetId) ?? null : null),
        [selectedCustomAssetId, generatedAssets]
    );

    const selectedMapTile = selectedSolidColor
        ? { image: selectedSolidColor, label: selectedSolidColor.slice(6) }
        : selectedCustomAsset?.category === 'map'
            ? selectedCustomAsset
            : (selectedMapTileIndex !== null ? BUILD_MAP_TILES[selectedMapTileIndex] ?? null : null);
    const selectedItem = selectedCustomAsset?.category === 'item'
        ? selectedCustomAsset
        : (selectedItemIndex !== null ? BUILD_ITEMS[selectedItemIndex] ?? null : null);

    const selectedDimensions = useMemo(() => {
        if (activeTool !== 'paint') return null;
        if (selectedCategory === 'map') {
            return selectedMapTile ? { width: brushSize, height: brushSize } : null;
        }
        return selectedItem ? { width: selectedItem.width, height: selectedItem.height } : null;
    }, [activeTool, selectedCategory, selectedMapTile, brushSize, selectedItem]);

    const previewImage = useMemo(() => {
        if (activeTool !== 'paint') return null;
        return selectedCategory === 'map' ? (selectedMapTile?.image ?? null) : (selectedItem?.image ?? null);
    }, [activeTool, selectedCategory, selectedMapTile, selectedItem]);

    const handleMobileMove = useCallback(
        (direction: DIRECTION) => {
            if (isAutonomous) return;

            let newX = worldPosition.x;
            let newY = worldPosition.y;
            switch (direction) {
                case DIRECTION.UP:
                    newY -= 1;
                    break;
                case DIRECTION.DOWN:
                    newY += 1;
                    break;
                case DIRECTION.LEFT:
                    newX -= 1;
                    break;
                case DIRECTION.RIGHT:
                    newX += 1;
                    break;
                case DIRECTION.STOP:
                default:
                    break;
            }

            if (villageIsCollisionAt(newX, newY) || isBlocked(newX, newY)) {
                return;
            }

            movePlayer(direction);
        },
        [isAutonomous, worldPosition.x, worldPosition.y, villageIsCollisionAt, isBlocked, movePlayer]
    );

    useEffect(() => {
        if (isActive) {
            setShowCollisionMap(true);
            window.dispatchEvent(new Event('resize'));
        } else {
            setShowCollisionMap(false);
        }
    }, [isActive, setShowCollisionMap]);

    useEffect(() => {
        if (!isPlayerMoving) return;
        const timer = setTimeout(() => {
            setIsPlayerMoving(false);
        }, 800);
        return () => clearTimeout(timer);
    }, [isPlayerMoving, lastMoveTime, setIsPlayerMoving]);

    const handlePublishClick = () => {
        if (!isLoggedIn) {
            setActionHint('Please log in to publish your build changes.');
            setWalletModalOpen(true);
            return;
        }
        onPublishTiles();
    };

    const handleMapTileSelect = (index: number) => {
        setSelectedCategory('map');
        setSelectedMapTileIndex(index);
    };

    const handleItemSelect = (index: number) => {
        setSelectedCategory('item');
        setSelectedItemIndex(index === selectedItemIndex && !selectedCustomAssetId && activeTool === 'paint' ? null : index);
    };

    const handleGenerateAsset = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = genPrompt.trim();
        if (trimmed.length < 2) {
            setGenError('Describe the terrain or building to generate.');
            return;
        }

        setIsGenerating(true);
        setGenError(null);
        setActionHint(null);

        try {
            const sizePreset = ITEM_SIZE_PRESETS[genSizeIdx] || ITEM_SIZE_PRESETS[1];
            const response = await bffAuthFetch('/api/build-assets', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    prompt: trimmed,
                    category: selectedCategory,
                    transparentBg: genTransparentBg,
                    model: effectiveModel,
                    width: selectedCategory === 'map' ? 1 : sizePreset.width,
                    height: selectedCategory === 'map' ? 1 : sizePreset.height,
                    userId: userId || 'anonymous',
                }),
            });

            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.success || !data.asset) {
                throw new Error(data.error || `Generation failed (HTTP ${response.status})`);
            }

            if (Array.isArray(data.assets)) {
                setGeneratedAssets(data.assets);
            } else {
                addGeneratedAsset(data.asset);
            }
            setSelectedCustomAssetId(data.asset.id);
            setGenPrompt('');
        } catch (error) {
            setGenError(error instanceof Error ? error.message : 'Failed to generate asset');
        } finally {
            setIsGenerating(false);
        }
    };

    const handleDeleteGeneratedAsset = async (assetId: string, e: React.MouseEvent) => {
        e.stopPropagation();
        try {
            const res = await bffAuthFetch(`/api/build-assets?id=${encodeURIComponent(assetId)}&userId=${encodeURIComponent(userId || '')}`, {
                method: 'DELETE',
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && Array.isArray(data.assets)) {
                setGeneratedAssets(data.assets);
            } else {
                setGenError(data.error || 'Failed to delete asset');
                return;
            }
            if (selectedCustomAssetId === assetId) {
                setSelectedCustomAssetId(null);
            }
        } catch {
            // Keep UI responsive even if delete fails transiently
        }
    };

    const totalPublishedCount = useMemo(() => {
        const l0 = Object.keys(publishedTiles.layer0 || {}).length;
        const l1 = Object.values(publishedTiles.layer1 || {}).filter(
            (v) => !(typeof v === 'object' && v !== null && v.isSecondaryTile)
        ).length;
        const l2 = Object.keys(publishedTiles.layer2 || {}).length;
        return l0 + l1 + l2;
    }, [publishedTiles]);

    return (
        <BaseTabContent isActive={isActive} withPadding={false}>
            <div
                className={cn(
                    'flex h-full w-full flex-col overflow-hidden',
                    isDarkMode ? 'bg-[#2F333B] text-white' : 'bg-[#F8F9FA] text-[#2F333B]'
                )}
            >
                {/* Mobile Only: Embedded Interactive Map Preview */}
                {!isDesktop && (
                    <div
                        className="relative w-full shrink-0 border-b border-black/10"
                        style={{ height: '40vh', minHeight: '220px', maxHeight: '340px' }}
                    >
                        <TileMap
                            mapData={mapData}
                            tileSize={TILE_SIZE}
                            playerPosition={playerPosition}
                            agents={agents}
                            customTiles={effectiveTiles}
                            draftTiles={customTiles}
                            layerVisibility={{ 0: true, 1: true, 2: true }}
                            buildMode="paint"
                            buildTool={activeTool}
                            buildCategory={selectedCategory}
                            buildPreviewImage={previewImage}
                            showGrid={showGrid}
                            checkPlaceAllowedMaps={false}
                            onTileClick={onBuildTileClick}
                            onRightClickTile={onBuildEraseAt}
                            onBuildStrokeStart={onBuildStrokeStart}
                            playerDirection={playerDirection}
                            playerIsMoving={isPlayerMoving}
                            collisionMap={collisionMap}
                            selectedItemDimensions={selectedDimensions}
                            isPositionValid={isPositionValid}
                            enableZoom={true}
                            zoomControls="buttons"
                            hideCoordinates={true}
                        />
                        <div className="pointer-events-auto absolute bottom-3 left-3 z-20">
                            <PlayerJoystick
                                onMove={handleMobileMove}
                                disabled={isAutonomous}
                                baseColor="#00000050"
                                stickColor="#FFF"
                                size={96}
                            />
                        </div>
                    </div>
                )}

                {/* Desktop Header */}
                {isDesktop && (
                    <div className="shrink-0 border-b border-white/10 px-5 pt-4 pb-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#7F4FE8]/25 text-[#C0A9F1]">
                                    <Hammer className="h-4 w-4" />
                                </div>
                                <div>
                                    <h2 className="text-base font-bold text-white">Build Mode</h2>
                                    <p className="text-xs text-[#A0AAB5]">
                                        {currentVillageName || 'World'} · [{worldPosition.x}, {worldPosition.y}]
                                    </p>
                                </div>
                            </div>
                            <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-[#CAD0D7]">
                                {totalPublishedCount} live
                            </span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#A0AAB5]">
                            Click or drag on the map to paint terrain & place buildings. Right-click to erase.
                        </p>
                    </div>
                )}

                {/* Controls Area */}
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
                    {/* Primary Tool Bar: Paint / Erase / Undo / Redo / Grid / Discard */}
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div
                            className={cn(
                                'inline-flex rounded-lg p-1',
                                isDarkMode ? 'bg-[#23262D]' : 'bg-white border border-[#DEE2E6]'
                            )}
                        >
                            <button
                                type="button"
                                data-testid="build-tool-paint"
                                onClick={() => setActiveTool('paint')}
                                className={cn(
                                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                                    activeTool === 'paint'
                                        ? 'bg-[#7F4FE8] text-white shadow-sm'
                                        : isDarkMode
                                            ? 'text-[#A0AAB5] hover:text-white'
                                            : 'text-[#606B77] hover:text-[#2F333B]'
                                )}
                            >
                                <Paintbrush className="h-3.5 w-3.5" />
                                Paint
                            </button>
                            <button
                                type="button"
                                data-testid="build-tool-erase"
                                onClick={() => setActiveTool('erase')}
                                className={cn(
                                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                                    activeTool === 'erase'
                                        ? 'bg-red-500 text-white shadow-sm'
                                        : isDarkMode
                                            ? 'text-[#A0AAB5] hover:text-white'
                                            : 'text-[#606B77] hover:text-[#2F333B]'
                                )}
                            >
                                <Eraser className="h-3.5 w-3.5" />
                                Erase
                            </button>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                data-testid="build-undo"
                                onClick={undo}
                                disabled={history.length === 0}
                                title="Undo (Ctrl+Z)"
                                aria-label="Undo"
                                className={cn(
                                    'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
                                    isDarkMode
                                        ? 'border-white/15 bg-[#3A3F49] text-white hover:bg-[#474D59]'
                                        : 'border-[#DEE2E6] bg-white text-[#2F333B] hover:bg-gray-100'
                                )}
                            >
                                <Undo2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                                type="button"
                                data-testid="build-redo"
                                onClick={redo}
                                disabled={future.length === 0}
                                title="Redo (Ctrl+Shift+Z)"
                                aria-label="Redo"
                                className={cn(
                                    'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
                                    isDarkMode
                                        ? 'border-white/15 bg-[#3A3F49] text-white hover:bg-[#474D59]'
                                        : 'border-[#DEE2E6] bg-white text-[#2F333B] hover:bg-gray-100'
                                )}
                            >
                                <Redo2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                                type="button"
                                data-testid="build-toggle-grid"
                                onClick={toggleGrid}
                                title="Toggle Tile Grid"
                                aria-label="Toggle Tile Grid"
                                className={cn(
                                    'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer',
                                    showGrid
                                        ? 'border-[#9F7AEA] bg-[#7F4FE8]/25 text-[#C0A9F1]'
                                        : isDarkMode
                                            ? 'border-white/15 bg-[#3A3F49] text-[#A0AAB5] hover:text-white'
                                            : 'border-[#DEE2E6] bg-white text-[#606B77] hover:bg-gray-100'
                                )}
                            >
                                <Grid3X3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                                type="button"
                                data-testid="build-discard"
                                onClick={clearDrafts}
                                disabled={pendingChanges.total === 0}
                                title="Discard Unpublished Drafts"
                                aria-label="Discard Drafts"
                                className={cn(
                                    'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
                                    isDarkMode
                                        ? 'border-white/15 bg-[#3A3F49] text-red-300 hover:bg-red-500/20'
                                        : 'border-[#DEE2E6] bg-white text-red-600 hover:bg-red-50'
                                )}
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    </div>

                    {/* Category Tabs: Map & Item */}
                    <div
                        className={cn(
                            'mb-3 grid grid-cols-2 rounded-lg p-1',
                            isDarkMode ? 'bg-[#23262D]' : 'bg-[#E9ECEF]'
                        )}
                    >
                        <button
                            type="button"
                            data-testid="build-tab-map"
                            onClick={() => setSelectedCategory('map')}
                            className={cn(
                                'rounded-md py-2 text-xs font-bold transition-all cursor-pointer',
                                selectedCategory === 'map'
                                    ? isDarkMode
                                        ? 'bg-[#3A3F49] text-white shadow-sm'
                                        : 'bg-white text-[#2F333B] shadow-sm'
                                    : isDarkMode
                                        ? 'text-[#A0AAB5] hover:text-white'
                                        : 'text-[#606B77] hover:text-[#2F333B]'
                            )}
                        >
                            Map Terrain
                        </button>
                        <button
                            type="button"
                            data-testid="build-tab-item"
                            onClick={() => setSelectedCategory('item')}
                            className={cn(
                                'rounded-md py-2 text-xs font-bold transition-all cursor-pointer',
                                selectedCategory === 'item'
                                    ? isDarkMode
                                        ? 'bg-[#3A3F49] text-white shadow-sm'
                                        : 'bg-white text-[#2F333B] shadow-sm'
                                    : isDarkMode
                                        ? 'text-[#A0AAB5] hover:text-white'
                                        : 'text-[#606B77] hover:text-[#2F333B]'
                            )}
                        >
                            Buildings & Trees
                        </button>
                    </div>

                    {/* AI Asset Generator (powered by ainize.ai/models) */}
                    <form
                        onSubmit={handleGenerateAsset}
                        data-testid="build-ai-generator"
                        className={cn(
                            'mb-3 rounded-xl border p-3',
                            isDarkMode
                                ? 'border-[#9F7AEA]/30 bg-[#262A31]'
                                : 'border-[#D8CCFA] bg-white'
                        )}
                    >
                        <div className="mb-2 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                                <Sparkles className="h-3.5 w-3.5 text-[#C0A9F1]" />
                                <span className="text-xs font-bold">
                                    AI Asset Generator
                                </span>
                            </div>
                            <a
                                href="https://ainize.ai/models"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[10px] font-semibold text-[#C0A9F1] hover:underline"
                            >
                                ainize.ai/models
                            </a>
                        </div>

                        <div className="flex gap-1.5">
                            <input
                                type="text"
                                value={genPrompt}
                                onChange={(e) => setGenPrompt(e.target.value)}
                                disabled={isGenerating}
                                maxLength={300}
                                data-testid="build-ai-prompt"
                                placeholder={
                                    selectedCategory === 'map'
                                        ? 'e.g. cherry blossom cobblestone path'
                                        : 'e.g. cozy cyberpunk ramen shop'
                                }
                                className={cn(
                                    'min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none transition-colors',
                                    isDarkMode
                                        ? 'border-white/15 bg-[#1E2127] text-white placeholder:text-[#7D8793] focus:border-[#9F7AEA]'
                                        : 'border-[#DEE2E6] bg-[#F8F9FA] text-[#2F333B] placeholder:text-[#8B95A1] focus:border-[#7F4FE8]'
                                )}
                            />
                            <button
                                type="submit"
                                disabled={isGenerating || genPrompt.trim().length < 2}
                                data-testid="build-ai-generate-btn"
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#7F4FE8] px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-[#6E3FD6] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                            >
                                {isGenerating ? (
                                    <>
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        Gen…
                                    </>
                                ) : (
                                    <>
                                        <Sparkles className="h-3.5 w-3.5" />
                                        Create
                                    </>
                                )}
                            </button>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                            <label className="flex items-center gap-1.5 text-[11px]">
                                <span className={isDarkMode ? 'text-[#A0AAB5]' : 'text-[#606B77]'}>Model:</span>
                                <select
                                    value={effectiveModel}
                                    onChange={(e) => setGenModel(e.target.value)}
                                    disabled={isGenerating}
                                    data-testid="build-ai-model-select"
                                    className={cn(
                                        'rounded-md border px-2 py-0.5 text-[11px] font-medium outline-none',
                                        isDarkMode
                                            ? 'border-white/15 bg-[#1E2127] text-white'
                                            : 'border-[#DEE2E6] bg-[#F8F9FA] text-[#2F333B]'
                                    )}
                                >
                                    {availableImageModels.map((modelId) => (
                                        <option key={modelId} value={modelId}>
                                            {modelId}
                                        </option>
                                    ))}
                                </select>
                            </label>

                            {selectedCategory === 'item' && (
                                <div className="flex items-center gap-1">
                                    <span className={cn('text-[11px]', isDarkMode ? 'text-[#A0AAB5]' : 'text-[#606B77]')}>
                                        Size:
                                    </span>
                                    {ITEM_SIZE_PRESETS.map((preset, idx) => (
                                        <button
                                            key={preset.label}
                                            type="button"
                                            onClick={() => setGenSizeIdx(idx)}
                                            className={cn(
                                                'rounded px-1.5 py-0.5 text-[10px] font-bold transition-colors cursor-pointer',
                                                genSizeIdx === idx
                                                    ? 'bg-[#7F4FE8] text-white'
                                                    : isDarkMode
                                                        ? 'bg-[#3A3F49] text-[#CAD0D7] hover:bg-[#474D59]'
                                                        : 'bg-[#E9ECEF] text-[#495057] hover:bg-gray-200'
                                            )}
                                        >
                                            {preset.label}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={genTransparentBg}
                                    onChange={(e) => setGenTransparentBg(e.target.checked)}
                                    disabled={isGenerating}
                                    data-testid="build-ai-transparent-bg"
                                    className="h-3.5 w-3.5 accent-[#7F4FE8] cursor-pointer"
                                />
                                <span className={isDarkMode ? 'text-[#CAD0D7]' : 'text-[#495057]'}>
                                    Transparent BG (auto-cutout)
                                </span>
                            </label>
                            <span className={cn('text-[10px]', isDarkMode ? 'text-[#8D97A3]' : 'text-[#868E96]')}>
                                {genTransparentBg ? 'Floating sprite' : 'Seamless full tile'}
                            </span>
                        </div>

                        {genError && (
                            <p data-testid="build-ai-error" className="mt-2 text-[11px] text-red-400">
                                {genError}
                            </p>
                        )}
                    </form>

                    {/* Map Terrain Palette */}
                    {selectedCategory === 'map' && (
                        <div className="space-y-3">
                            {/* Brush Size Selector */}
                            <div className="flex items-center justify-between">
                                <span className={cn('text-xs font-semibold', isDarkMode ? 'text-[#CAD0D7]' : 'text-[#606B77]')}>
                                    Brush Size
                                </span>
                                <div className="flex items-center gap-1.5">
                                    {BRUSH_SIZES.map((size) => (
                                        <button
                                            key={size}
                                            type="button"
                                            data-testid={`build-brush-${size}`}
                                            onClick={() => setBrushSize(size)}
                                            className={cn(
                                                'rounded-md px-2.5 py-1 text-xs font-bold transition-colors cursor-pointer',
                                                brushSize === size
                                                    ? 'bg-[#7F4FE8] text-white'
                                                    : isDarkMode
                                                        ? 'bg-[#3A3F49] text-[#CAD0D7] hover:bg-[#474D59]'
                                                        : 'bg-white border border-[#DEE2E6] text-[#606B77] hover:bg-gray-100'
                                            )}
                                        >
                                            {size}×{size}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Pure Seamless Ocean & Solid Color Tiles */}
                            <div
                                className={cn(
                                    'rounded-xl border p-2.5',
                                    isDarkMode ? 'border-white/10 bg-[#262A31]' : 'border-[#DEE2E6] bg-white'
                                )}
                            >
                                <div className="mb-2 flex items-center justify-between gap-2">
                                    <span className={cn('text-[11px] font-semibold', isDarkMode ? 'text-[#CAD0D7]' : 'text-[#495057]')}>
                                        Pure Sea &amp; Solid Colors (Seamless)
                                    </span>
                                    <label className="inline-flex items-center gap-1.5 text-[10px] cursor-pointer">
                                        <span className={isDarkMode ? 'text-[#A0AAB5]' : 'text-[#606B77]'}>Custom:</span>
                                        <input
                                            type="color"
                                            value={selectedSolidColor ? (colorTileHex(selectedSolidColor) ?? customHexColor) : customHexColor}
                                            onChange={(e) => {
                                                const hex = e.target.value;
                                                setCustomHexColor(hex);
                                                const val = toColorTileValue(hex);
                                                if (val) setSelectedSolidColor(val);
                                            }}
                                            data-testid="build-solid-color-picker"
                                            className="h-5 w-7 cursor-pointer rounded border border-white/20 bg-transparent p-0"
                                        />
                                    </label>
                                </div>
                                <div className="grid grid-cols-4 gap-1.5">
                                    {SOLID_COLOR_TILES.map((swatch) => {
                                        const isSelected = activeTool === 'paint' && selectedSolidColor === swatch.value;
                                        return (
                                            <button
                                                key={swatch.id}
                                                type="button"
                                                data-testid={`build-solid-${swatch.id}`}
                                                onClick={() => setSelectedSolidColor(swatch.value)}
                                                className={cn(
                                                    'flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left transition-all cursor-pointer',
                                                    isSelected
                                                        ? 'border-[#9F7AEA] bg-[#7F4FE8]/25 text-white'
                                                        : isDarkMode
                                                            ? 'border-white/10 bg-[#3A3F49] text-[#CAD0D7] hover:border-white/30'
                                                            : 'border-[#DEE2E6] bg-[#F8F9FA] text-[#495057] hover:border-[#9F7AEA]/60'
                                                )}
                                            >
                                                <span
                                                    className="h-4 w-4 shrink-0 rounded border border-black/20"
                                                    style={{ backgroundColor: swatch.hex }}
                                                />
                                                <span className="truncate text-[10px] font-semibold">{swatch.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* AI Generated Terrain Tiles */}
                            {categoryGeneratedAssets.length > 0 && (
                                <div>
                                    <p className={cn('mb-1.5 text-[11px] font-semibold uppercase tracking-wider', isDarkMode ? 'text-[#C0A9F1]' : 'text-[#7F4FE8]')}>
                                        AI Generated Terrain
                                    </p>
                                    <div className="grid grid-cols-3 gap-2.5">
                                        {categoryGeneratedAssets.map((asset) => {
                                            const isSelected = activeTool === 'paint' && selectedCustomAssetId === asset.id;
                                            return (
                                                <div
                                                    key={asset.id}
                                                    role="button"
                                                    tabIndex={0}
                                                    data-testid={`build-ai-asset-${asset.id}`}
                                                    title={`${asset.prompt} (${asset.model})`}
                                                    onClick={() => setSelectedCustomAssetId(asset.id)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.preventDefault();
                                                            setSelectedCustomAssetId(asset.id);
                                                        }
                                                    }}
                                                    className={cn(
                                                        'group relative flex flex-col items-center gap-1.5 rounded-xl border-2 p-2.5 transition-all cursor-pointer',
                                                        isSelected
                                                            ? 'border-[#9F7AEA] bg-[#7F4FE8]/20 shadow-sm'
                                                            : isDarkMode
                                                                ? 'border-white/10 bg-[#3A3F49] hover:border-white/30'
                                                                : 'border-[#DEE2E6] bg-white hover:border-[#9F7AEA]/60'
                                                    )}
                                                >
                                                    <span className="absolute top-1.5 left-1.5 rounded bg-[#7F4FE8] px-1 py-0.5 text-[9px] font-bold text-white">
                                                        AI
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => handleDeleteGeneratedAsset(asset.id, e)}
                                                        title="Remove from palette"
                                                        aria-label={`Delete ${asset.label}`}
                                                        className="absolute top-1 right-1 hidden h-4 w-4 items-center justify-center rounded-full bg-black/60 text-white hover:bg-red-500 group-hover:flex cursor-pointer"
                                                    >
                                                        <X className="h-2.5 w-2.5" />
                                                    </button>
                                                    <div className="mt-2 h-14 w-14 overflow-hidden rounded-lg border border-black/15">
                                                        <img
                                                            src={asset.image}
                                                            alt={asset.label}
                                                            draggable={false}
                                                            className="h-full w-full object-cover"
                                                            style={{ imageRendering: 'pixelated' }}
                                                        />
                                                    </div>
                                                    <span className="w-full truncate text-center text-[11px] font-semibold">
                                                        {asset.label}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Built-in Terrain Tiles Grid */}
                            <div className="grid grid-cols-3 gap-2.5">
                                {BUILD_MAP_TILES.map((tile) => {
                                    const isSelected = activeTool === 'paint' && !selectedCustomAssetId && !selectedSolidColor && selectedMapTileIndex === tile.index;
                                    return (
                                        <button
                                            key={tile.id}
                                            type="button"
                                            data-testid={`build-map-tile-${tile.index}`}
                                            onClick={() => handleMapTileSelect(tile.index)}
                                            className={cn(
                                                'group flex flex-col items-center gap-1.5 rounded-xl border-2 p-2.5 transition-all cursor-pointer',
                                                isSelected
                                                    ? 'border-[#9F7AEA] bg-[#7F4FE8]/20 shadow-sm'
                                                    : isDarkMode
                                                        ? 'border-white/10 bg-[#3A3F49] hover:border-white/30'
                                                        : 'border-[#DEE2E6] bg-white hover:border-[#9F7AEA]/60'
                                            )}
                                        >
                                            <div className="h-14 w-14 overflow-hidden rounded-lg border border-black/15">
                                                <img
                                                    src={tile.image}
                                                    alt={tile.label}
                                                    draggable={false}
                                                    className="h-full w-full object-cover"
                                                    style={{ imageRendering: 'pixelated' }}
                                                />
                                            </div>
                                            <span
                                                className={cn(
                                                    'text-xs font-semibold',
                                                    isSelected
                                                        ? isDarkMode
                                                            ? 'text-white'
                                                            : 'text-[#5A32B8]'
                                                        : isDarkMode
                                                            ? 'text-[#CAD0D7]'
                                                            : 'text-[#495057]'
                                                )}
                                            >
                                                {tile.label}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Items Palette (Buildings & Trees) */}
                    {selectedCategory === 'item' && (
                        <div className="space-y-3">
                            {categoryGeneratedAssets.length > 0 && (
                                <div>
                                    <p className={cn('mb-1.5 text-[11px] font-semibold uppercase tracking-wider', isDarkMode ? 'text-[#C0A9F1]' : 'text-[#7F4FE8]')}>
                                        AI Generated Structures
                                    </p>
                                    <div className="grid grid-cols-3 gap-2.5">
                                        {categoryGeneratedAssets.map((asset) => {
                                            const isSelected = activeTool === 'paint' && selectedCustomAssetId === asset.id;
                                            return (
                                                <div
                                                    key={asset.id}
                                                    role="button"
                                                    tabIndex={0}
                                                    data-testid={`build-ai-asset-${asset.id}`}
                                                    title={`${asset.prompt} (${asset.model})`}
                                                    onClick={() => setSelectedCustomAssetId(asset.id)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.preventDefault();
                                                            setSelectedCustomAssetId(asset.id);
                                                        }
                                                    }}
                                                    className={cn(
                                                        'group relative flex flex-col items-center gap-1.5 rounded-xl border-2 p-2.5 transition-all cursor-pointer',
                                                        isSelected
                                                            ? 'border-[#9F7AEA] bg-[#7F4FE8]/20 shadow-sm'
                                                            : isDarkMode
                                                                ? 'border-white/10 bg-[#3A3F49] hover:border-white/30'
                                                                : 'border-[#DEE2E6] bg-white hover:border-[#9F7AEA]/60'
                                                    )}
                                                >
                                                    <span className="absolute top-1.5 left-1.5 rounded bg-[#7F4FE8] px-1 py-0.5 text-[9px] font-bold text-white">
                                                        AI {asset.width}×{asset.height}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => handleDeleteGeneratedAsset(asset.id, e)}
                                                        title="Remove from palette"
                                                        aria-label={`Delete ${asset.label}`}
                                                        className="absolute top-1 right-1 hidden h-4 w-4 items-center justify-center rounded-full bg-black/60 text-white hover:bg-red-500 group-hover:flex cursor-pointer"
                                                    >
                                                        <X className="h-2.5 w-2.5" />
                                                    </button>
                                                    <div
                                                        className="mt-3 flex h-16 w-full items-center justify-center rounded-md"
                                                        style={{
                                                            backgroundImage:
                                                                'repeating-conic-gradient(rgba(255,255,255,0.12) 0% 25%, rgba(0,0,0,0.12) 0% 50%)',
                                                            backgroundSize: '12px 12px',
                                                        }}
                                                    >
                                                        <img
                                                            src={asset.image}
                                                            alt={asset.label}
                                                            draggable={false}
                                                            className="max-h-16 max-w-full rounded object-contain"
                                                            style={{ imageRendering: 'pixelated' }}
                                                        />
                                                    </div>
                                                    <span className="w-full truncate text-center text-[11px] font-semibold leading-tight">
                                                        {asset.label}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            <div className="grid grid-cols-3 gap-2.5">
                                {BUILD_ITEMS.map((item) => {
                                    const isSelected = activeTool === 'paint' && !selectedCustomAssetId && selectedItemIndex === item.index;
                                    const placedCount = placedItemCounts[item.index] || 0;
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            data-testid={`build-item-${item.index}`}
                                            onClick={() => handleItemSelect(item.index)}
                                            className={cn(
                                                'relative flex flex-col items-center gap-1.5 rounded-xl border-2 p-2.5 transition-all cursor-pointer',
                                                isSelected
                                                    ? 'border-[#9F7AEA] bg-[#7F4FE8]/20 shadow-sm'
                                                    : isDarkMode
                                                        ? 'border-white/10 bg-[#3A3F49] hover:border-white/30'
                                                        : 'border-[#DEE2E6] bg-white hover:border-[#9F7AEA]/60'
                                            )}
                                        >
                                            <span
                                                className={cn(
                                                    'absolute top-1.5 left-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold',
                                                    isDarkMode ? 'bg-black/50 text-[#CAD0D7]' : 'bg-black/10 text-[#495057]'
                                                )}
                                            >
                                                {item.width}×{item.height}
                                            </span>
                                            {placedCount > 0 && (
                                                <span className="absolute top-1.5 right-1.5 rounded-full bg-[#7F4FE8] px-1.5 py-0.5 text-[10px] font-bold text-white">
                                                    ×{placedCount}
                                                </span>
                                            )}
                                            <div className="mt-3 flex h-16 w-full items-center justify-center">
                                                <img
                                                    src={item.image}
                                                    alt={item.label}
                                                    draggable={false}
                                                    className="max-h-16 max-w-full object-contain"
                                                    style={{ imageRendering: 'pixelated' }}
                                                />
                                            </div>
                                            <span
                                                className={cn(
                                                    'text-center text-[11px] font-semibold leading-tight',
                                                    isSelected
                                                        ? isDarkMode
                                                            ? 'text-white'
                                                            : 'text-[#5A32B8]'
                                                        : isDarkMode
                                                            ? 'text-[#CAD0D7]'
                                                            : 'text-[#495057]'
                                                )}
                                            >
                                                {item.label}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Action Hint / Validation Feedback */}
                    {actionHint && (
                        <div
                            data-testid="build-action-hint"
                            className={cn(
                                'mt-3 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs',
                                isDarkMode
                                    ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                                    : 'border-amber-300 bg-amber-50 text-amber-900'
                            )}
                        >
                            <span>{actionHint}</span>
                            <button
                                type="button"
                                onClick={() => setActionHint(null)}
                                className="shrink-0 opacity-70 hover:opacity-100 cursor-pointer"
                                aria-label="Dismiss hint"
                            >
                                <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    )}

                    {/* Publish Status Banner */}
                    {publishStatus && (
                        <div
                            data-testid="build-publish-status"
                            className={cn(
                                'mt-3 rounded-lg border px-3 py-2 text-xs font-medium',
                                publishStatus.type === 'success'
                                    ? isDarkMode
                                        ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                                        : 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                    : isDarkMode
                                        ? 'border-red-400/40 bg-red-500/15 text-red-200'
                                        : 'border-red-300 bg-red-50 text-red-800'
                            )}
                        >
                            {publishStatus.message}
                        </div>
                    )}
                </div>

                {/* Sticky Footer: Pending Summary + Publish CTA */}
                <div
                    className={cn(
                        'shrink-0 border-t px-4 py-3',
                        isDarkMode ? 'border-white/10 bg-[#262A31]' : 'border-[#DEE2E6] bg-white'
                    )}
                >
                    <div className="mb-2 flex items-center justify-between text-xs">
                        <span className={isDarkMode ? 'text-[#A0AAB5]' : 'text-[#606B77]'}>
                            {pendingChanges.total > 0
                                ? `${pendingChanges.added} added · ${pendingChanges.removed} removed`
                                : 'No unpublished changes'}
                        </span>
                        {!isLoggedIn && pendingChanges.total > 0 && (
                            <span className="font-semibold text-[#C0A9F1]">Login required to save</span>
                        )}
                    </div>
                    <button
                        type="button"
                        data-testid="build-publish-btn"
                        onClick={handlePublishClick}
                        disabled={isPublishing || pendingChanges.total === 0}
                        className={cn(
                            'flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold transition-all cursor-pointer disabled:cursor-not-allowed',
                            pendingChanges.total > 0 && !isPublishing
                                ? 'bg-[#7F4FE8] text-white shadow-md hover:bg-[#6E3FD6] active:scale-[0.99]'
                                : isDarkMode
                                    ? 'bg-[#3A3F49] text-[#7D8793]'
                                    : 'bg-[#E9ECEF] text-[#8B95A1]'
                        )}
                    >
                        {isPublishing ? (
                            <>
                                <Loader2 className="h-4 w-4 animate-spin" />
                                Publishing...
                            </>
                        ) : (
                            <>
                                <Upload className="h-4 w-4" />
                                {pendingChanges.total > 0
                                    ? `Publish Changes (${pendingChanges.total})`
                                    : 'Publish Changes'}
                            </>
                        )}
                    </button>
                </div>
            </div>
        </BaseTabContent>
    );
}
