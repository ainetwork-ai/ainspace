import fs from 'node:fs/promises';
import path from 'node:path';
import { putObject, listObjects, readObject } from '../src/lib/object-storage';
import assert from 'node:assert/strict';

async function main() {
    if (process.argv[2]) Object.assign(process.env, JSON.parse(await fs.readFile(process.argv[2], 'utf8')));
    const existing = new Set(await listObjects('villages/'));
    let seeded = 0,
        skipped = 0;
    async function visit(dir: string) {
        for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await visit(file);
                continue;
            }
            if (!entry.isFile()) continue;
            const key = path.relative('public', file).split(path.sep).join('/');
            if (existing.has(key)) {
                skipped++;
                continue;
            }
            const type = file.endsWith('.png')
                ? 'image/png'
                : file.endsWith('.webp')
                  ? 'image/webp'
                  : file.endsWith('.tsx')
                    ? 'application/xml'
                    : file.endsWith('.tmj') || file.endsWith('.json')
                      ? 'application/json'
                      : 'application/octet-stream';
            const bytes = await fs.readFile(file);
            await putObject(key, bytes, type);
            assert.deepEqual(Buffer.from(await (await readObject(key))!.Body!.transformToByteArray()), bytes);
            seeded++;
        }
    }
    await visit('public/villages');
    console.log(JSON.stringify({ seeded, skipped, verified: seeded }));
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
