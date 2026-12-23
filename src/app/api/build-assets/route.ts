import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
    ainizeInferenceConfig,
    generateAinizeImage,
    listAinizeImageModels,
} from '@/lib/ainize-inference';
import {
    buildAssetGenerationPrompt,
    type BuildCategory,
    type GeneratedBuildAsset,
} from '@/lib/build-mode';
import {
    processMapTilePng,
    removeBackgroundToTransparentPng,
} from '@/lib/build-asset-image';
import { putObject, usesObjectStorage } from '@/lib/object-storage';
import { addBuildAsset, deleteBuildAsset, getBuildAssets } from '@/lib/storage';
import { hasAdminAccess, isCaller } from '@/lib/auth/permissions';
import { deleteLocalBuildAsset, putLocalBuildAsset } from '@/lib/build-asset-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MODEL_CACHE_TTL_MS = 60_000;
let cachedModels: { at: number; models: Awaited<ReturnType<typeof listAinizeImageModels>> } | null = null;

async function getAvailableModels() {
    if (cachedModels && Date.now() - cachedModels.at < MODEL_CACHE_TTL_MS) {
        return cachedModels.models;
    }
    const models = await listAinizeImageModels();
    cachedModels = { at: Date.now(), models };
    return models;
}

function extensionForContentType(contentType: string): string {
    if (contentType === 'image/jpeg') return 'jpg';
    if (contentType === 'image/webp') return 'webp';
    return 'png';
}

function deriveAssetLabel(rawLabel: unknown, prompt: string): string {
    if (typeof rawLabel === 'string' && rawLabel.trim()) {
        return rawLabel.trim().slice(0, 40);
    }
    const clean = prompt.trim().replace(/\s+/g, ' ');
    return clean.length > 28 ? `${clean.slice(0, 28).trim()}…` : clean;
}

export async function GET() {
    try {
        const [models, assets] = await Promise.all([
            getAvailableModels(),
            getBuildAssets().catch(() => [] as GeneratedBuildAsset[]),
        ]);

        const config = ainizeInferenceConfig();
        return NextResponse.json({
            success: true,
            configured: Boolean(config),
            defaultModel: config?.imageModel ?? models[0]?.id ?? 'qwen-image-2512',
            models,
            assets,
        });
    } catch (error) {
        console.error('Failed to load build assets:', error);
        return NextResponse.json(
            { success: false, error: 'Failed to load build assets' },
            { status: 500 }
        );
    }
}

export async function POST(request: NextRequest) {
    try {
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 });
        }

        const access = await isCaller(typeof body.userId === 'string' ? body.userId : '');
        if (!access.allowed) {
            return NextResponse.json({ success: false, error: access.reason }, { status: access.status ?? 403 });
        }

        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (prompt.length < 2 || prompt.length > 300) {
            return NextResponse.json(
                { success: false, error: 'Prompt must be between 2 and 300 characters' },
                { status: 400 }
            );
        }

        const category: BuildCategory = body.category === 'map' ? 'map' : 'item';
        const transparentBg = typeof body.transparentBg === 'boolean' ? body.transparentBg : category === 'item';
        const rawWidth = Number(body.width);
        const rawHeight = Number(body.height);
        const width = category === 'map' ? 1 : (Number.isInteger(rawWidth) && rawWidth >= 1 && rawWidth <= 6 ? rawWidth : 3);
        const height = category === 'map' ? 1 : (Number.isInteger(rawHeight) && rawHeight >= 1 && rawHeight <= 6 ? rawHeight : 4);
        const userId = typeof body.userId === 'string' && body.userId.trim() ? body.userId.trim().slice(0, 128) : 'anonymous';

        const config = ainizeInferenceConfig();
        if (!config) {
            return NextResponse.json(
                { success: false, error: 'Ainize image generation is not configured on this server' },
                { status: 503 }
            );
        }

        const availableModels = await getAvailableModels();
        const requestedModel = typeof body.model === 'string' ? body.model.trim() : '';
        const allowedModelIds = new Set(availableModels.map((m) => m.id));
        const selectedModel = requestedModel && allowedModelIds.has(requestedModel)
            ? requestedModel
            : (allowedModelIds.has(config.imageModel) ? config.imageModel : availableModels[0]?.id || config.imageModel);

        const styledPrompt = buildAssetGenerationPrompt(prompt, category, transparentBg);
        const { buffer: rawBuffer, model } = await generateAinizeImage(styledPrompt, {
            model: selectedModel,
            size: '512x512',
        });

        const processedBuffer = transparentBg
            ? await removeBackgroundToTransparentPng(rawBuffer)
            : await processMapTilePng(rawBuffer);
        const contentType = 'image/png';

        const assetId = `${category}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        const ext = extensionForContentType(contentType);
        const objectKey = `build-assets/${category}/${assetId}.${ext}`;

        let imageUrl: string;
        if (usesObjectStorage()) {
            await putObject(objectKey, processedBuffer, contentType);
            // Same-origin proxy URL so both production domain and local/staging hosts work cleanly.
            imageUrl = `/api/assets/${objectKey}`;
        } else {
            putLocalBuildAsset(assetId, processedBuffer, contentType);
            imageUrl = `/api/build-assets/${assetId}`;
        }

        const asset: GeneratedBuildAsset = {
            id: assetId,
            category,
            label: deriveAssetLabel(body.label, prompt),
            prompt,
            model,
            image: imageUrl,
            width,
            height,
            createdBy: userId,
            createdAt: Date.now(),
        };

        let catalog: GeneratedBuildAsset[] = [asset];
        try {
            catalog = await addBuildAsset(asset);
        } catch (storageError) {
            console.warn('Build asset metadata storage failed (returning generated asset directly):', storageError);
        }

        return NextResponse.json(
            {
                success: true,
                asset,
                assets: catalog,
            },
            { status: 201 }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to generate build asset';
        console.error('Failed to generate build asset:', message);
        const status = message.includes('not configured') ? 503 : 502;
        return NextResponse.json(
            { success: false, error: message },
            { status }
        );
    }
}

export async function DELETE(request: NextRequest) {
    try {
        const id = request.nextUrl.searchParams.get('id')?.trim() || '';
        if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
            return NextResponse.json({ success: false, error: 'Valid asset id is required' }, { status: 400 });
        }
        const asset = (await getBuildAssets()).find((entry) => entry.id === id);
        const owner = await isCaller(asset?.createdBy ?? '');
        if (!owner.allowed) {
            const admin = await hasAdminAccess(request.nextUrl.searchParams.get('userId') ?? '');
            if (!admin.allowed) {
                return NextResponse.json(
                    { success: false, error: 'Only the creator or an admin can delete this asset' },
                    { status: owner.status ?? 403 }
                );
            }
        }
        deleteLocalBuildAsset(id);
        const assets = await deleteBuildAsset(id);
        return NextResponse.json({ success: true, assets });
    } catch (error) {
        console.error('Failed to delete build asset:', error);
        return NextResponse.json({ success: false, error: 'Failed to delete build asset' }, { status: 500 });
    }
}
