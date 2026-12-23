'use client';

import React, { useCallback, useEffect, useState } from 'react';
import BaseTabContent from './BaseTabContent';
import { useAccount } from 'wagmi';
import ImportAgentSection, { ImportAgentOptions } from '@/components/agent-builder/ImportAgentSection';
import { StoredAgent } from '@/lib/storage';
import { bffAuthFetch } from '@/lib/backend/bff-fetch';
import Button from '@/components/ui/Button';
import CreateAgentSection from '@/components/agent-builder/CreateAgentSection';
import ImportedAgentList from '@/components/agent-builder/ImportedAgentList';
import { useAgentStore, useUIStore, useUserStore, useUserAgentStore } from '@/stores';
import { cn } from '@/lib/utils';
import LoadingModal from '../LoadingModal';
import HolderModal from '../HolderModal';
import MovementStyleModal from '../MovementStyleModal';
import { MOVEMENT_MODE } from '@/constants/game';

interface AgentTabProps {
    isActive: boolean;
    isDarkMode?: boolean;
}

export default function AgentTab({
    isActive,
    isDarkMode = false,
}: AgentTabProps) {
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const [isHolderModalOpen, setIsHolderModalOpen] = useState<boolean>(false);
    const [pendingPlacementAgent, setPendingPlacementAgent] = useState<{
        agent: StoredAgent;
        allowedMaps: string[];
    } | null>(null);

    const { address: walletAddress } = useAccount();
    const backendUser = useUserStore((s) => s.backendUser);
    const isLoggedIn = useUserStore((s) => s.isLoggedIn());
    const address = walletAddress || backendUser?.ainAddress || backendUser?.id || undefined;
    const { updateAgent } = useAgentStore();
    const { setActiveTab, setSelectedAgentForPlacement } = useUIStore();
    const { checkPermission, verifyPermissions, permissions } = useUserStore();
    const {
        agents,
        setAgents,
        addAgent,
        updateAgent: updateStoredAgent,
        removeAgent: removeStoredAgent,
    } = useUserAgentStore();

    // EPIC16: load via the sync endpoint (read-through; pulls the backend roster
    // when stale). Uses bffAuthFetch — the sync route calls the backend so it
    // needs the Bearer token (the old `?address=` route was an unauthed AIN storage read).
    const loadAgents = useCallback(async (refresh = false) => {
        if (!address || !isLoggedIn) return;
        try {
            const result = await bffAuthFetch(
                `/api/agents/sync?address=${encodeURIComponent(address)}${refresh ? '&refresh=1' : ''}`,
            );
            if (result.ok) {
                const agentsData = await result.json();
                setAgents(Array.isArray(agentsData.agents) ? agentsData.agents : []);
                setError(null);
            } else {
                const errData = await result.json().catch(() => null);
                console.error('[AgentTab] Failed to sync agents:', result.status, errData);
                setError(errData?.error || `Failed to load agents (${result.status})`);
            }
        } catch (err) {
            console.error('[AgentTab] Error loading agents:', err);
            setError('Failed to load agents. Please try refreshing.');
        }
    }, [address, isLoggedIn, setAgents]);

    useEffect(() => {
        if (isActive) {
            void loadAgents();
        }
    }, [isActive, loadAgents]);

    const handleRefreshAgents = async () => {
        setIsRefreshing(true);
        await loadAgents(true);
        setIsRefreshing(false);
    };

    const handleImportAgent = async (agentUrl: string, options: ImportAgentOptions = {}) => {
        if (!address) {
            setError("Wallet connection has been disconnected. Please reconnect wallet.")
            return;
        }
        if (!agentUrl.trim()) {
            setError('Please enter a valid agent URL');
            return;
        }

        setIsLoading(true);
        setError(null);

        try {
            // Step 1: Check permission from store
            const hasPermission = checkPermission('importAgent');

            if (!hasPermission) {
                console.log('No import permission, attempting to verify...');
                // Step 2: Re-verify permissions (with cooldown)
                const verifyResult = await verifyPermissions(address);

                if (!verifyResult.success || !verifyResult.permissions?.permissions.importAgent) {
                    console.log('Verification failed or still no permission');
                    setIsHolderModalOpen(true);
                    setIsLoading(false);
                    return;
                }
                console.log('Permission verified successfully');
            }

            // Step 3: Invite the agent into the backend workspace. The backend
            // fetches the card + dedups by canonical a2aUrl (no /api/agent-proxy),
            // and the BFF materializes the returned agent into AIN storage. bffAuthFetch
            // attaches the Bearer the invite requires.
            const response = await bffAuthFetch('/api/agents', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // AIN integration: the shared-agent picker also passes commonAgentId
                // ("<registryIssuer>#<agentId>"), stored on the StoredAgent beside backendUuid.
                body: JSON.stringify({
                    agentUrl,
                    creator: address,
                    ...(options.commonAgentId ? { commonAgentId: options.commonAgentId } : {}),
                }),
            });

            const result = await response.json();

            if (!response.ok) {
                // ainspace holder gate (marked with `code`) -> re-verify / holder modal.
                if (response.status === 403 && result.code === 'NO_IMPORT_PERMISSION') {
                    const forceVerifyResult = await verifyPermissions(address);
                    if (!forceVerifyResult.success || !forceVerifyResult.permissions?.permissions.importAgent) {
                        setIsHolderModalOpen(true);
                    } else {
                        setError('Permission verification updated. Please try again.');
                    }
                    setIsLoading(false);
                    return;
                }
                // Backend rejection (e.g. 403 for someone else's private agent) ->
                // show the backend's reason verbatim.
                throw new Error(result.message || result.error || 'Failed to import agent');
            }

            addAgent(result.agent);
        } catch (err) {
            setError(`Failed to import agent: ${err instanceof Error ? err.message : 'Unknown error'}`);
        } finally {
            setIsLoading(false);
        }
    };

    const handleRemoveAgent = async (url: string) => {
        if (!address) return;
        setIsLoading(true);
        const response = await bffAuthFetch(`/api/agents?url=${encodeURIComponent(url)}&userId=${encodeURIComponent(address)}`, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json'
            },
        });
        if (response.ok) {
            const result = await response.json();
            if (result.success) {
                removeStoredAgent(url);
            }
        } else {
            setError('Failed to remove agent');
        }
        setIsLoading(false);
    };

    const handlePlaceAgent = async (agent: StoredAgent) => {
        if (!address) {
            setError('Wallet connection has been disconnected. Please reconnect wallet.');
            return;
        }

        setIsLoading(true);
        setError(null);

        try {
            // Step 1: Check permission from store
            const hasPermission = checkPermission('placeAgent');

            if (!hasPermission) {
                console.log('No place permission, attempting to verify...');
                // Step 2: Re-verify permissions (with cooldown)
                const verifyResult = await verifyPermissions(address);

                if (!verifyResult.success || !verifyResult.permissions?.permissions.placeAgent) {
                    console.log('Verification failed or still no permission');
                    setIsHolderModalOpen(true);
                    setIsLoading(false);
                    return;
                }
                console.log('Permission verified successfully');
            }

            // Step 3: Get allowed maps from permissions
            const allowedMaps = permissions?.permissions.placeAllowedMaps || [];
            if (allowedMaps.length === 0) {
                setIsHolderModalOpen(true);
                setError("You don't have permission to place agents on any map");
                setIsLoading(false);
                return;
            }

            // Step 4: Show movement style modal before placement.
            // (EPIC16: the card already comes from the backend roster's
            // agentCardJson at sync time, so no agent-proxy re-fetch is needed —
            // that fetch 404s for builder-hosted agent URLs anyway.)
            setPendingPlacementAgent({
                agent: agent,
                allowedMaps: allowedMaps
            });
        } catch (err) {
            setError(`Failed to activate placement mode: ${err instanceof Error ? err.message : 'Unknown error'}`);
        } finally {
            setIsLoading(false);
        }
    }

    const handleUnplaceAgent = async (agent: StoredAgent) => {
        setIsLoading(true);
        setError(null);

        try {
            const removeResponse = await bffAuthFetch('/api/agents', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    url: agent.url,
                    isPlaced: false,
                }),
            });

            if (removeResponse.ok) {
                console.log('✓ Agent removed from map');
                const { removeAgent } = useAgentStore.getState();
                removeAgent(agent.url);
                updateStoredAgent(agent.url, { isPlaced: false });
            } else {
                const errorData = await removeResponse.json();
                console.error('Failed to remove agent from map:', errorData);
                setError(errorData.error || 'Failed to remove agent from map');
            }
        } catch (err) {
            console.error('Error removing agent from map:', err);
            setError('Failed to remove agent from map. Please try again.');
        }

        setIsLoading(false);
    }

    const handleMovementStyleConfirm = (movementMode: MOVEMENT_MODE) => {
        if (!pendingPlacementAgent) return;

        setSelectedAgentForPlacement({
            agent: pendingPlacementAgent.agent,
            allowedMaps: pendingPlacementAgent.allowedMaps,
            movementMode: movementMode
        });
        setPendingPlacementAgent(null);
        if (!isDarkMode) {
            setActiveTab('map');
        }
    };

    const handleUploadImage = async (agent: StoredAgent, sprite: {url: string, height: number} | File) => {
        let response: Response | null = null;
        const isFile = sprite instanceof File;
        setIsLoading(true);
        if (!isFile) {
            response = await bffAuthFetch('/api/agents', {
                method: 'PUT',
                body: JSON.stringify({
                    url: agent.url,
                    spriteUrl: sprite.url,
                    spriteHeight: sprite.height,
                }),
            });
            if (response && response.ok) {
                const result = await response.json();
                if (result.success) {
                    const updatedAgentData = { spriteUrl: result.agent.spriteUrl, spriteHeight: result.agent.spriteHeight };
                    console.log('Image Changed!: ', agent.card.name, agent.spriteUrl, result.agent.spriteUrl, result.agent.spriteHeight);
                    updateStoredAgent(agent.url, updatedAgentData);
                    updateAgent(agent.url, updatedAgentData);
                }
            }
        } else {
            const formData = new FormData();
            formData.append('image', sprite as File);
            formData.append('agentUrl', agent.url);
            response = await bffAuthFetch('/api/agents/upload-image', {
                method: 'POST',
                body: formData,
            });
            if (response && response.ok) {
                const result = await response.json();
                const updatedAgentData = { spriteUrl: result.spriteUrl, spriteHeight: result.spriteHeight };
                updateStoredAgent(agent.url, updatedAgentData);
                updateAgent(agent.url, updatedAgentData);
            }
        }
        setIsLoading(false);
    }

    return (
        <BaseTabContent isActive={isActive} className={isDarkMode ? 'dark bg-[#2F333B]' : 'bg-white'}>
            <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-[30px] overflow-y-auto scrollbar-hide overflow-x-hidden font-manrope min-h-0">
                <div className="flex flex-col gap-4 px-5">
                    <p className={cn("text-xl font-bold text-center", isDarkMode ? 'text-white' : 'text-black')}>Place your Agent to AINSpace</p>
                    <CreateAgentSection isDarkMode={isDarkMode} />
                    <ImportAgentSection handleImportAgent={handleImportAgent} isLoading={isLoading} isDarkMode={isDarkMode} />
                    {error && <div className="mt-2 text-sm text-red-600">⚠️ {error}</div>}
                </div>
                <div className="flex justify-end px-5 -mb-2">
                    <Button
                        type="small"
                        variant="ghost"
                        onClick={handleRefreshAgents}
                        disabled={isRefreshing}
                        className="mx-0 h-fit py-1"
                    >
                        {isRefreshing ? 'Refreshing…' : '↻ Refresh'}
                    </Button>
                </div>
                <ImportedAgentList
                    agents={agents}
                    onPlaceAgent={handlePlaceAgent}
                    onUnplaceAgent={handleUnplaceAgent}
                    onRemoveAgent={handleRemoveAgent}
                    onUploadImage={handleUploadImage}
                    isDarkMode={isDarkMode}
                />
            </div>
            <LoadingModal open={isLoading} isDarkMode={isDarkMode} />
            <HolderModal open={isHolderModalOpen} onOpenChange={setIsHolderModalOpen} isDarkMode={isDarkMode}/>

            {/* Movement Style Modal */}
            {pendingPlacementAgent && (
                isDarkMode ? (
                    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/50">
                        <MovementStyleModal
                            onConfirm={handleMovementStyleConfirm}
                            initialStyle={MOVEMENT_MODE.STATIONARY}
                            isDarkMode={isDarkMode}
                        />
                    </div>
                ) : (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
                        <MovementStyleModal
                            onConfirm={handleMovementStyleConfirm}
                            initialStyle={MOVEMENT_MODE.STATIONARY}
                        />
                    </div>
                )
            )}
        </BaseTabContent>
    );
}
