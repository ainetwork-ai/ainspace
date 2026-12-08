import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
    ListObjectsV2Command
} from '@aws-sdk/client-s3';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';

let client: S3Client | undefined;
export const usesObjectStorage = () => !!process.env.S3_ENDPOINT;

// The SDK's default handler keeps 50 sockets and never times a request out. One
// kiosk deployment hit that ceiling: every in-flight GetObject had stalled (clients
// had gone away mid-download), the pool never drained, and thousands of asset
// requests queued until the ingress answered 502 for every map/tileset. Bound
// each request and widen the pool so a few stuck sockets cannot take the route
// down (see readObject for the other half: always drain the body).
const positiveInt = (value: string | undefined, fallback: number) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
};
export const objectStorageLimits = () => ({
    maxSockets: positiveInt(process.env.S3_MAX_SOCKETS, 256),
    connectionTimeoutMs: positiveInt(process.env.S3_CONNECTION_TIMEOUT_MS, 5_000),
    requestTimeoutMs: positiveInt(process.env.S3_REQUEST_TIMEOUT_MS, 30_000)
});

function store() {
    if (!process.env.S3_BUCKET || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) {
        throw new Error('Object storage is not configured');
    }
    if (!client) {
        const limits = objectStorageLimits();
        client = new S3Client({
            endpoint: process.env.S3_ENDPOINT,
            region: process.env.S3_REGION || 'us-east-1',
            forcePathStyle: true,
            credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY },
            requestHandler: {
                connectionTimeout: limits.connectionTimeoutMs,
                requestTimeout: limits.requestTimeoutMs,
                // Without this the handler only logs a warning when the timeout passes.
                throwOnRequestTimeout: true,
                httpAgent: new HttpAgent({ keepAlive: true, maxSockets: limits.maxSockets }),
                httpsAgent: new HttpsAgent({ keepAlive: true, maxSockets: limits.maxSockets })
            }
        });
    }
    return { client, Bucket: process.env.S3_BUCKET };
}
/** Test hook: drop the cached client so a new endpoint/limits take effect. */
export function resetObjectStorageClient() {
    client?.destroy();
    client = undefined;
}
export function validAssetKey(key: string): boolean {
    return (
        /^(villages|build-assets)\//.test(key) &&
        !key.includes('\\') &&
        !/[\x00-\x1f]/.test(key) &&
        key.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
    );
}
function validate(key: string) {
    if (!validAssetKey(key)) throw new Error('Invalid asset path');
}
export function objectUrl(key: string): string {
    validate(key);
    const base = process.env.ASSET_PUBLIC_BASE_URL;
    if (!base) throw new Error('ASSET_PUBLIC_BASE_URL is not configured');
    return `${base.replace(/\/$/, '')}/${key.split('/').map(encodeURIComponent).join('/')}`;
}
export async function putObject(key: string, body: Buffer, contentType: string): Promise<string> {
    validate(key);
    const { client, Bucket } = store();
    await client.send(
        new PutObjectCommand({
            Bucket,
            Key: key,
            Body: body,
            ContentType: contentType,
            CacheControl: 'public, max-age=60'
        })
    );
    return objectUrl(key);
}

export interface StoredObject {
    body: Uint8Array;
    contentType?: string;
    etag?: string;
}

/**
 * Read one object fully into memory. Village assets are small (maps and tileset
 * sheets, a few MB at most); buffering means the pooled socket is released here,
 * no matter what the HTTP response that forwards the bytes does afterwards.
 * `signal` (the incoming request's) cancels the upstream read when the browser
 * leaves before the object arrived.
 */
export async function readObject(key: string, options: { signal?: AbortSignal } = {}): Promise<StoredObject | null> {
    validate(key);
    const { client, Bucket } = store();
    let result;
    try {
        result = await client.send(new GetObjectCommand({ Bucket, Key: key }), { abortSignal: options.signal });
    } catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw error;
    }
    if (!result.Body) return null;
    try {
        const body = await result.Body.transformToByteArray();
        return { body, contentType: result.ContentType, etag: result.ETag };
    } catch (error) {
        // A half-read body must not stay parked on the keep-alive socket.
        (result.Body as { destroy?: (err?: Error) => void }).destroy?.();
        throw error;
    }
}
export async function deleteObject(key: string): Promise<void> {
    validate(key);
    const { client, Bucket } = store();
    await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
}
export async function listObjects(prefix: string): Promise<string[]> {
    if (prefix !== 'villages/') validate(prefix.replace(/\/$/, ''));
    const { client, Bucket } = store();
    const keys: string[] = [];
    let ContinuationToken: string | undefined;
    do {
        const result = await client.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken }));
        keys.push(...(result.Contents ?? []).flatMap((row) => (row.Key ? [row.Key] : [])));
        ContinuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
    } while (ContinuationToken);
    return keys;
}
