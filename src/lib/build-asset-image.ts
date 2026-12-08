import sharp from 'sharp';

function colorDistanceSq(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
    const dr = r1 - r2;
    const dg = g1 - g2;
    const db = b1 - b2;
    return dr * dr + dg * dg + db * db;
}

function isMagentaChroma(r: number, g: number, b: number): boolean {
    // Pure or slightly compressed magenta (#FF00FF) has high R & B and low G
    return r >= 150 && b >= 150 && g <= 130 && r - g >= 60 && b - g >= 60;
}

/**
 * Estimate dominant background RGB from the outer border ring of the image.
 * Quantizes to 16-step buckets so slight compression noise clusters together cleanly.
 */
function estimateBorderColor(data: Buffer, width: number, height: number): { r: number; g: number; b: number } {
    const buckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
    const sample = (x: number, y: number) => {
        const idx = (y * width + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const bucket = buckets.get(key);
        if (bucket) {
            bucket.count += 1;
            bucket.rSum += r;
            bucket.gSum += g;
            bucket.bSum += b;
        } else {
            buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
        }
    };

    const margin = Math.max(2, Math.min(6, Math.floor(Math.min(width, height) * 0.02)));
    for (let x = 0; x < width; x++) {
        for (let m = 0; m < margin; m++) {
            sample(x, m);
            sample(x, height - 1 - m);
        }
    }
    for (let y = margin; y < height - margin; y++) {
        for (let m = 0; m < margin; m++) {
            sample(m, y);
            sample(width - 1 - m, y);
        }
    }

    let best = { count: 0, rSum: 255, gSum: 255, bSum: 255 };
    for (const bucket of buckets.values()) {
        if (bucket.count > best.count) {
            best = bucket;
        }
    }
    if (best.count === 0) return { r: 255, g: 255, b: 255 };
    return {
        r: Math.round(best.rSum / best.count),
        g: Math.round(best.gSum / best.count),
        b: Math.round(best.bSum / best.count),
    };
}

/**
 * Remove the outer background of a generated RPG item sprite via border-connected
 * flood fill, despill any magenta chroma fringe, feather transition edges, and
 * tightly crop to the foreground object with small transparent padding.
 */
export async function removeBackgroundToTransparentPng(input: Buffer): Promise<Buffer> {
    const { data, info } = await sharp(input)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

    const { width, height } = info;
    const totalPixels = width * height;
    const out = Buffer.from(data);

    // If the input already has substantial real transparency (>10%), preserve it and just trim cleanly.
    let existingTransparent = 0;
    for (let i = 3; i < out.length; i += 4) {
        if (out[i] < 16) existingTransparent++;
    }
    if (existingTransparent / totalPixels > 0.1) {
        return sharp(out, { raw: { width, height, channels: 4 } })
            .png({ compressionLevel: 9 })
            .toBuffer();
    }

    const bg = estimateBorderColor(out, width, height);
    const borderIsMagenta = isMagentaChroma(bg.r, bg.g, bg.b);

    // Thresholds: chroma-key magenta tolerates wider compression variance cleanly.
    const hardThresholdSq = borderIsMagenta ? 92 * 92 : 48 * 48;
    const softThresholdSq = borderIsMagenta ? 130 * 130 : 72 * 72;

    const visited = new Uint8Array(totalPixels);
    const isBg = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    let head = 0;
    let tail = 0;

    const matchesBg = (pixelIdx: number): boolean => {
        const i = pixelIdx * 4;
        const r = out[i];
        const g = out[i + 1];
        const b = out[i + 2];
        if (borderIsMagenta && isMagentaChroma(r, g, b)) return true;
        return colorDistanceSq(r, g, b, bg.r, bg.g, bg.b) <= hardThresholdSq;
    };

    const enqueueIfBg = (x: number, y: number) => {
        const idx = y * width + x;
        if (visited[idx]) return;
        visited[idx] = 1;
        if (matchesBg(idx)) {
            isBg[idx] = 1;
            queue[tail++] = idx;
        }
    };

    // Seed from all 4 outer edges
    for (let x = 0; x < width; x++) {
        enqueueIfBg(x, 0);
        enqueueIfBg(x, height - 1);
    }
    for (let y = 1; y < height - 1; y++) {
        enqueueIfBg(0, y);
        enqueueIfBg(width - 1, y);
    }

    // 4-connected BFS flood fill
    let removedCount = 0;
    while (head < tail) {
        const curr = queue[head++];
        removedCount++;
        const x = curr % width;
        const y = (curr - x) / width;

        if (x > 0) enqueueIfBg(x - 1, y);
        if (x + 1 < width) enqueueIfBg(x + 1, y);
        if (y > 0) enqueueIfBg(x, y - 1);
        if (y + 1 < height) enqueueIfBg(x, y + 1);
    }

    // Safety guard: never return an almost completely blank sprite
    if (removedCount === 0 || removedCount / totalPixels > 0.96) {
        return sharp(input).ensureAlpha().png({ compressionLevel: 9 }).toBuffer();
    }

    // Apply transparency to background pixels
    for (let p = 0; p < totalPixels; p++) {
        if (isBg[p]) {
            out[p * 4 + 3] = 0;
        }
    }

    // Feather 1-2px transition pixels adjacent to background and despill chroma halo
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const p = y * width + x;
            if (isBg[p]) continue;
            const touchesBg =
                isBg[p - 1] || isBg[p + 1] || isBg[p - width] || isBg[p + width];
            if (!touchesBg) continue;

            const i = p * 4;
            const r = out[i];
            const g = out[i + 1];
            const b = out[i + 2];
            const distSq = colorDistanceSq(r, g, b, bg.r, bg.g, bg.b);

            if (distSq <= softThresholdSq) {
                const ratio = Math.max(0, Math.min(1, (Math.sqrt(distSq) - Math.sqrt(hardThresholdSq) * 0.7) / (Math.sqrt(softThresholdSq) - Math.sqrt(hardThresholdSq) * 0.7)));
                out[i + 3] = Math.round(out[i + 3] * ratio * 0.65);
            }
            if (borderIsMagenta && r > g + 20 && b > g + 20) {
                // Remove magenta spill on fringe pixels
                const maxChannel = Math.max(g, Math.round((r + b) * 0.35));
                out[i] = Math.min(r, maxChannel);
                out[i + 2] = Math.min(b, maxChannel);
            }
        }
    }

    // Tightly crop to foreground bounding box (+ small padding) so the sprite fills its map footprint nicely
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (out[(y * width + x) * 4 + 3] > 24) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }

    let pipeline = sharp(out, { raw: { width, height, channels: 4 } });
    if (maxX > minX && maxY > minY) {
        const pad = Math.max(4, Math.round(Math.max(maxX - minX, maxY - minY) * 0.04));
        const left = Math.max(0, minX - pad);
        const top = Math.max(0, minY - pad);
        const cropW = Math.min(width - left, maxX - minX + 1 + pad * 2);
        const cropH = Math.min(height - top, maxY - minY + 1 + pad * 2);
        pipeline = pipeline.extract({ left, top, width: cropW, height: cropH });
    }

    return pipeline
        .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 9 })
        .toBuffer();
}

/**
 * Cleanly crop outer margin of generated map tiles (stripping any accidental frame/vignette)
 * and normalize to a crisp 256x256 seamless-ready PNG.
 */
export async function processMapTilePng(input: Buffer): Promise<Buffer> {
    const meta = await sharp(input).metadata();
    const width = meta.width ?? 512;
    const height = meta.height ?? 512;

    // Crop 6% off each edge to remove any border/vignette the diffusion model added
    const insetX = Math.floor(width * 0.06);
    const insetY = Math.floor(height * 0.06);
    const cropW = Math.max(32, width - insetX * 2);
    const cropH = Math.max(32, height - insetY * 2);

    return sharp(input)
        .extract({ left: insetX, top: insetY, width: cropW, height: cropH })
        .resize(256, 256, { fit: 'cover' })
        .png({ compressionLevel: 9 })
        .toBuffer();
}
