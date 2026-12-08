'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ConnectWalletModal from '../ConnectWalletModal';
import { MapPin } from 'lucide-react';

import BaseTabContent from './BaseTabContent';
import PlayerJoystick from '@/components/controls/PlayerJoystick';
import WalletInfo from '@/components/WalletInfo';
import { DIRECTION, TILE_SIZE, MOVEMENT_MODE } from '@/constants/game';
import { useGameState } from '@/hooks/useGameState';
import { TileLayers, useBuildStore } from '@/stores/useBuildStore';
import { BUILD_ITEMS, BUILD_MAP_TILES, getEffectiveTileLayers } from '@/lib/build-mode';
import ChatBoxOverlay from '@/components/chat/ChatBoxOverlay';
import { ChatBoxRef } from '@/components/chat/ChatBox';
import { useAgentStore, useUIStore, useUserStore } from '@/stores';
import TileMap from '@/components/TileMap';
import { Z_INDEX_OFFSETS } from '@/constants/common';
import { StoredAgent } from '@/lib/storage';
import { useVillageStore } from '@/stores/useVillageStore';
import { placeOfVillage } from '@/lib/real-places';
import { worldToGrid } from '@/lib/village-utils';
import LoadingModal from '@/components/LoadingModal';
import PlaceAgentModal from '@/components/PlaceAgentModal';
import { useVillagePresence } from '@/hooks/useVillagePresence';
import { useAinVillagePresence } from '@/hooks/useAinVillagePresence';
import VillageAinPanel from '@/components/village/VillageAinPanel';

interface MapTabProps {
    isActive: boolean;
    isDesktop?: boolean;
    isBuildTabActive?: boolean;
    publishedTiles: TileLayers;
    customTiles: TileLayers;
    collisionMap: { [key: string]: boolean };
    onAgentClick?: (agentId: string, agentName: string) => void;
    HUDOff: boolean;
    onHUDOffChange: (hudOff: boolean) => void;
    isPositionValid: (x: number, y: number) => boolean;
    onPlaceAgentAtPosition?: (agent: StoredAgent, x: number, y: number, mapName: string, movementMode: MOVEMENT_MODE) => Promise<void>;
    onBuildTileClick?: (worldX: number, worldY: number) => void;
    onBuildEraseAt?: (worldX: number, worldY: number) => void;
    onBuildStrokeStart?: () => void;
}

