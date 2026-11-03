import { getFirebaseStorage } from './firebase';
import { usesObjectStorage, putObject, deleteObject, listObjects, objectUrl } from './object-storage';

const VILLAGE_MAPS_PATH = 'villages';

/**
 * 마을 맵 파일(TMJ)을 GCS에 업로드한다.
 */
export async function uploadVillageMapFile(
  slug: string,
  fileBuffer: Buffer,
  fileName: string,
  contentType: string,
): Promise<string> {
  const filePath = `${VILLAGE_MAPS_PATH}/${slug}/${fileName}`;
  if (usesObjectStorage()) return putObject(filePath, fileBuffer, contentType);
  const storage = getFirebaseStorage();
  const bucket = storage.bucket();
  const file = bucket.file(filePath);

  await file.save(fileBuffer, {
    metadata: {
      contentType,
      cacheControl: 'public, max-age=3600',
    },
  });

  return `https://storage.googleapis.com/${bucket.name}/${filePath}`;
}

/**
 * 마을 TMJ 파일을 업로드한다.
 */
export async function uploadVillageTmj(
  slug: string,
  tmjBuffer: Buffer,
): Promise<string> {
  return uploadVillageMapFile(slug, tmjBuffer, 'map.tmj', 'application/json');
}

/**
 * 마을 타일셋 이미지를 업로드한다.
 */
export async function uploadVillageTileset(
  slug: string,
  imageBuffer: Buffer,
  fileName: string,
): Promise<string> {
  const contentType = fileName.endsWith('.png') ? 'image/png' : 'image/webp';
  return uploadVillageMapFile(slug, imageBuffer, `tilesets/${fileName}`, contentType);
}

/**
 * 마을 TSX 파일을 업로드한다.
 */
export async function uploadVillageTsx(
  slug: string,
  tsxBuffer: Buffer,
  fileName: string,
): Promise<string> {
  return uploadVillageMapFile(slug, tsxBuffer, `tilesets/${fileName}`, 'application/xml');
}

/**
 * 마을의 타일셋 베이스 URL을 반환한다.
 */
export function getVillageTilesetBaseUrl(bucketName: string, slug: string): string {
  return `https://storage.googleapis.com/${bucketName}/${VILLAGE_MAPS_PATH}/${slug}/tilesets`;
}

/**
 * 마을 관련 GCS 파일을 모두 삭제한다.
 */
export async function deleteVillageFiles(slug: string): Promise<void> {
  if (usesObjectStorage()) {
    const keys = await listObjects(`${VILLAGE_MAPS_PATH}/${slug}/`);
    await Promise.all(keys.map(deleteObject));
    return;
  }
  const storage = getFirebaseStorage();
  const bucket = storage.bucket();
  const prefix = `${VILLAGE_MAPS_PATH}/${slug}/`;

  const [files] = await bucket.getFiles({ prefix });
  if (files.length > 0) {
    await Promise.all(files.map(file => file.delete()));
  }
}

/**
 * 공유 타일셋 파일을 GCS에 업로드한다.
 */
export async function uploadSharedTileset(
  buffer: Buffer,
  fileName: string,
): Promise<string> {
  const contentType = fileName.endsWith('.tsx')
    ? 'application/xml'
    : fileName.endsWith('.png')
      ? 'image/png'
      : 'image/webp';
  return uploadVillageMapFile('common', buffer, `tilesets/${fileName}`, contentType);
}

/**
 * 공유 타일셋 파일들을 GCS에서 삭제한다.
 */
export async function deleteSharedTilesetFiles(fileNames: string[]): Promise<void> {
  if (usesObjectStorage()) {
    await Promise.all(fileNames.map(name => deleteObject(`${VILLAGE_MAPS_PATH}/common/tilesets/${name}`)));
    return;
  }
  const storage = getFirebaseStorage();
  const bucket = storage.bucket();

  await Promise.all(
    fileNames.map(fileName => {
      const filePath = `${VILLAGE_MAPS_PATH}/common/tilesets/${fileName}`;
      return bucket.file(filePath).delete();
    }),
  );
}

/**
 * 공유 타일셋 파일 목록을 GCS에서 조회한다.
 */
export async function listSharedTilesets(): Promise<{ name: string; fileName: string; url: string }[]> {
  if (usesObjectStorage()) {
    const prefix = `${VILLAGE_MAPS_PATH}/common/tilesets/`;
    return (await listObjects(prefix)).map(name => ({name, fileName: name.slice(prefix.length), url: objectUrl(name)}));
  }
  const storage = getFirebaseStorage();
  const bucket = storage.bucket();
  const prefix = `${VILLAGE_MAPS_PATH}/common/tilesets/`;

  const [files] = await bucket.getFiles({ prefix });
  return files.map(file => ({
    name: file.name,
    fileName: file.name.replace(prefix, ''),
    url: `https://storage.googleapis.com/${bucket.name}/${file.name}`,
  }));
}

/**
 * 루트 타일셋 베이스 URL을 반환한다.
 * 공유 타일셋을 지원하기 위해 villages/ 루트를 반환.
 */
export function getRootTilesetBaseUrl(bucketName: string): string {
  return `https://storage.googleapis.com/${bucketName}/${VILLAGE_MAPS_PATH}`;
}

/** The base used by TMJ references in the active storage backend. */
export function getVillageAssetBaseUrl(): string {
  return usesObjectStorage() ? objectUrl(VILLAGE_MAPS_PATH + '/common').replace(/\/common$/, '')
    : getRootTilesetBaseUrl(getFirebaseStorage().bucket().name);
}
