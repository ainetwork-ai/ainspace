'use client';

import { useEffect, useRef, useCallback } from 'react';
import { useAgentStore } from '@/stores';
import { useVillageStore } from '@/stores/useVillageStore';
import { StoredAgent } from '@/lib/storage';
import { worldToGrid } from '@/lib/village-utils';
import { DEFAULT_MOVEMENT_MODE } from '@/constants/game';

interface UseAgentLoaderOpts {
  isCurrentVillageLoaded: boolean;
  isPositionValid: (x: number, y: number) => boolean;
  findAvailableSpawnPosition: (center: { x: number; y: number }) => { x: number; y: number } | null;
}

/**
 * 에이전트 로딩 전용 hook.
 *
 * loadedVillages 변경을 감지하고, 해당 마을의 에이전트만 스폰한다.
 * 아직 로드되지 않은 마을의 에이전트는 대기했다가 해당 마을 로드 후 스폰된다.
 */
export function useAgentLoader({
  isCurrentVillageLoaded,
  isPositionValid,
  findAvailableSpawnPosition,
}: UseAgentLoaderOpts): void {
  // 전체 에이전트 목록 (마을별 fetch로 점진적 누적)
  const allAgentsRef = useRef<StoredAgent[]>([]);
  // 이미 스폰한 에이전트 URL 추적 (중복 방지)
  const spawnedUrlsRef = useRef<Set<string>>(new Set());
  // 이미 fetch한 마을 slug 추적 (중복 fetch 방지)
  const fetchedVillagesRef = useRef<Set<string>>(new Set());
  // fetch 실패 횟수 추적 (무한 재시도 방지)
  const fetchFailCountRef = useRef<Map<string, number>>(new Map());
  const retryTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const MAX_FETCH_RETRIES = 3;

  const loadedVillages = useVillageStore((s) => s.loadedVillages);
  const currentVillageSlug = useVillageStore((s) => s.currentVillageSlug);
  const { spawnAgent } = useAgentStore();

  const spawnReadyAgentsRef = useRef<() => void>(() => {});

  const spawnReadyAgents = useCallback(() => {
    const currentLoadedVillages = useVillageStore.getState().loadedVillages;
    const getVillageSlugAtGrid = useVillageStore.getState().getVillageSlugAtGrid;
    const existingAgents = useAgentStore.getState().agents;
    const existingUrlSet = new Set(existingAgents.map((agent) => agent.agentUrl));

    // Sync spawnedUrlsRef with store in case agents were reset or unplaced
    spawnedUrlsRef.current.forEach((url) => {
      if (!existingUrlSet.has(url)) {
        spawnedUrlsRef.current.delete(url);
      }
    });

    for (const agentData of allAgentsRef.current) {
      // 이미 스폰했으면 skip
      if (spawnedUrlsRef.current.has(agentData.url)) continue;

      const { url, card, state, spriteUrl, spriteHeight, backendUuid, commonAgentId } = agentData;
      if (state?.x === undefined || state?.y === undefined) continue;

      // 에이전트의 마을 결정
      let mapName = state.mapName;
      if (!mapName) {
        const { gridX, gridY } = worldToGrid(state.x, state.y);
        mapName = getVillageSlugAtGrid(gridX, gridY);
        // gridIndex에도 없으면 아직 해당 마을 정보가 로드되지 않은 것 → 대기
        if (!mapName) continue;
      }

      // 해당 마을이 아직 로드되지 않았으면 skip (다음 loadedVillages 변경 시 재시도)
      if (!currentLoadedVillages.has(mapName)) continue;

      // 기존 스토어에 이미 있으면 skip
      if (existingUrlSet.has(url)) {
        spawnedUrlsRef.current.add(url);
        continue;
      }

      // 위치 검증 + 스폰
      let spawnX = state.x;
      let spawnY = state.y;

      if (!isPositionValid(spawnX, spawnY)) {
        const validPosition = findAvailableSpawnPosition({ x: spawnX, y: spawnY });
        if (!validPosition) {
          // 스폰 불가 — 다음 기회에 재시도
          continue;
        }
        spawnX = validPosition.x;
        spawnY = validPosition.y;
      }

      // Migration logic for spawn position and movement mode
      const migratedState = {
        ...state,
        spawnX: state.spawnX ?? spawnX,
        spawnY: state.spawnY ?? spawnY,
        mapName: mapName,
        movementMode: state.movementMode ?? DEFAULT_MOVEMENT_MODE,
      };

      const agentId = `a2a-deployed-${Date.now()}-${Math.random()}`;

      spawnAgent({
        id: agentId,
        name: card.name || 'Deployed Agent',
        color: state.color,
        behavior: 'random',
        x: spawnX,
        y: spawnY,
        agentUrl: url,
        lastMoved: Date.now(),
        moveInterval: state.moveInterval || 800,
        skills: card.skills,
        backendUuid: backendUuid,
        ...(commonAgentId ? { commonAgentId } : {}),
        spriteUrl: spriteUrl,
        spriteHeight: spriteHeight || 40,
        spawnX: migratedState.spawnX,
        spawnY: migratedState.spawnY,
        mapName: migratedState.mapName,
        movementMode: migratedState.movementMode,
      });

      existingUrlSet.add(url);
      spawnedUrlsRef.current.add(url);
    }
  }, [isPositionValid, findAvailableSpawnPosition, spawnAgent]);

  // ref를 항상 최신 콜백으로 유지
  spawnReadyAgentsRef.current = spawnReadyAgents;

  const fetchAgentsForVillagesRef = useRef<(villageSlugs: string[]) => Promise<void>>(async () => {});

  /** 마을 목록에 해당하는 에이전트를 fetch하고 allAgentsRef에 누적 */
  const fetchAgentsForVillages = useCallback(async (villageSlugs: string[]) => {
    const isDev = process.env.NEXT_PUBLIC_ENABLE_PERF_MARKS === 'true';
    const newSlugs = villageSlugs.filter(s =>
      !fetchedVillagesRef.current.has(s) &&
      (fetchFailCountRef.current.get(s) ?? 0) < MAX_FETCH_RETRIES
    );
    if (newSlugs.length === 0) return;

    // fetch 전에 마킹하여 중복 방지
    newSlugs.forEach(s => fetchedVillagesRef.current.add(s));

    const scheduleRetry = (reason: string) => {
      const retryable: string[] = [];
      let maxAttempts = 1;
      newSlugs.forEach(s => {
        fetchedVillagesRef.current.delete(s);
        const attempts = (fetchFailCountRef.current.get(s) ?? 0) + 1;
        fetchFailCountRef.current.set(s, attempts);
        if (attempts < MAX_FETCH_RETRIES) {
          retryable.push(s);
          maxAttempts = Math.max(maxAttempts, attempts);
        }
      });
      console.error(`[useAgentLoader] ${reason}`, { villages: newSlugs, retrying: retryable });
      if (retryable.length > 0) {
        const timer = setTimeout(() => {
          retryTimersRef.current.delete(timer);
          void fetchAgentsForVillagesRef.current(retryable);
        }, maxAttempts * 2000);
        retryTimersRef.current.add(timer);
      }
    };

    try {
      if (isDev) performance.mark('agents-fetch-start');
      const response = await fetch(`/api/agents?villages=${encodeURIComponent(newSlugs.join(','))}`);
      if (!response.ok) {
        scheduleRetry(`Failed to load deployed agents (HTTP ${response.status})`);
        return;
      }

      const data = await response.json();
      if (isDev) {
        performance.mark('agents-fetch-end');
        performance.measure(`⏱ agents fetch (${newSlugs.join(',')})`, 'agents-fetch-start', 'agents-fetch-end');
      }
      if (!data.success || !Array.isArray(data.agents)) {
        scheduleRetry('Invalid agents data from API');
        return;
      }

      // 성공 시 실패 카운터 초기화
      newSlugs.forEach(s => fetchFailCountRef.current.delete(s));

      const deployedAgents = data.agents.filter((a: StoredAgent) => a.isPlaced);

      // 기존 목록에 점진적 누적 (중복 URL 방지)
      const existingUrls = new Set(allAgentsRef.current.map(a => a.url));
      const newAgents = deployedAgents.filter((a: StoredAgent) => !existingUrls.has(a.url));
      allAgentsRef.current = [...allAgentsRef.current, ...newAgents];

      if (isDev) performance.mark('agents-spawn-start');
      spawnReadyAgentsRef.current();
      if (isDev) {
        performance.mark('agents-spawn-end');
        performance.measure(`⏱ agents spawn (${newAgents.length} new)`, 'agents-spawn-start', 'agents-spawn-end');
      }
    } catch (error) {
      scheduleRetry(`Error fetching agents: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, []);

  fetchAgentsForVillagesRef.current = fetchAgentsForVillages;

  useEffect(() => {
    const timers = retryTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // 현재 마을 로드 완료 및 loadedVillages 변경 시: 로드된 모든 미조회 마을 에이전트 fetch + 대기 중 스폰
  useEffect(() => {
    if (!isCurrentVillageLoaded) return;

    const candidateSlugs = new Set<string>();
    if (currentVillageSlug) {
      candidateSlugs.add(currentVillageSlug);
    }
    loadedVillages.forEach((_, slug) => {
      candidateSlugs.add(slug);
    });

    const newVillages: string[] = [];
    candidateSlugs.forEach((slug) => {
      if (!fetchedVillagesRef.current.has(slug)) {
        newVillages.push(slug);
      }
    });

    if (newVillages.length > 0) {
      void fetchAgentsForVillages(newVillages);
    }
    spawnReadyAgents();
  }, [isCurrentVillageLoaded, currentVillageSlug, loadedVillages, spawnReadyAgents, fetchAgentsForVillages]);
}
