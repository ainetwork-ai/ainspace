'use client';

import { useGameState } from '@/hooks/useGameState';
import { bffAuthFetch } from '@/lib/backend/bff-fetch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { BROADCAST_RADIUS, MOVEMENT_MODE } from '@/constants/game';
import { useUIStore, useThreadStore, useBuildStore, useAgentStore, useUserStore, useUserAgentStore, useChatStore } from '@/stores';
import { useAccount, useSignMessage } from 'wagmi';
import { ensureBackendAuth, ensureKioskSession } from '@/lib/backend/auth';
import { getAccessToken, getEmailFlag, getKioskFlag, getSsoFlag, isAccessExpired } from '@/lib/backend/token-store';
import { StoredAgent } from '@/lib/storage';
import { useVillageLoader } from '@/hooks/useVillageLoader';
import { parseAt } from '@/lib/real-places';
import { useVillageStore } from '@/stores/useVillageStore';
import { findNearestValidPosition } from '@/lib/village-utils';
import { useAgentLoader } from '@/hooks/useAgentLoader';
import { useAgentBackendUuids } from '@/hooks/useAgentBackendUuids';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import DesktopLayout from '@/components/layouts/DesktopLayout';
import MobileLayout from '@/components/layouts/MobileLayout';
import {
    BUILD_ITEMS,
    BUILD_MAP_TILES,
    countPendingChanges,
    createItemTileEntries,
    getBrushCells,
    getEffectiveTileLayers,
    resolveTargetKeysAt,
    sanitizeTileLayers,
} from '@/lib/build-mode';

const DEFAULT_VILLAGE_SLUG = 'happy-village';

