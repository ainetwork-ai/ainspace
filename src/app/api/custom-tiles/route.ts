import { NextRequest, NextResponse } from 'next/server';
import { saveCustomTiles, getCustomTiles, TileLayers } from '@/lib/storage';
import { canBuildOnMap, isCaller } from '@/lib/auth/permissions';
import { sanitizeDeletedTileKeys, sanitizeTileLayers } from '@/lib/build-mode';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId') || 'global';

    const customTilesData = await getCustomTiles(userId);

    if (!customTilesData) {
      return NextResponse.json({
        tiles: {
          layer0: {},
          layer1: {},
          layer2: {}
        },
        lastUpdated: new Date().toISOString(),
        isDefault: true
      });
    }

    return NextResponse.json({
      tiles: customTilesData.tiles,
      lastUpdated: customTilesData.lastUpdated,
      isDefault: false
    });
  } catch (error) {
    console.error('Error in GET /api/custom-tiles:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, customTiles, deletedKeys, mapName, replace } = body;

    if (!userId || !customTiles || typeof customTiles !== 'object') {
      return NextResponse.json(
        { error: 'Invalid request data. userId and customTiles object are required' },
        { status: 400 }
      );
    }

    const tileLayers = customTiles as Partial<TileLayers>;
    if (!tileLayers.layer0 && !tileLayers.layer1 && !tileLayers.layer2) {
      return NextResponse.json(
        { error: 'Invalid tiles structure. Expected layer0, layer1, layer2 properties' },
        { status: 400 }
      );
    }

    const caller = await isCaller(userId);
    if (!caller.allowed) {
      return NextResponse.json({ error: caller.reason }, { status: caller.status ?? 403 });
    }

    // Optional map-level build permission check
    if (mapName) {
      const buildCheck = await canBuildOnMap(userId, mapName);
      if (!buildCheck.allowed) {
        return NextResponse.json(
          { error: buildCheck.reason || `No permission to build on ${mapName}` },
          { status: buildCheck.status ?? 403 }
        );
      }
    }

    const sanitizedTiles = sanitizeTileLayers(tileLayers);
    const sanitizedDeleted = sanitizeDeletedTileKeys(deletedKeys);

    const saved = await saveCustomTiles(userId, sanitizedTiles, {
      deletedKeys: sanitizedDeleted,
      replace: replace === true,
    });

    const tileCount =
      Object.keys(sanitizedTiles.layer0).length +
      Object.keys(sanitizedTiles.layer1).length +
      Object.keys(sanitizedTiles.layer2).length;
    const deletedCount =
      sanitizedDeleted.layer0.length +
      sanitizedDeleted.layer1.length +
      sanitizedDeleted.layer2.length;

    return NextResponse.json({
      success: true,
      tileCount,
      deletedCount,
      tiles: saved.tiles,
      savedAt: saved.lastUpdated
    });
  } catch (error) {
    console.error('Error in POST /api/custom-tiles:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, layer, keys, mapName } = body;

    if (!userId || (layer !== 0 && layer !== 1 && layer !== 2) || !Array.isArray(keys)) {
      return NextResponse.json(
        { error: 'Invalid request data. userId, layer (0|1|2), and keys[] are required' },
        { status: 400 }
      );
    }

    const caller = await isCaller(userId);
    if (!caller.allowed) {
      return NextResponse.json({ error: caller.reason }, { status: caller.status ?? 403 });
    }

    if (mapName) {
      const buildCheck = await canBuildOnMap(userId, mapName);
      if (!buildCheck.allowed) {
        return NextResponse.json(
          { error: buildCheck.reason || `No permission to build on ${mapName}` },
          { status: buildCheck.status ?? 403 }
        );
      }
    }

    const layerKey = `layer${layer}` as 'layer0' | 'layer1' | 'layer2';
    const deletedKeys = sanitizeDeletedTileKeys({ [layerKey]: keys });
    const saved = await saveCustomTiles(
      userId,
      { layer0: {}, layer1: {}, layer2: {} },
      { deletedKeys }
    );

    return NextResponse.json({
      success: true,
      deletedCount: deletedKeys[layerKey].length,
      tiles: saved.tiles,
      savedAt: saved.lastUpdated
    });
  } catch (error) {
    console.error('Error in DELETE /api/custom-tiles:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
