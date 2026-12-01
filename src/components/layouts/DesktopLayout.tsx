'use client';

import React from 'react';
import Image from 'next/image';
import ConnectWalletModal from '../ConnectWalletModal';
import { MapPin } from 'lucide-react';
import MapTab from '@/components/tabs/MapTab';
import TempBuildTab from '@/components/tabs/TempBuildTab';
import AgentTab from '@/components/tabs/AgentTab';
import ChatSidebarPanel from '@/components/chat/ChatSidebarPanel';
import PlaceAgentModal from '@/components/PlaceAgentModal';
import DesktopSidebarFooter from '@/components/DesktopSidebarFooter';
import WalletInfo from '@/components/WalletInfo';
import { Z_INDEX_OFFSETS } from '@/constants/common';
import { LayoutProps } from './MobileLayout';
import { useGameStateStore, useUIStore, useUserStore } from '@/stores';
import { useVillageStore } from '@/stores/useVillageStore';

export default function DesktopLayout({
    activeTab,
    setActiveTab,
    HUDOff,
    onHUDOffChange,
    publishedTiles,
    customTiles,
    collisionMap,
    onAgentClick,
    isPositionValid,
    onPlaceAgentAtPosition,
    setCustomTiles,
    setPublishedTiles,
    isPublishing,
    publishStatus,
    userId,
    onPublishTiles,
}: LayoutProps) {
    // Logged in via wallet, email (EPIC20), or kiosk (EPIC18) — any backend session.
    const isLoggedIn = useUserStore((s) => s.isLoggedIn());
    const { worldPosition } = useGameStateStore();
    const currentVillageName = useVillageStore((s) => s.currentVillage?.name);
    // Shared global wallet modal — used by both the Login button and the chat
    // send button (ChatBox opens it via the store when an unauthed user sends).
    const { selectedAgentForPlacement, setSelectedAgentForPlacement, isWalletModalOpen, setWalletModalOpen } = useUIStore();

    return (
        <>
        <ConnectWalletModal open={isWalletModalOpen} onOpenChange={setWalletModalOpen} isDarkMode={true} />
        <div className="flex h-screen w-full bg-gray-100">
            {/* 왼쪽 사이드바 */}
            <div className="relative flex w-[440px] flex-col bg-[#2F333B] overflow-hidden" style={{ zIndex: Z_INDEX_OFFSETS.UI }}>
                {/* 탭 콘텐츠 영역 */}
                <div className="relative flex-1 min-h-0 overflow-hidden">
                    {activeTab === 'chat' && <ChatSidebarPanel />}
                    <TempBuildTab
                        isActive={activeTab === 'build'}
                        isDarkMode={true}
                        publishedTiles={publishedTiles}
                        customTiles={customTiles}
                        setCustomTiles={setCustomTiles}
                        setPublishedTiles={setPublishedTiles}
                        isPublishing={isPublishing}
                        publishStatus={publishStatus}
                        userId={userId}
                        onPublishTiles={onPublishTiles}
                    />
                    <AgentTab
                        isActive={activeTab === 'agent'}
                        isDarkMode={true}
                    />
                    {/* 데스크탑: PlaceAgentModal 사이드바 오버레이 */}
                    {selectedAgentForPlacement && (
                        <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/50">
                            <PlaceAgentModal
                                allowedMaps={selectedAgentForPlacement.allowedMaps}
                                isDarkMode={true}
                                onCancel={() => setSelectedAgentForPlacement(null)}
                            />
                        </div>
                    )}
                </div>
                {/* DesktopSidebarFooter */}
                {!HUDOff && (
                    <DesktopSidebarFooter
                        activeTab={activeTab}
                        onTabChange={setActiveTab}
                    />
                )}
            </div>
            {/* 오른쪽 맵 */}
            <div className="relative flex-1">
                {/* 정보 바: 맵 우측 상단, 가로 배치 */}
                <div
                    className="absolute top-4 right-4 flex items-center gap-2"
                    style={{ zIndex: Z_INDEX_OFFSETS.UI }}
                >
                    {/* Area 정보 */}
                    <div className="inline-flex flex-row items-center gap-2 rounded-lg bg-black/50 backdrop-blur-[6px] px-3 py-1.5">
                        <MapPin size={16} className="text-[#C0A9F1]" />
                        <p className="text-xs font-bold">
                            <span className="text-[#C0A9F1]">Area: </span>
                            <span className="text-white">{worldPosition ? (currentVillageName || 'Unknown') : 'Unknown'}</span>
                            {worldPosition && <span className="text-[#CAD0D7]"> [{worldPosition.x}, {worldPosition.y}]</span>}
                        </p>
                    </div>
                    {/* 지갑 상태 */}
                    {isLoggedIn ? (
                        <WalletInfo />
                    ) : (
                        <button
                            onClick={() => setWalletModalOpen(true)}
                            className="inline-flex cursor-pointer flex-row items-center gap-2 rounded-lg bg-[#7F4FE8] p-2 px-4"
                        >
                            <p className="text-sm font-bold text-white">Login</p>
                        </button>
                    )}
                    {/* AI Network 로고: 심볼 위, 워드마크 아래 (Figma logo 2457:2210) */}
                    <div className="flex h-10 shrink-0 flex-col items-center justify-center">
                        <div className="relative h-[40.62px] w-[45px]" role="img" aria-label="AI Network">
                            <Image
                                src="/logo/ainetwork-symbol.svg"
                                alt=""
                                width={24.8549}
                                height={27.3042}
                                className="absolute top-0 left-[10.09px] block max-w-none"
                            />
                            <Image
                                src="/logo/ainetwork-wordmark.svg"
                                alt=""
                                width={44.8993}
                                height={4.77924}
                                className="absolute top-[33.58px] left-[0.1px] block max-w-none"
                            />
                        </div>
                    </div>
                </div>
                <MapTab
                    isActive={true}
                    isDesktop={true}
                    publishedTiles={publishedTiles}
                    customTiles={customTiles}
                    collisionMap={collisionMap}
                    onAgentClick={onAgentClick}
                    HUDOff={HUDOff}
                    onHUDOffChange={onHUDOffChange}
                    isPositionValid={isPositionValid}
                    onPlaceAgentAtPosition={onPlaceAgentAtPosition}
                />
            </div>
        </div>
        </>
    );
}
