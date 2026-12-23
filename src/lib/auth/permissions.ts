import { headers } from 'next/headers';
import { getUserPermissions } from './storage';
import { FeaturePermissions } from '@/types/auth';
import { checkCaller } from './caller';

/** `status` is the HTTP status for a refusal: 401 lets the browser refresh its token and retry. */
export interface AccessCheck { allowed: boolean; reason?: string; status?: 401 | 403 }

const SIGN_IN: AccessCheck = { allowed: false, reason: 'Sign in to continue', status: 401 };
const NOT_YOU: AccessCheck = { allowed: false, reason: 'You are signed in as a different user', status: 403 };

async function isAdminVerifiedRequest(): Promise<boolean> {
  try {
    const headerList = await headers();
    return headerList.get('x-admin-verified') === 'true';
  } catch {
    return false;
  }
}

/** The caller is the signed-in owner of `userId`, or the admin dashboard. */
export async function isCaller(userId: string): Promise<AccessCheck> {
  if (await isAdminVerifiedRequest()) return { allowed: true };
  try {
    const caller = await checkCaller(userId);
    return caller === 'match' ? { allowed: true } : caller === 'signed_out' ? SIGN_IN : NOT_YOU;
  } catch (error) {
    console.error('Caller check error:', error);
    return { allowed: false, reason: 'Could not confirm your session. Try again.', status: 403 };
  }
}

/** Only the admin dashboard, which proves itself with the shared secret. */
export async function isAdminDashboard(): Promise<AccessCheck> {
  return (await isAdminVerifiedRequest()) ? { allowed: true } : { allowed: false, reason: 'Admin access required', status: 403 };
}

/**
 * Check if user has a specific permission
 */
export async function checkUserPermission(
  userId: string,
  permissionCheck: (permissions: FeaturePermissions) => boolean
): Promise<AccessCheck> {
  try {
    if (await isAdminVerifiedRequest()) {
      return { allowed: true };
    }

    if (!userId) {
      return {
        allowed: false,
        reason: 'User ID is required',
      };
    }

    const caller = await isCaller(userId);
    if (!caller.allowed) return caller;

    const userPermissions = await getUserPermissions(userId);

    if (!userPermissions) {
      return {
        allowed: false,
        reason: 'User permissions not found',
      };
    }

    const allowed = permissionCheck(userPermissions.permissions);

    return {
      allowed,
      reason: allowed ? undefined : 'Permission denied',
    };
  } catch (error) {
    console.error('Permission check error:', error);
    return {
      allowed: false,
      reason: 'Permission check failed',
    };
  }
}

/**
 * Check if user can import agents
 */
export async function canImportAgent(userId: string): Promise<AccessCheck> {
  return checkUserPermission(userId, (permissions) => permissions.importAgent === true);
}

/**
 * Check if user can place agents
 * Returns true if:
 * - placeAgent is true (unlimited), OR
 * - placeAgent is a number > 0 (has quota)
 */
export async function canPlaceAgent(
  userId: string,
  currentPlacedCount?: number
): Promise<AccessCheck & { remaining?: number }> {
  try {
    if (await isAdminVerifiedRequest()) {
      return { allowed: true };
    }

    const caller = await isCaller(userId);
    if (!caller.allowed) return caller;

    const userPermissions = await getUserPermissions(userId);

    if (!userPermissions) {
      return {
        allowed: false,
        reason: 'User permissions not found',
      };
    }

    const { placeAgent } = userPermissions.permissions;

    // If placeAgent is true, unlimited placement
    if (placeAgent === true) {
      return { allowed: true };
    }

    // If placeAgent is a number, check quota
    if (typeof placeAgent === 'number') {
      const remaining = placeAgent - (currentPlacedCount || 0);
      if (remaining > 0) {
        return { allowed: true, remaining };
      }
      return {
        allowed: false,
        reason: `Agent placement limit reached (${placeAgent})`,
      };
    }

    return {
      allowed: false,
      reason: 'No agent placement permission',
    };
  } catch (error) {
    console.error('Permission check error:', error);
    return {
      allowed: false,
      reason: 'Permission check failed',
    };
  }
}

/**
 * Check if user can place agents on a specific map
 */
export async function canPlaceAgentOnMap(
  userId: string,
  mapName: string
): Promise<AccessCheck> {
  return checkUserPermission(userId, (permissions) => {
    if (!permissions.placeAllowedMaps) {
      return false;
    }

    // '*' means all maps
    if (permissions.placeAllowedMaps.includes('*')) {
      return true;
    }

    return permissions.placeAllowedMaps.includes(mapName);
  });
}

/**
 * Check if user can build on maps
 */
export async function canBuildOnMap(
  userId: string,
  mapName: string
): Promise<AccessCheck> {
  return checkUserPermission(userId, (permissions) => {
    if (!permissions.mapBuild) {
      return false;
    }

    if (!permissions.buildAllowedMaps) {
      return false;
    }

    // '*' means all maps
    if (permissions.buildAllowedMaps.includes('*')) {
      return true;
    }

    return permissions.buildAllowedMaps.includes(mapName);
  });
}

/**
 * Check if user has admin access
 */
export async function hasAdminAccess(userId: string): Promise<AccessCheck> {
  return checkUserPermission(userId, (permissions) => permissions.adminAccess === true);
}
