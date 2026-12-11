import { Schema } from 'mongoose';
import { tenantLocalStorage } from './tenant.context';

/**
 * Aislamiento multitenant por `company` + `tenantId`.
 *
 * - En lecturas/escrituras inyecta ambos campos en el filtro.
 * - En agregaciones prepende un `$match` (las agregaciones no pasan por los
 *   hooks normales de query).
 * - En creación/edición fuerza los campos del contexto; un usuario normal no
 *   puede mover un documento a otra empresa/tenant.
 * - SuperAdmin conserva el bypass de lectura y solo se le completan los campos
 *   en documentos nuevos.
 */
export function tenantPlugin(schema: Schema) {
  const queryMethods = [
    'find',
    'findOne',
    'findById',
    'countDocuments',
    'updateOne',
    'updateMany',
    'deleteOne',
    'deleteMany',
    'distinct',
    'findOneAndUpdate',
    'findOneAndDelete',
    'findOneAndReplace',
  ];

  const tenantFilter = (store: {
    companyId: string;
    tenantId: string;
  }): Record<string, string> => {
    // El tenantId es la identidad real. `company` se conserva por
    // compatibilidad con los índices y reportes existentes, pero nunca debe
    // usarse solo para aislar datos.
    const filter: Record<string, string> = { company: store.companyId };
    if (store.tenantId) {
      filter.tenantId = store.tenantId;
    }
    return filter;
  };

  queryMethods.forEach((method) => {
    schema.pre(method as any, function (next) {
      const store = tenantLocalStorage.getStore();
      if (!store) return next();

      const options = (this as any).getOptions?.() ?? {};
      if (store.isSuperAdmin || options?.bypassTenant === true) {
        return next();
      }

      (this as any).where(tenantFilter(store));
      next();
    });
  });

  /**
   * En actualizaciones la identidad tampoco es editable: se fuerza en el
   * `$set` (o en el documento de reemplazo). Los hooks normales de query solo
   * filtran el documento objetivo, no impiden moverlo a otro tenant.
   */
  const identityWriteMethods = [
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'replaceOne',
    'findOneAndReplace',
  ];

  identityWriteMethods.forEach((method) => {
    schema.pre(method as any, function (next) {
      const store = tenantLocalStorage.getStore();
      if (!store || store.isSuperAdmin) return next();

      const update = (this as any).getUpdate?.();
      if (!update) return next();

      const identity: Record<string, string> = {
        company: store.companyId,
      };
      if (store.tenantId) identity.tenantId = store.tenantId;

      if (Array.isArray(update)) {
        update.unshift({ $set: identity });
      } else if (method === 'replaceOne' || method === 'findOneAndReplace') {
        Object.assign(update, identity);
      } else {
        update.$set = { ...(update.$set ?? {}), ...identity };
      }

      (this as any).setUpdate(update);
      next();
    });
  });

  schema.pre('aggregate', function (next) {
    const store = tenantLocalStorage.getStore();
    if (!store) return next();

    const options = (this as any).options ?? {};
    if (store.isSuperAdmin || options?.bypassTenant === true) {
      return next();
    }

    (this as any).pipeline().unshift({ $match: tenantFilter(store) });
    next();
  });

  schema.pre('validate', function (next) {
    const store = tenantLocalStorage.getStore();
    if (!store) return next();

    if (!store.isSuperAdmin) {
      // La identidad del documento siempre la manda el contexto autenticado.
      this.set('company', store.companyId);
      if (store.tenantId) {
        this.set('tenantId', store.tenantId);
      }
    } else if (this.isNew) {
      if (!this.get('company')) {
        this.set('company', store.companyId);
      }
      if (!this.get('tenantId') && store.tenantId) {
        this.set('tenantId', store.tenantId);
      }
    }

    next();
  });

  schema.pre('insertMany', function (next, docs: any) {
    const store = tenantLocalStorage.getStore();
    if (!store) return next();

    const list = Array.isArray(docs) ? docs : [docs];
    for (const doc of list) {
      if (!doc) continue;
      if (!store.isSuperAdmin) {
        doc.company = store.companyId;
        if (store.tenantId) doc.tenantId = store.tenantId;
      } else {
        if (!doc.company) doc.company = store.companyId;
        if (!doc.tenantId && store.tenantId) doc.tenantId = store.tenantId;
      }
    }

    next();
  });
}
