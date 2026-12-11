import { TenantConfig } from './tenant-config.types';

/**
 * Espejo mínimo de las políticas de auth-ms para arrancar sin configuración.
 * auth-ms sigue siendo la autoridad; estos valores solo aplican como fallback.
 */
export const DEFAULT_TENANT_CONFIG: TenantConfig = {
  general: { timezone: 'America/Bogota', locale: 'es-CO' },
  features: {
    georreferenciacion: true,
    qr: true,
    notificaciones: true,
  },
  security: {
    maxFailedAttempts: 3,
    lockMinutes: 15,
  },
  limits: {
    maxUsers: 0,
    roles: { LDE: 0 },
    trialDays: 0,
  },
};

export function resolvePath(source: unknown, path: string): unknown {
  if (!source || typeof source !== 'object') return undefined;
  return path.split('.').reduce<unknown>((acc, key) => {
    if (
      acc &&
      typeof acc === 'object' &&
      key in (acc as Record<string, unknown>)
    ) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, source);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function deepMerge<T extends Record<string, any>>(
  ...sources: Array<Record<string, any> | undefined>
): T {
  const result: Record<string, any> = {};

  for (const source of sources) {
    if (!isPlainObject(source)) continue;
    for (const [key, value] of Object.entries(source)) {
      if (isPlainObject(value) && isPlainObject(result[key])) {
        result[key] = deepMerge(result[key], value);
      } else {
        result[key] = value;
      }
    }
  }

  return result as T;
}
