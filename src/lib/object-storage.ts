import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
    ListObjectsV2Command
} from '@aws-sdk/client-s3';

let client: S3Client | undefined;
export const usesObjectStorage = () => !!process.env.S3_ENDPOINT;
function store() {
    if (!process.env.S3_BUCKET || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) {
        throw new Error('Object storage is not configured');
    }
    client ??= new S3Client({
        endpoint: process.env.S3_ENDPOINT,
        region: process.env.S3_REGION || 'us-east-1',
        forcePathStyle: true,
        credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
    });
    return { client, Bucket: process.env.S3_BUCKET };
}
export function validAssetKey(key: string): boolean {
    return (
        /^villages\//.test(key) &&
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
export async function readObject(key: string) {
    validate(key);
    const { client, Bucket } = store();
    try {
        return await client.send(new GetObjectCommand({ Bucket, Key: key }));
    } catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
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