export default function MapTab({
    isActive,
    isDesktop = false,
    isBuildTabActive = false,
    publishedTiles,
    customTiles,
    collisionMap,
    onAgentClick,
    HUDOff,
    onHUDOffChange,
    isPositionValid,
    onPlaceAgentAtPosition,
    onBuildTileClick,
    onBuildEraseAt,
    onBuildStrokeStart,
}: MapTabProps) {
    // Logged in via wallet, email (EPIC20), or kiosk (EPIC18) — any backend session.
    const isLoggedIn = useUserStore((s) => s.isLoggedIn());
    const [showWalletModal, setShowWalletModal] = useState(false);
    const agents = useAgentStore((s) => s.agents);
    const { selectedAgentForPlacement, setSelectedAgentForPlacement } = useUIStore();
    const {
        deletedTiles,
        selectedCategory,
        activeTool,
        selectedMapTileIndex,
        selectedItemIndex,
        selectedCustomAssetId,
        selectedSolidColor,
        generatedAssets,
        brushSize,
        showGrid,
    } = useBuildStore();
    const effectiveTiles = useMemo(
        () => getEffectiveTileLayers(publishedTiles, customTiles, deletedTiles),
        [publishedTiles, customTiles, deletedTiles]
    );
    const isDesktopBuildInteractive = isDesktop && isBuildTabActive && !selectedAgentForPlacement;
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
    const buildSelectedDimensions = useMemo(() => {
        if (!isDesktopBuildInteractive || activeTool !== 'paint') return null;
        if (selectedCategory === 'map') {
            return selectedMapTile ? { width: brushSize, height: brushSize } : null;
        }
        return selectedItem ? { width: selectedItem.width, height: selectedItem.height } : null;
    }, [isDesktopBuildInteractive, activeTool, selectedCategory, selectedMapTile, brushSize, selectedItem]);
    const buildPreviewImage = useMemo(() => {
        if (!isDesktopBuildInteractive || activeTool !== 'paint') return null;
        return selectedCategory === 'map' ? (selectedMapTile?.image ?? null) : (selectedItem?.image ?? null);
    }, [isDesktopBuildInteractive, activeTool, selectedCategory, selectedMapTile, selectedItem]);
    const [placementError, setPlacementError] = useState<string | null>(null);
    const [selectedPosition, setSelectedPosition] = useState<{ x: number; y: number } | null>(null);
    const [isPlacing, setIsPlacing] = useState(false);
    const chatBoxRef = useRef<ChatBoxRef>(null);

    const {
        movePlayer,
        playerPosition,
        mapData,
        worldPosition,
        isLoading,
        isAutonomous,
        resetLocation,
        playerDirection,
        isPlayerMoving,
    } = useGameState();

    const villageIsCollisionAt = useVillageStore((s) => s.isCollisionAt);
    const { players: onlinePlayers } = useVillagePresence();
    // AIN 통합(플래그 on): 검증된 체류 기록(17.5)과 마을 전시·관리 패널(17.4·17.5·17.3).
    const currentVillageSlug = useVillageStore((s) => s.currentVillageSlug);
    const currentVillageName = useVillageStore((s) => s.currentVillage?.name);
    const realPlace = placeOfVillage(currentVillageSlug);
    useAinVillagePresence(currentVillageSlug, isLoggedIn);

    const [isJoystickVisible, setIsJoystickVisible] = useState(true);

    // Handle agent placement click (two-tap: first tap selects, second tap confirms)
    const handleAgentPlacementClick = useCallback(async (worldX: number, worldY: number) => {
        if (!selectedAgentForPlacement || !onPlaceAgentAtPosition) return;

        const { agent, allowedMaps, movementMode } = selectedAgentForPlacement;

        // Clear previous error
        setPlacementError(null);

        // Check if clicked coordinates are within one of the allowed maps
        const { gridX, gridY } = worldToGrid(worldX, worldY);
        const clickedVillageSlug = useVillageStore.getState().getVillageSlugAtGrid(gridX, gridY);
        const isAllowedMap = allowedMaps.includes('*') || (clickedVillageSlug && allowedMaps.includes(clickedVillageSlug));
        if (!isAllowedMap) {
            setPlacementError(`Please place agent within allowed area.`);
            setSelectedPosition(null);
            return;
        }

        // Check if position is valid (not occupied or blocked)
        if (!isPositionValid(worldX, worldY)) {
            setPlacementError('This position is occupied or blocked');
            setSelectedPosition(null);
            return;
        }

        // Two-tap logic: first tap selects position, second tap confirms
        if (selectedPosition && selectedPosition.x === worldX && selectedPosition.y === worldY) {
            // Second tap on same position - confirm placement
            setIsPlacing(true);
            try {
                await onPlaceAgentAtPosition(agent, worldX, worldY, clickedVillageSlug ?? '', movementMode);
                // Success - exit placement mode
                setSelectedAgentForPlacement(null);
                setSelectedPosition(null);
                setPlacementError(null);
            } catch (error) {
                setPlacementError(`Failed to place agent: ${error instanceof Error ? error.message : 'Unknown error'}`);
            } finally {
                setIsPlacing(false);
            }
        } else {
            // First tap or different position - select this position
            setSelectedPosition({ x: worldX, y: worldY });
        }
    }, [selectedAgentForPlacement, onPlaceAgentAtPosition, isPositionValid, setSelectedAgentForPlacement, selectedPosition]);

    const handleMobileMove = useCallback(
        (direction: DIRECTION) => {
            if (isAutonomous) return;

            // Calculate new position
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

            if (villageIsCollisionAt(newX, newY)) {
                return;
            }

            if (useBuildStore.getState().isBlocked(newX, newY)) {
                return;
            }

            // ⚠️ isOutOfBounds 체크 제거: default map으로 이동 가능하게 함
            // if (isOutOfBounds(newX, newY)) {
            //     return;
            // }

            // Check if A2A agent is at this position
            const isOccupiedByA2A = Object.values(agents).some((agent) => agent.x === newX && agent.y === newY);

            if (isOccupiedByA2A) {
                return;
            }
            // Move player (this will also check worldAgents in useGameState)
            movePlayer(direction);
        },
        [isAutonomous, worldPosition, agents, movePlayer, villageIsCollisionAt]
    );

    // Keyboard handling for player movement (works alongside joystick)
    useEffect(() => {
        const handleKeyPress = (event: KeyboardEvent) => {
            // Reset location with Ctrl+R
            if (event.ctrlKey) {
                if (event.key.toLowerCase() === 'r') {
                    event.preventDefault();
                    resetLocation();
                    return;
                } else if (event.key.toLowerCase() === 'h') {
                    event.preventDefault();
                    onHUDOffChange(!HUDOff);
                    return;
                }
            }

            if (isLoading || isAutonomous) return;

            switch (event.key) {
                case 'ArrowUp':
                    event.preventDefault();
                    handleMobileMove(DIRECTION.UP);
                    break;
                case 'ArrowDown':
                    event.preventDefault();
                    handleMobileMove(DIRECTION.DOWN);
                    break;
                case 'ArrowLeft':
                    event.preventDefault();
                    handleMobileMove(DIRECTION.LEFT);
                    break;
                case 'ArrowRight':
                    event.preventDefault();
                    handleMobileMove(DIRECTION.RIGHT);
                    break;
            }
        };

        window.addEventListener('keydown', handleKeyPress);
        return () => window.removeEventListener('keydown', handleKeyPress);
    }, [handleMobileMove, isLoading, isAutonomous, resetLocation, onHUDOffChange, HUDOff]);

    return (
        <BaseTabContent isActive={isActive} withPadding={false}>
            <ConnectWalletModal open={showWalletModal} onOpenChange={setShowWalletModal} />
            {/* Game Area */}
            <div className="relative flex h-full w-full flex-col" style={{ touchAction: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}>
                {/* Agent Placement Mode UI (모바일만) */}
                {!isDesktop && selectedAgentForPlacement && (
                    <div
                        className="fixed bottom-0 left-0 right-0 flex justify-center"
                        style={{ zIndex: Z_INDEX_OFFSETS.UI + 100 }}
                    >
                        <PlaceAgentModal
                            allowedMaps={selectedAgentForPlacement.allowedMaps}
                            errorMessage={placementError}
                            onCancel={() => {
                                setSelectedAgentForPlacement(null);
                                setSelectedPosition(null);
                                setPlacementError(null);
                            }}
                        />
                    </div>
                )}

                <div className="flex h-full w-full items-center justify-center select-none" style={{ WebkitUserSelect: 'none', userSelect: 'none' }}>
                    <TileMap
                        mapData={mapData}
                        tileSize={TILE_SIZE}
                        playerPosition={playerPosition}
                        agents={agents}
                        customTiles={effectiveTiles}
                        draftTiles={isDesktopBuildInteractive ? customTiles : undefined}
                        layerVisibility={{ 0: true, 1: true, 2: true }}
                        playerDirection={playerDirection}
                        playerIsMoving={isPlayerMoving}
                        collisionMap={collisionMap}
                        onAgentClick={onAgentClick}
                        buildMode={selectedAgentForPlacement || isDesktopBuildInteractive ? 'paint' : 'view'}
                        buildTool={selectedAgentForPlacement ? 'paint' : activeTool}
                        buildCategory={selectedAgentForPlacement ? null : (isDesktopBuildInteractive ? selectedCategory : null)}
                        buildPreviewImage={selectedAgentForPlacement ? null : buildPreviewImage}
                        showGrid={isDesktopBuildInteractive ? showGrid : false}
                        checkPlaceAllowedMaps={Boolean(selectedAgentForPlacement)}
                        enableZoom={isDesktopBuildInteractive}
                        onTileClick={
                            selectedAgentForPlacement
                                ? handleAgentPlacementClick
                                : isDesktopBuildInteractive
                                    ? onBuildTileClick
                                    : undefined
                        }
                        onRightClickTile={isDesktopBuildInteractive ? onBuildEraseAt : undefined}
                        onBuildStrokeStart={isDesktopBuildInteractive ? onBuildStrokeStart : undefined}
                        selectedItemDimensions={
                            selectedAgentForPlacement
                                ? { width: 1, height: 1 }
                                : buildSelectedDimensions
                        }
                        isPositionValid={selectedAgentForPlacement || isDesktopBuildInteractive ? isPositionValid : undefined}
                        selectedPosition={selectedPosition}
                        onlinePlayers={onlinePlayers}
                    />
                </div>

                {/* Desktop Build Mode Active Banner */}
                {isDesktopBuildInteractive && (
                    <div
                        className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 rounded-full border border-[#C0A9F1]/40 bg-black/75 px-4 py-1.5 text-xs text-white shadow-lg backdrop-blur-md"
                        style={{ zIndex: Z_INDEX_OFFSETS.UI }}
                        data-testid="build-mode-banner"
                    >
                        <span className="h-2 w-2 rounded-full bg-[#9F7AEA]" />
                        <span className="font-semibold text-[#C0A9F1]">Build Mode</span>
                        <span className="text-white/80">
                            {activeTool === 'erase'
                                ? 'Click a tile or item to erase'
                                : selectedCategory === 'map'
                                    ? selectedMapTile
                                        ? `Painting ${selectedMapTile.label} (${brushSize}×${brushSize}) · Right-click to erase`
                                        : 'Select a terrain tile on the left'
                                    : selectedItem
                                        ? `Placing ${selectedItem.label} (${selectedItem.width}×${selectedItem.height}) · Right-click to erase`
                                        : 'Select an item on the left'}
                        </span>
                    </div>
                )}

                {!isDesktop && (isLoggedIn ? (
                    <div
                        className="absolute top-4 right-4"
                        style={{ zIndex: Z_INDEX_OFFSETS.UI }}
                    >
                        <WalletInfo />
                    </div>
                ) : (
                  <button
                    onClick={() => setShowWalletModal(true)}
                    className="absolute top-4 right-4 inline-flex cursor-pointer flex-row items-center justify-center gap-2 rounded-lg bg-[#7F4FE8] p-2 px-4"
                    style={{ zIndex: Z_INDEX_OFFSETS.UI }}
                  >
                    <p className="text-sm font-bold text-white">Login</p>
                  </button>
                ))}

                {!HUDOff && (
                    <div className="absolute top-4 left-4" style={{ zIndex: Z_INDEX_OFFSETS.UI }}>
                        <VillageAinPanel slug={currentVillageSlug} villageName={currentVillageName} loggedIn={isLoggedIn} />
                    </div>
                )}

                {/* This village is a real building: the way to it on foot (lib/real-places.ts). */}
                {!HUDOff && realPlace && (
                    <a
                        href={realPlace.soulfiction.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="absolute bottom-4 left-4 inline-flex max-w-[70%] flex-row items-center gap-2 rounded-lg bg-black/60 px-3 py-2 backdrop-blur-[6px]"
                        style={{ zIndex: Z_INDEX_OFFSETS.UI }}
                        aria-label={`${realPlace.name} — ${realPlace.soulfiction.label}`}
                    >
                        <MapPin size={16} className="shrink-0 text-[#F3374C]" />
                        <span className="text-xs leading-tight text-white">
                            <b className="block">{realPlace.name} · 실제 장소</b>
                            <span className="text-[#CAD0D7]">{realPlace.soulfiction.label} →</span>
                        </span>
                    </a>
                )}

                {/* Current Area Display */}
                {!isDesktop && (
                <div
                    className="absolute top-16 right-4 inline-flex flex-row items-center justify-center gap-2 rounded-lg bg-black/50 backdrop-blur-[6px] px-3 py-1.5"
                    style={{ zIndex: Z_INDEX_OFFSETS.UI }}
                >
                    <MapPin size={16} className="text-[#C0A9F1]" />
                    <p className="text-xs font-bold">
                        <span className="text-[#C0A9F1]">Area: </span>
                        <span className="text-white">{worldPosition ? (useVillageStore.getState().currentVillage?.name || 'Unknown') : 'Unknown'}</span>
                        {worldPosition && <span className="text-[#CAD0D7]"> [{worldPosition.x}, {worldPosition.y}]</span>}
                    </p>
                </div>
                )}
            </div>
            {!isDesktop && isJoystickVisible && (
                // bottom 60px = PlayerJoystick 내부 mb-20(80px) 감안 시 이미지 바닥이
                // viewport 바닥 140px 지점 → ChatBoxOverlay top(129px) 위로 11px 여유.
                <div
                    className="fixed bottom-[60px] left-1/2 -translate-x-1/2 transform"
                    style={{ zIndex: Z_INDEX_OFFSETS.UI - 1 }}
                    hidden={HUDOff}
                >
                    <PlayerJoystick
                        onMove={handleMobileMove}
                        disabled={isAutonomous}
                        baseColor="#00000050"
                        stickColor="#FFF"
                        size={160}
                    />
                </div>
            )}
            {!isDesktop && (
                <ChatBoxOverlay
                    chatBoxRef={chatBoxRef}
                    className="fixed bottom-[73px] left-0 z-1000"
                    setJoystickVisible={setIsJoystickVisible}
                    HUDOff={HUDOff}
                />
            )}
            <LoadingModal open={isPlacing} />
        </BaseTabContent>
    );
}
