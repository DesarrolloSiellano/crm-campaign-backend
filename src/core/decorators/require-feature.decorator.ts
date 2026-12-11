import { SetMetadata } from '@nestjs/common';

export const REQUIRE_FEATURE_KEY = 'requireFeature';

/**
 * Exige que una o varias políticas `features.*` estén habilitadas para el
 * tenant del usuario autenticado.
 */
export const RequireFeature = (...features: string[]) =>
  SetMetadata(REQUIRE_FEATURE_KEY, features);