export default function Home() {
    // Village system - URL param + loader
    const searchParams = useSearchParams();
    const villageSlug = searchParams.get('village') ?? DEFAULT_VILLAGE_SLUG;
    // a link from the real place (SoulFiction at the Uncommon Gallery) can name the agent's spot
    const spawnAt = useRef(parseAt(searchParams.get('at'))).current;
    const { isCurrentVillageLoaded } = useVillageLoader(villageSlug, spawnAt);
    const villageIsCollisionAt = useVillageStore((s) => s.isCollisionAt);

    // Desktop/mobile detection
    const { isDesktop } = useIsDesktop();

    // Global stores
    const { activeTab, setActiveTab } = useUIStore();
    const {
        threads,
        setCurrentThreadId,
        clearThreads,
    } = useThreadStore();
    const {
        customTiles,
        publishedTiles,
        deletedTiles,
        isPublishing,
        publishStatus,
        collisionMap: globalCollisionMap,
        setCustomTiles,
        setPublishedTiles,
        setDeletedTiles,
        setSelectedImage,
        setBuildMode,
        setIsPublishing,
        setPublishStatus,
        setActionHint,
        setGeneratedAssets,
        setAvailableImageModels,
        pushHistory,
        clearDrafts,
        undo,
        redo,
        clearPublishStatusAfterDelay
    } = useBuildStore();
    const { worldPosition, userId, visibleAgents } = useGameState();
    const { spawnAgent } = useAgentStore();
    const { address } = useAccount();
    const { signMessageAsync } = useSignMessage();
    const {
        backendUser,
        setAddress,
        setPermissions,
        setLastVerifiedAt,
        initSessionId,
        resetSessionId,
        getSessionId,
        hasMigratedThreads,
        setMigratedThreads,
        isPermissionExpired,
        verifyPermissions,
        hydrateBackendAuth,
        setBackendAuth,
        clearBackendAuth
    } = useUserStore();
    const effectiveAddress = address || backendUser?.ainAddress || backendUser?.id || null;
    const { updateAgent: updateUserAgent } = useUserAgentStore();

    const [HUDOff, setHUDOff] = useState<boolean>(false);
    const hasInitializedAuth = useRef(false);
    const prevAddressRef = useRef<string | null>(null);
    const strokeHasPushedHistoryRef = useRef(false);

    // Initialize sessionId for guest users on mount
    useEffect(() => {
        initSessionId();
    }, [initSessionId]);

    // Restore backend JWT session from localStorage on mount (no network/signature)
    useEffect(() => {
        hydrateBackendAuth();
        const token = getAccessToken();
        console.log('[AINSpace] backend token on load:', token
            ? `present (expired=${isAccessExpired()})`
            : 'none (guest)');
    }, [hydrateBackendAuth]);

    // EPIC18: try to bootstrap a wallet-less session on mount. Kiosk-agnostic —
    // on a kiosk deployment the BFF returns a session (and we mark it kiosk); on
    // the public web it 404s and this is a no-op. Non-blocking. The hydrate effect
    // above already restored any stored session, so this only runs when there's
    // no usable one.
    useEffect(() => {
        (async () => {
            try {
                const user = await ensureKioskSession();
                // Atomically mark auth + kiosk so the thread-list fetch never runs
                // for a kiosk before the skip-guard sees isKioskSession.
                if (user) setBackendAuth(user, getKioskFlag());
            } catch (error) {
                console.error('Kiosk bootstrap failed (non-blocking):', error);
            }
        })();
    }, [setBackendAuth]);

    // Lock html/body to viewport on the game page only (iOS keyboard fix).
    // Scrollable pages like reports must remain scrollable.
    useEffect(() => {
        document.documentElement.classList.add('viewport-locked');
        document.body.classList.add('viewport-locked');
        return () => {
            document.documentElement.classList.remove('viewport-locked');
            document.body.classList.remove('viewport-locked');
        };
    }, []);

    // Guest session reset: Ctrl+K
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey && e.code === 'KeyK') {
                e.preventDefault();

                // Only allow when wallet is not connected (guest/kiosk mode)
                if (address) return;
                // EPIC18: new visitor. Clear the local thread list + the on-screen
                // conversation, and reset to the empty thread. The kiosk's local-only
                // list means the next chat creates a fresh forceNew conversation
                // (handled in ChatBox); the backend session/token stays alive.
                clearThreads();
                setCurrentThreadId('0');
                useChatStore.getState().clearMessages();
                resetSessionId();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [address, clearThreads, setCurrentThreadId, resetSessionId]);

    useEffect(() => {
        if (process.env.NEXT_PUBLIC_ENABLE_PERF_MARKS === 'true') {
            setTimeout(() => {
                import('eruda').then((eruda) => eruda.default.init());
            }, 100);
        }
    }, []);

    useEffect(() => {
        const initUserAuth = async () => {
            // An already connected Base wallet must not replace an explicit SSO login.
            if (getSsoFlag()) {
                setAddress(null); setPermissions(null);
                hasInitializedAuth.current = false; prevAddressRef.current = null;
                return;
            }
            if (!address) {
                setAddress(null);
                setPermissions(null);
                // A kiosk OR email session is wallet-less by design, so "no address"
                // is its normal state — clearing here would tear it down (or race it).
                // Only clear for wallet sessions (wallet disconnected = logged out).
                if (useUserStore.getState().isKioskSession || getKioskFlag() || getEmailFlag() || getSsoFlag()) {
                    console.log('[auth] initUserAuth: no address (kiosk/email) -> keep session');
                } else {
                    clearBackendAuth();
                }
                hasInitializedAuth.current = false;
                prevAddressRef.current = null;
                return;
            }

            // 재로그인 감지: address가 변경되면 무조건 재검증
            const isRelogin = address !== prevAddressRef.current;
            if (isRelogin) {
                console.log('Address changed, forcing re-verification:', { prev: prevAddressRef.current, new: address });
                hasInitializedAuth.current = false;
                prevAddressRef.current = address;
            }

            // 이미 초기화했으면 스킵 (단, 재로그인은 제외)
            if (hasInitializedAuth.current) return;
            hasInitializedAuth.current = true;

            setAddress(address);

            // Obtain a backend JWT (challenge -> wallet sign -> verify), independent of
            // the holder-permission flow below. Non-blocking: failure/decline/undeployed
            // backend must not break existing (BFF-backed) features.
            (async () => {
                try {
                    const user = await ensureBackendAuth({
                        address,
                        signMessage: (message: string) => signMessageAsync({ message }),
                    });
                    if (user) setBackendAuth(user);
                } catch (error) {
                    console.error('Backend auth failed (non-blocking):', error);
                }
            })();

            // Migrate threads from sessionId to wallet address on first login
            const sessionId = getSessionId();
            if (sessionId && !hasMigratedThreads(address)) {
                try {
                    const migrateResponse = await fetch('/api/threads/migrate', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            sessionId,
                            walletAddress: address,
                        }),
                    });

                    if (migrateResponse.ok) {
                        const migrateData = await migrateResponse.json();
                        console.log(`Thread migration: ${migrateData.migratedCount} migrated, ${migrateData.skippedCount} skipped`);
                        setMigratedThreads(address);
                    } else {
                        console.error('Failed to migrate threads:', migrateResponse.statusText);
                    }
                } catch (error) {
                    console.error('Error migrating threads:', error);
                }
            }

            try {
                const getResponse = await fetch(`/api/auth/permissions/${address}`, {
                    method: 'GET',
                });

                if (getResponse.ok) {
                    const getData = await getResponse.json();

                    if (getData.success && getData.data) {
                        setPermissions(getData.data);

                        // Parse authCheckedAt from AIN storage and set as lastVerifiedAt
                        if (getData.data.authCheckedAt) {
                            const authCheckedTimestamp = new Date(getData.data.authCheckedAt).getTime();
                            setLastVerifiedAt(authCheckedTimestamp);
                        }

                        // 재로그인 시: 무조건 재검증 (expiry 체크 스킵)
                        if (isRelogin) {
                            console.log('Re-login detected, forcing verification regardless of expiry');
                            // Continue to verify below (don't return)
                        }
                        // 재접속 시: 6시간 expiry 체크
                        else if (isPermissionExpired()) {
                            console.log('Permission cache expired (6h+), re-verifying...');
                            // Continue to verify below (don't return)
                        } else {
                            console.log('Permission cache still valid (within 6h)');
                            return;
                        }
                    }
                }

                const verifyResponse = await fetch('/api/auth/verify', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        userId: address,
                    }),
                });

                if (!verifyResponse.ok) {
                    console.error('Failed to verify and grant auth:', verifyResponse.statusText);
                    return;
                }

                const verifyData = await verifyResponse.json();
                if (verifyData.success) {
                    console.log('Granted auths:', verifyData.data.grantedAuths);
                    console.log('User permissions:', verifyData.data.permissions);
                    setPermissions(verifyData.data.permissions);
                    setLastVerifiedAt(Date.now());
                } else {
                    console.error('Failed to verify and grant auth:', verifyData.error);
                }
            } catch (error) {
                console.error('Error during auth initialization:', error);
            }
        }

        initUserAuth();
    }, [address, setAddress, setPermissions, setLastVerifiedAt, getSessionId, hasMigratedThreads, setMigratedThreads, clearBackendAuth, setBackendAuth, signMessageAsync])

    // Periodic permission refresh
    useEffect(() => {
        if (!address) return;

        const checkInterval = 5 * 60 * 1000; // Check every 5 minutes

        const intervalId = setInterval(async () => {
            if (isPermissionExpired()) {
                console.log('Permission expired during session, refreshing...');
                const result = await verifyPermissions(address);
                if (result.success) {
                    console.log('Permission refreshed successfully');
                } else {
                    console.error('Failed to refresh permission');
                }
            }
        }, checkInterval);

        return () => clearInterval(intervalId);
    }, [address, isPermissionExpired, verifyPermissions]);

    // Load global published custom tiles on mount for all visitors (guests and logged-in users)
    useEffect(() => {
        let cancelled = false;

        const loadCustomTiles = async () => {
            try {
                const query = effectiveAddress ? `?userId=${encodeURIComponent(effectiveAddress)}` : '';
                const response = await fetch(`/api/custom-tiles${query}`);
                if (!response.ok) return;
                const data = await response.json();
                if (!cancelled && data.tiles) {
                    const sanitized = sanitizeTileLayers(data.tiles);
                    setPublishedTiles(sanitized);
                }
            } catch (error) {
                console.error('Failed to load custom tiles:', error);
            }
        };

        loadCustomTiles();
        return () => {
            cancelled = true;
        };
    }, [effectiveAddress, setPublishedTiles]);

    // Load AI-generated build assets catalog & live ainize.ai/models image model list
    useEffect(() => {
        let cancelled = false;

        const loadBuildAssets = async () => {
            try {
                const response = await fetch('/api/build-assets');
                if (!response.ok) return;
                const data = await response.json();
                if (cancelled) return;
                if (Array.isArray(data.assets)) {
                    setGeneratedAssets(data.assets);
                }
                if (Array.isArray(data.models) && data.models.length > 0) {
                    setAvailableImageModels(
                        data.models
                            .map((m: { id?: string }) => m?.id)
                            .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
                    );
                }
            } catch (error) {
                console.error('Failed to load build assets:', error);
            }
        };

        loadBuildAssets();
        return () => {
            cancelled = true;
        };
    }, [setGeneratedAssets, setAvailableImageModels]);

    // Build Mode keyboard shortcuts (Ctrl/Cmd+Z for undo, Ctrl/Cmd+Shift+Z or Ctrl+Y for redo)
    useEffect(() => {
        if (activeTab !== 'build') return;

        const handleBuildShortcuts = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
                return;
            }
            const modifier = event.ctrlKey || event.metaKey;
            if (modifier && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                if (event.shiftKey) {
                    redo();
                } else {
                    undo();
                }
            } else if (modifier && event.key.toLowerCase() === 'y') {
                event.preventDefault();
                redo();
            }
        };

        window.addEventListener('keydown', handleBuildShortcuts);
        return () => window.removeEventListener('keydown', handleBuildShortcuts);
    }, [activeTab, undo, redo]);

    const handleAgentClick = (agentId: string, agentName: string) => {
        console.log(`Agent clicked: ${agentName} (${agentId})`);

        // Find the most recent thread that includes this agent
        const agentThread = threads.find((thread) => thread.agentNames.includes(agentName));

        if (agentThread) {
            // If there's a thread with this agent, open it
            setCurrentThreadId(agentThread.id);
        }

        // Open the BottomSheet to show the ThreadTab
        // openBottomSheet();
    };

    // Handler for placing agent at specific position from MapTab
    const handlePlaceAgentAtPosition = useCallback(async (
        agent: StoredAgent,
        x: number,
        y: number,
        mapName: string,
        movementMode: MOVEMENT_MODE
    ) => {
        if (!effectiveAddress) {
            throw new Error('Please log in before placing an agent');
        }

        console.log('Placing agent at position:', x, y, mapName);

        const agentId = `a2a-${Date.now()}`;
        const colors = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7', '#DDA0DD', '#98D8C8'];
        const randomColor = colors[Math.floor(Math.random() * colors.length)];

        // Register agent with backend AIN storage
        const registerResponse = await bffAuthFetch('/api/agents', {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                url: agent.url,
                creator: effectiveAddress,
                state: {
                    x: x,
                    y: y,
                    behavior: 'random',
                    color: randomColor,
                    moveInterval: 600 + Math.random() * 400,
                    // Include spawn data and movement mode
                    spawnX: x,
                    spawnY: y,
                    mapName: mapName,
                    movementMode: movementMode
                },
                isPlaced: true,
                mapName: mapName,
            }),
        });

        if (!registerResponse.ok && registerResponse.status !== 409) {
            const errorData = await registerResponse.json();
            throw new Error(errorData.error || 'Failed to place agent');
        }

        console.log(`✓ Agent registered with backend AIN storage at (${x}, ${y}): spawn=(${x}, ${y}), map=${mapName}, mode=${movementMode}`);

        updateUserAgent(agent.url, {
            isPlaced: true,
        });
        // Add to spawned A2A agents for UI tracking
        spawnAgent({
            id: agentId,
            name: agent.card.name,
            x: x,
            y: y,
            color: agent.state.color || randomColor,
            agentUrl: agent.url,
            behavior: 'random',
            lastMoved: Date.now(),
            moveInterval: agent.state.moveInterval || 600 + Math.random() * 400,
            skills: agent.card.skills || [],
            ...(agent.commonAgentId ? { commonAgentId: agent.commonAgentId } : {}),
            spriteUrl: agent.spriteUrl,
            spriteHeight: agent.spriteHeight || 50,
            // Include spawn data and movement mode
            spawnX: x,
            spawnY: y,
            mapName: mapName,
            movementMode: movementMode
        });
    }, [effectiveAddress, spawnAgent, updateUserAgent]);

    const handlePublishTiles = async () => {
        const pending = countPendingChanges(customTiles, deletedTiles);
        const publisherId = effectiveAddress || userId;

        if (!publisherId) {
            setPublishStatus({
                type: 'error',
                message: 'Please log in to publish build changes'
            });
            clearPublishStatusAfterDelay(5000);
            return;
        }

        if (pending.total === 0) {
            setPublishStatus({
                type: 'error',
                message: 'No build changes to publish'
            });
            clearPublishStatusAfterDelay(5000);
            return;
        }

        setIsPublishing(true);
        setPublishStatus(null);

        try {
            const response = await bffAuthFetch('/api/custom-tiles', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    userId: publisherId,
                    customTiles,
                    deletedKeys: deletedTiles,
                })
            });

            if (!response.ok) {
                const errBody = await response.json().catch(() => ({}));
                throw new Error(errBody.error || `HTTP ${response.status}`);
            }

            const data = await response.json();

            const nextPublished = data.tiles
                ? sanitizeTileLayers(data.tiles)
                : getEffectiveTileLayers(publishedTiles, customTiles, deletedTiles);

            setPublishedTiles(nextPublished);
            clearDrafts();
            setSelectedImage(null);
            setBuildMode('select');

            const parts: string[] = [];
            if (pending.added > 0) parts.push(`${pending.added} saved`);
            if (pending.removed > 0) parts.push(`${pending.removed} removed`);

            setPublishStatus({
                type: 'success',
                message: `Published successfully (${parts.join(', ') || `${data.tileCount} total`})!`
            });

            clearPublishStatusAfterDelay(5000);
        } catch (error) {
            console.error('Failed to publish custom tiles:', error);
            setPublishStatus({
                type: 'error',
                message: error instanceof Error ? error.message : 'Failed to publish tiles. Please try again.'
            });

            clearPublishStatusAfterDelay(5000);
        } finally {
            setIsPublishing(false);
        }
    };

    // Position validation for agent placement and build item placement
    const isPositionValid = useCallback((x: number, y: number): boolean => {
      // Check if position is in a village and not blocked by TMJ collision
      if (villageIsCollisionAt(x, y)) {
          return false;
      }

      // Check if position is blocked by build items
      if (useBuildStore.getState().isBlocked(x, y)) {
          return false;
      }

      // Check if position is occupied by player
      if (x === worldPosition.x && y === worldPosition.y) {
          return false;
      }

      // Check if position is occupied by another agent
      const currentA2AAgents = useAgentStore.getState().agents;
      const allAgents = [...visibleAgents, ...currentA2AAgents];
      const isOccupied = allAgents.some((agent) => agent.x === x && agent.y === y);
      return !isOccupied;
  }, [villageIsCollisionAt, worldPosition, visibleAgents]);

    const handleBuildStrokeStart = useCallback(() => {
        strokeHasPushedHistoryRef.current = false;
    }, []);

    const ensureHistoryForStroke = useCallback(() => {
        if (!strokeHasPushedHistoryRef.current) {
            pushHistory();
            strokeHasPushedHistoryRef.current = true;
        }
    }, [pushHistory]);

    const handleBuildEraseAt = useCallback((worldX: number, worldY: number) => {
        const state = useBuildStore.getState();
        const effective = getEffectiveTileLayers(state.publishedTiles, state.customTiles, state.deletedTiles);
        const key = `${worldX},${worldY}`;

        const layer1Targets = resolveTargetKeysAt(effective.layer1, key);
        if (layer1Targets.length > 0) {
            ensureHistoryForStroke();
            const targetSet = new Set(layer1Targets);
            setCustomTiles((prev) => {
                const nextLayer1 = { ...(prev.layer1 || {}) };
                for (const k of layer1Targets) {
                    delete nextLayer1[k];
                }
                return { ...prev, layer1: nextLayer1 };
            });
            const publishedKeysToDelete = layer1Targets.filter((k) => Boolean(state.publishedTiles.layer1?.[k]));
            if (publishedKeysToDelete.length > 0) {
                setDeletedTiles((prev) => ({
                    ...prev,
                    layer1: Array.from(new Set([...prev.layer1, ...publishedKeysToDelete])),
                }));
            } else {
                // Ensure none of the erased keys remain stale
                setDeletedTiles((prev) => ({
                    ...prev,
                    layer1: prev.layer1.filter((k) => !targetSet.has(k)),
                }));
            }
            setActionHint(null);
            return;
        }

        if (effective.layer0[key]) {
            ensureHistoryForStroke();
            setCustomTiles((prev) => {
                const nextLayer0 = { ...(prev.layer0 || {}) };
                delete nextLayer0[key];
                return { ...prev, layer0: nextLayer0 };
            });
            if (state.publishedTiles.layer0?.[key]) {
                setDeletedTiles((prev) => ({
                    ...prev,
                    layer0: prev.layer0.includes(key) ? prev.layer0 : [...prev.layer0, key],
                }));
            }
            setActionHint(null);
            return;
        }

        if (effective.layer2[key]) {
            ensureHistoryForStroke();
            setCustomTiles((prev) => {
                const nextLayer2 = { ...(prev.layer2 || {}) };
                delete nextLayer2[key];
                return { ...prev, layer2: nextLayer2 };
            });
            if (state.publishedTiles.layer2?.[key]) {
                setDeletedTiles((prev) => ({
                    ...prev,
                    layer2: prev.layer2.includes(key) ? prev.layer2 : [...prev.layer2, key],
                }));
            }
            setActionHint(null);
        }
    }, [ensureHistoryForStroke, setCustomTiles, setDeletedTiles, setActionHint]);

    const handleBuildTileClick = useCallback((worldX: number, worldY: number) => {
        const state = useBuildStore.getState();

        if (state.activeTool === 'erase') {
            handleBuildEraseAt(worldX, worldY);
            return;
        }

        if (state.selectedCategory === 'map') {
            const customAsset = state.selectedCustomAssetId
                ? state.generatedAssets.find((a) => a.id === state.selectedCustomAssetId && a.category === 'map')
                : null;
            const tile = state.selectedSolidColor
                ? { image: state.selectedSolidColor, label: state.selectedSolidColor.slice(6) }
                : customAsset
                    ? { image: customAsset.image, label: customAsset.label }
                    : (state.selectedMapTileIndex !== null ? BUILD_MAP_TILES[state.selectedMapTileIndex] : null);
            if (!tile) {
                setActionHint('Select a terrain tile or color to start painting.');
                return;
            }

            const cells = getBrushCells(worldX, worldY, state.brushSize);
            const effective = getEffectiveTileLayers(state.publishedTiles, state.customTiles, state.deletedTiles);
            const hasChange = cells.some(({ x, y }) => effective.layer0[`${x},${y}`] !== tile.image);
            if (!hasChange) return;

            ensureHistoryForStroke();
            const cellKeys = new Set(cells.map(({ x, y }) => `${x},${y}`));

            setCustomTiles((prev) => {
                const nextLayer0 = { ...(prev.layer0 || {}) };
                for (const { x, y } of cells) {
                    nextLayer0[`${x},${y}`] = tile.image;
                }
                return { ...prev, layer0: nextLayer0 };
            });

            setDeletedTiles((prev) => ({
                ...prev,
                layer0: prev.layer0.filter((k) => !cellKeys.has(k)),
            }));
            setActionHint(null);
            return;
        }

        // Item placement mode (built-in or AI-generated)
        const customItem = state.selectedCustomAssetId
            ? state.generatedAssets.find((a) => a.id === state.selectedCustomAssetId && a.category === 'item')
            : null;
        const item = customItem
            ? { label: customItem.label, image: customItem.image, width: customItem.width, height: customItem.height }
            : (state.selectedItemIndex !== null ? BUILD_ITEMS[state.selectedItemIndex] : null);
        if (!item) {
            setActionHint('Select a building or tree from the palette first.');
            return;
        }

        for (let dy = 0; dy < item.height; dy++) {
            for (let dx = 0; dx < item.width; dx++) {
                if (!isPositionValid(worldX + dx, worldY + dy)) {
                    setActionHint(`Cannot place ${item.label} here — space is blocked or occupied.`);
                    return;
                }
            }
        }

        ensureHistoryForStroke();
        const itemEntries = createItemTileEntries(item, worldX, worldY);
        const itemKeySet = new Set(Object.keys(itemEntries));

        setCustomTiles((prev) => ({
            ...prev,
            layer1: {
                ...(prev.layer1 || {}),
                ...itemEntries,
            },
        }));

        setDeletedTiles((prev) => ({
            ...prev,
            layer1: prev.layer1.filter((k) => !itemKeySet.has(k)),
        }));
        setActionHint(null);
    }, [handleBuildEraseAt, ensureHistoryForStroke, setCustomTiles, setDeletedTiles, setActionHint, isPositionValid]);

  // Find a non-blocked spawn position in one of the deployment zones
  const findAvailableSpawnPositionByRadius = useCallback((selectedCenter: { x: number; y: number }): { x: number; y: number } | null => {
    return findNearestValidPosition(
      selectedCenter.x,
      selectedCenter.y,
      (x, y) => !isPositionValid(x, y),
      BROADCAST_RADIUS,
    );
  }, [isPositionValid]);

    // 에이전트 로딩: loadedVillages 기반으로 마을별 안전 스폰
    useAgentLoader({
        isCurrentVillageLoaded,
        isPositionValid,
        findAvailableSpawnPosition: findAvailableSpawnPositionByRadius,
    });

    // 백엔드 user UUID hydrate: 채팅 프로필이 backendUuid로 매칭되도록 보강
    useAgentBackendUuids();


    // Tab normalization: desktop uses 'chat' instead of 'map', mobile uses 'map' instead of 'chat'
    useEffect(() => {
        if (isDesktop && activeTab === 'map') {
            setActiveTab('chat');
        } else if (!isDesktop && activeTab === 'chat') {
            setActiveTab('map');
        }
    }, [isDesktop, activeTab, setActiveTab]);

    const handleHUDOffChange = (hudOff: boolean) => {
        setHUDOff(hudOff);
    };

    const layoutProps = {
        activeTab,
        setActiveTab,
        HUDOff,
        onHUDOffChange: handleHUDOffChange,
        publishedTiles,
        customTiles,
        collisionMap: globalCollisionMap,
        onAgentClick: handleAgentClick,
        isPositionValid,
        onPlaceAgentAtPosition: handlePlaceAgentAtPosition,
        setCustomTiles,
        setPublishedTiles,
        isPublishing,
        publishStatus,
        userId: effectiveAddress || userId,
        onPublishTiles: handlePublishTiles,
        onBuildTileClick: handleBuildTileClick,
        onBuildEraseAt: handleBuildEraseAt,
        onBuildStrokeStart: handleBuildStrokeStart,
    };

    if (isDesktop) {
        return <DesktopLayout {...layoutProps} />;
    }

    return <MobileLayout {...layoutProps} />;
}
