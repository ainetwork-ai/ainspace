/**
 * Local development / test fallback cache when S3 object storage is not configured.
 * Production deployments always store generated build assets in S3 (`ainspace-assets`)
 * and serve them through `/api/assets/build-assets/...`.
 */
export interface CachedBuildAssetBinary {
    buffer: Buffer;
    contentType: string;
}

const MAX_LOCAL_ASSETS = 32;
const localBuildAssetCache = new Map<string, CachedBuildAssetBinary>();

export function putLocalBuildAsset(id: string, buffer: Buffer, contentType: string): void {
    if (localBuildAssetCache.size >= MAX_LOCAL_ASSETS) {
        const oldestKey = localBuildAssetCache.keys().next().value;
        if (oldestKey) localBuildAssetCache.delete(oldestKey);
    }
    localBuildAssetCache.set(id, { buffer, contentType });
}

export function getLocalBuildAsset(id: string): CachedBuildAssetBinary | null {
    return localBuildAssetCache.get(id) ?? null;
}

export function deleteLocalBuildAsset(id: string): void {
    localBuildAssetCache.delete(id);
}
