# Consistencia multitenant y sincronización líder ↔ usuario

## Invariantes

1. **Un líder siempre tiene usuario local.** El `_id` del documento en
   `leaders` es el mismo `_id` del documento en `userlocals`.
2. **Un usuario con rol `LDE` siempre tiene líder.** Al crear o actualizar un
   usuario con rol `LDE` se garantiza el líder y su nodo raíz de multinivel
   (nivel 1).
3. **Crear un líder crea su acceso local.** `POST /api/leaders` crea el líder,
   su nodo multinivel y el usuario local con contraseña temporal.
4. **Editar un líder o un usuario sincroniza ambos.** Nombres, apellidos,
   email y celular se replican en líder, usuario local y nodo raíz.
5. **Eliminar un líder desactiva su usuario local**, revoca sus refresh
   tokens y elimina toda su red multinivel (nodos raíz y seguidores) para no
   dejar registros huérfanos. También limpia referencias en eventos y campañas.
6. **El usuario de un líder no se elimina desde Usuarios.** La API responde
   `409 LEADER_USER_REQUIRES_LEADER_DELETE`; debe eliminarse desde Líderes.

## Resolución del tenant

- `TenantMiddleware` toma `company` y `tenantId` del JWT y los publica en un
  `AsyncLocalStorage`.
- `tenantPlugin` agrega `company` + `tenantId` a consultas, actualizaciones,
  borrados y agregaciones. En documentos nuevos fuerza la identidad del
  contexto; un usuario normal no puede mover datos a otro tenant.
- `0000000` ya no es un tenant válido ni un bypass. Los datos históricos se
  migraron al tenant real.
- Los flujos públicos (invitación por QR y carnet digital) resuelven el tenant
  desde el líder padre; nunca desde un valor arbitrario del body.
- La idempotencia se guarda por `tenantId + company + método + ruta + llave`.

## Migración de datos

El script `scripts/migrate-multitenant.js`:

- Asigna el `tenantId` correcto a documentos históricos.
- Corrige los snapshots de campaña embebidos.
- Normaliza las claves de idempotencia.
- Elimina índices únicos legacy (globales o solo por `company`) que impedían
  el aislamiento por tenant.

Uso:

```bash
node scripts/migrate-multitenant.js \
  --company=BPONET --tenant=901620548-2
```

También acepta `MIGRATION_COMPANY`, `MIGRATION_TENANT_ID` y `MONGO_URI` como
variables de entorno. Es idempotente: puede ejecutarse más de una vez.
