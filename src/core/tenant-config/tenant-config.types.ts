export interface TenantConfig {
  tenantId?: string | null;
  company?: string | null;
  isActive?: boolean;
  version?: number;
  updatedAt?: string | null;
  general?: {
    timezone?: string;
    locale?: string;
  };
  features?: Record<string, boolean>;
  security?: {
    maxFailedAttempts?: number;
    lockMinutes?: number;
  };
  limits?: {
    maxUsers?: number;
    roles?: Record<string, number>;
    trialDays?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface TenantConfigCacheEntry {
  config: TenantConfig;
  version: number;
  fetchedAt: number;
}

export interface ResolvedTenantConfig {
  config: TenantConfig;
  resolved: boolean;
  fromCache: boolean;
}
