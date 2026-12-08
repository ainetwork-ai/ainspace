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
    onBuildTileClick,
    onBuildEraseAt,
    onBuildStrokeStart,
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
                {/* AI Network 로고: 사이드바 상단 가운데, 심볼 위·워드마크 아래 (Figma logo 2473:2164) */}
                <div className="flex shrink-0 justify-center pt-5">
                    <div className="relative h-[60px] w-[67.5px]" role="img" aria-label="AI Network">
                        <Image
                            src="/logo/ainetwork-symbol-gray.svg"
                            alt=""
                            width={37.2824}
                            height={40.9563}
                            className="absolute top-[-0.47px] left-[15.13px] block max-w-none"
                        />
                        <Image
                            src="/logo/ainetwork-wordmark-gray.svg"
                            alt=""
                            width={67.3489}
                            height={7.16872}
                            className="absolute top-[49.9px] left-[0.15px] block max-w-none"
                        />
                    </div>
                </div>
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
                        isPositionValid={isPositionValid}
                        onBuildTileClick={onBuildTileClick}
                        onBuildEraseAt={onBuildEraseAt}
                        onBuildStrokeStart={onBuildStrokeStart}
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
                </div>
                <MapTab
                    isActive={true}
                    isDesktop={true}
                    isBuildTabActive={activeTab === 'build'}
                    publishedTiles={publishedTiles}
                    customTiles={customTiles}
                    collisionMap={collisionMap}
                    onAgentClick={onAgentClick}
                    HUDOff={HUDOff}
                    onHUDOffChange={onHUDOffChange}
                    isPositionValid={isPositionValid}
                    onPlaceAgentAtPosition={onPlaceAgentAtPosition}
                    onBuildTileClick={onBuildTileClick}
                    onBuildEraseAt={onBuildEraseAt}
                    onBuildStrokeStart={onBuildStrokeStart}
                />
            </div>
        </div>
        </>
    );
}
