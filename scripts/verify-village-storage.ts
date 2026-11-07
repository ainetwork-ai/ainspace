import fs from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { putObject, readObject, listObjects, deleteObject, validAssetKey } from '../src/lib/object-storage';
Object.assign(process.env, JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
async function main() {
    const prefix = `villages/storage-check-${randomUUID()}/`;
    const key = prefix + 'tilesets/한글 test.png';
    const body = Buffer.from([0, 1, 2, 127, 255]);
    try {
        assert.equal(validAssetKey('villages/../secret'), false);
        assert.equal(validAssetKey('private/config'), false);
        const url = await putObject(key, body, 'image/png');
        assert.ok(url.includes('%ED%95%9C%EA%B8%80%20test.png'));
        const object = await readObject(key);
        assert.equal(object?.contentType, 'image/png');
        assert.deepEqual(Buffer.from(object!.body), body);
        assert.deepEqual(await listObjects(prefix), [key]);
        await putObject(key, Buffer.from('updated'), 'application/json');
        assert.equal(Buffer.from((await readObject(key))!.body).toString(), 'updated');
        await deleteObject(key);
        assert.equal(await readObject(key), null);
        assert.deepEqual(await listObjects(prefix), []);
        console.log('PASS: real S3 create/read/list/update/delete, content type, encoded filename, path validation');
    } finally {
        await deleteObject(key);
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
