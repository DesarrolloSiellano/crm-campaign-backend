import { SetMetadata } from '@nestjs/common';

export const ADMIN_ONLY_KEY = 'isAdmin';

/** Exige `isAdmin`/`isSuperAdmin` en el usuario autenticado. */
export const AdminOnly = () => SetMetadata(ADMIN_ONLY_KEY, true);
