import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { tenantLocalStorage } from '../database/tenant.context';
import {
  DEFAULT_TENANT_CONFIG,
  deepMerge,
  resolvePath,
} from './tenant-config.defaults';
import {
  ResolvedTenantConfig,
  TenantConfig,
  TenantConfigCacheEntry,
} from './tenant-config.types';

const DEFAULT_TTL_MS = 600_000; // 10 min
const DEFAULT_RPC_TIMEOUT_MS = 3_000;

/**
 * Consumo de las políticas por tenant definidas en auth-ms.
 *
 * Estrategia: caché en memoria por `(tenantId, company)` con TTL, invalidación
 * por `version` y fallback a la caché/defaults locales (fail-open). auth-ms
 * sigue siendo la autoridad de la política.
 */
@Injectable()
export class TenantConfigService {
  private readonly logger = new Logger(TenantConfigService.name);
  private readonly cache = new Map<string, TenantConfigCacheEntry>();
  private readonly ttlMs: number;
  private readonly rpcTimeoutMs: number;

  constructor(
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    private readonly configService: ConfigService,
  ) {
    const ttl = Number(
      this.configService.get<string | number>('TENANT_CONFIG_CACHE_TTL_MS'),
    );
    this.ttlMs = Number.isFinite(ttl) && ttl >= 0 ? ttl : DEFAULT_TTL_MS;

    const rpcTimeout = Number(
      this.configService.get<string | number>('TENANT_CONFIG_RPC_TIMEOUT_MS'),
    );
    this.rpcTimeoutMs =
      Number.isFinite(rpcTimeout) && rpcTimeout > 0
        ? rpcTimeout
        : DEFAULT_RPC_TIMEOUT_MS;
  }

  private resolveScope(
    tenantId?: string,
    company?: string,
  ): { tenantId?: string; company?: string } {
    const store = tenantLocalStorage.getStore();
    return {
      tenantId: tenantId || store?.tenantId,
      company: company || store?.companyId,
    };
  }

  async getConfig(
    tenantId?: string,
    company?: string,
    forceRefresh = false,
  ): Promise<TenantConfig> {
    const { config } = await this.loadConfig(tenantId, company, forceRefresh);
    return config;
  }

  /**
   * Igual que `getConfig` pero indica si la política se pudo resolver
   * realmente (auth-ms respondió o había caché). `resolved: false` significa que
   * se usaron únicamente los defaults locales.
   */
  async getConfigResolved(
    tenantId?: string,
    company?: string,
    forceRefresh = false,
  ): Promise<ResolvedTenantConfig> {
    return this.loadConfig(tenantId, company, forceRefresh);
  }

  private async loadConfig(
    tenantId?: string,
    company?: string,
    forceRefresh = false,
  ): Promise<ResolvedTenantConfig> {
    const scope = this.resolveScope(tenantId, company);
    const { tenantId: tid, company: comp } = scope;
    const key = `${tid ?? ''}::${comp ?? ''}`;
    const cached = this.cache.get(key);
    const now = Date.now();

    if (!forceRefresh && cached && now - cached.fetchedAt < this.ttlMs) {
      return { config: cached.config, resolved: true, fromCache: true };
    }

    const serviceKey = this.configService.get<string>('SERVICE_API_KEY');
    if (!serviceKey) {
      this.logger.warn(
        'SERVICE_API_KEY no configurada; se usan políticas locales por defecto.',
      );
      return this.fallback(cached, key);
    }

    try {
      const response: any = await firstValueFrom(
        this.userClient
          .send(
            { cmd: 'getTenantConfig' },
            {
              serviceKey,
              tenantId: tid,
              company: comp,
            },
          )
          .pipe(timeout(this.rpcTimeoutMs)),
      );

      const raw = response?.data ?? response;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('auth-ms devolvió un formato inesperado');
      }
      if (raw.status === 'Error') {
        throw new Error(String(raw.message ?? 'Error de auth-ms'));
      }

      const merged = deepMerge<TenantConfig>(
        DEFAULT_TENANT_CONFIG,
        raw as Record<string, unknown>,
      );
      merged.tenantId = merged.tenantId ?? tid ?? null;
      merged.company = merged.company ?? comp ?? null;

      const version = Number(merged.version ?? 0);
      this.cache.set(key, { config: merged, version, fetchedAt: now });
      return { config: merged, resolved: true, fromCache: false };
    } catch (error: any) {
      this.logger.warn(
        `No se pudo resolver la política del tenant ${key}: ${error?.message}. ` +
          (cached ? 'Se usa caché previa.' : 'Se usan defaults locales.'),
      );
      const result = this.fallback(cached, key);
      // Evita golpear auth-ms (y esperar el timeout) en cada request durante
      // una caída: los defaults se cachean por una ventana corta.
      if (!result.fromCache && this.ttlMs > 0) {
        const shortTtl = Math.min(30_000, this.ttlMs);
        this.cache.set(key, {
          config: result.config,
          version: 0,
          fetchedAt: Date.now() - Math.max(0, this.ttlMs - shortTtl),
        });
      }
      return result;
    }
  }

  private fallback(
    cached: TenantConfigCacheEntry | undefined,
    key: string,
  ): ResolvedTenantConfig {
    if (cached) {
      return { config: cached.config, resolved: true, fromCache: true };
    }
    if (key !== '::') {
      this.logger.warn(
        `Política del tenant ${key} sin caché; se usan defaults locales.`,
      );
    }
    return {
      config: DEFAULT_TENANT_CONFIG,
      resolved: false,
      fromCache: false,
    };
  }

  async getPolicyValue(
    tenantId: string | undefined,
    company: string | undefined,
    policyKey: string,
    fallback?: unknown,
    forceRefresh = false,
  ): Promise<unknown> {
    const config = await this.getConfig(tenantId, company, forceRefresh);
    const value = resolvePath(config, policyKey);
    if (value !== undefined && value !== null) return value;
    if (fallback !== undefined) return fallback;
    return resolvePath(DEFAULT_TENANT_CONFIG, policyKey);
  }

  /** Límite numérico. `0` (o ausente) = ilimitado. */
  async getLimit(
    tenantId: string | undefined,
    company: string | undefined,
    policyKey: string,
    fallback = 0,
    forceRefresh = false,
  ): Promise<number> {
    const value = await this.getPolicyValue(
      tenantId,
      company,
      policyKey,
      fallback,
      forceRefresh,
    );
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : fallback;
  }

  /** Feature flag booleano del tenant. Fail-open salvo `false` explícito. */
  async can(
    tenantId: string | undefined,
    company: string | undefined,
    featureKey: string,
    fallback = true,
    forceRefresh = false,
  ): Promise<boolean> {
    const value = await this.getPolicyValue(
      tenantId,
      company,
      featureKey,
      fallback,
      forceRefresh,
    );
    return typeof value === 'boolean' ? value : fallback;
  }

  async getTimezone(tenantId?: string, company?: string): Promise<string> {
    const value = await this.getPolicyValue(
      tenantId,
      company,
      'general.timezone',
    );
    return typeof value === 'string' && value ? value : 'America/Bogota';
  }

  async getLocale(tenantId?: string, company?: string): Promise<string> {
    const value = await this.getPolicyValue(
      tenantId,
      company,
      'general.locale',
    );
    return typeof value === 'string' && value ? value : 'es-CO';
  }
}
