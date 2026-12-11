# auth-ms — ambiente develop compartido con api-whatsapp

Este documento deja el CRM Campaign apuntando al **auth-ms del VPS develop**
que ya consume `api-whatsapp`.

## 1. Datos del ambiente

| Dato | Valor |
|---|---|
| VPS develop (api-whatsapp) | `wagent.bponet.com.co` |
| auth-ms TCP | `127.0.0.1:3011` dentro del VPS; `nest_app_auth-ms` en la red Docker |
| Red Docker compartida | `mongo-express_mongo_net` |
| API REST auth-ms | `https://app.bponet.com.co/auth/api` |
| SSO login | `https://auth.bponet.com.co/login` |
| CA de servicios | `BPONet InterService CA` |
| Certificado servidor auth-ms | `CN=app.bponet.com.co` (SAN: `app.bponet.com.co`, `localhost`, `127.0.0.1`) |

`api-whatsapp` usa exactamente este auth-ms y su `.env` tiene:

```env
USER_MS_HOST=127.0.0.1
USER_MS_PORT=3011
TLS_ENABLED=true
JWT_SECRET=<mismo de auth-ms>
JWT_ISSUER=bponet-auth
JWT_AUDIENCE=bponet-apps
SERVICE_API_KEY=<mismo de auth-ms>
TLS_CA_PATH=/ruta/ca.crt
TLS_KEY_PATH=/ruta/api-whatsapp.key
TLS_CERT_PATH=/ruta/api-whatsapp.crt
```

El CRM usa el mismo contrato, con su propio certificado de cliente
(`crm-campaign`).

## 2. Certificados

Hay dos CA locales con el mismo `CN=BPONet InterService CA`, pero **no son la
misma**:

| Directorio | Uso |
|---|---|
| `certws/` | CA y certificados del **ambiente develop** (los usa api-whatsapp) |
| `pki/` | PKI de pruebas local (`server.crt` para un auth-ms local; incluye `crm-campaign.crt/.key` firmados por esa CA de pruebas) |

El `auth-ms` develop usa la CA de `certws/`. Por eso el CRM debe confiar en:

```
/Volumes/KINGSTON/bpo/authentication/certws/ca.crt
```

El certificado de cliente de api-whatsapp (`certws/api-whatsapp.crt/.key`) es
el juego conocido que funciona contra el auth-ms develop. Para el CRM:

- **Ideal:** emitir `crm-campaign.crt/.key` con la CA privada de `certws` en el
  VPS develop y copiarlo a `/opt/cert/apps/crm-campaign/`.
- **Temporal:** usar `certws/api-whatsapp.crt/.key` (misma CA) hasta emitir el
  certificado propio; el servidor normalmente valida la cadena, no el CN.

El `.env` local actual usa el certificado de api-whatsapp y la CA de `certws`:

```env
TLS_CA_PATH=/Volumes/KINGSTON/bpo/authentication/certws/ca.crt
TLS_KEY_PATH=/Volumes/KINGSTON/bpo/authentication/certws/api-whatsapp.key
TLS_CERT_PATH=/Volumes/KINGSTON/bpo/authentication/certws/api-whatsapp.crt
```

En el VPS:

```
/opt/cert/apps/crm-campaign/
  ca.crt                   # copia de certws/ca.crt
  crm-campaign.crt         # emitido con la CA de certws
  crm-campaign.key
```

El `docker-compose.yml` monta ese directorio en solo lectura:

```yaml
volumes:
  - /opt/cert/apps/crm-campaign:/opt/cert/apps/crm-campaign:ro
```

Si el auth-ms tiene `TLS_MUTUAL=true`, el certificado de cliente es
obligatorio; si está en `false`, el servidor lo ignora.

## 3. Configuración del backend

### Opción A — CRM en el mismo VPS develop (recomendado)

El CRM corre en la misma red Docker que auth-ms:

```env
USER_MS_HOST=nest_app_auth-ms
USER_MS_PORT=3011
TLS_ENABLED=true
TLS_CA_PATH=/opt/cert/apps/crm-campaign/ca.crt
TLS_KEY_PATH=/opt/cert/apps/crm-campaign/crm-campaign.key
TLS_CERT_PATH=/opt/cert/apps/crm-campaign/crm-campaign.crt
TLS_SERVER_NAME=app.bponet.com.co
```

`TLS_SERVER_NAME` es necesario porque el certificado del servidor es
`app.bponet.com.co`, pero el CRM conecta por el alias Docker
`nest_app_auth-ms`.

### Opción B — CRM en otro VPS (red pública)

```env
USER_MS_HOST=wagent.bponet.com.co
USER_MS_PORT=3011
TLS_ENABLED=true
TLS_CA_PATH=/opt/cert/apps/crm-campaign/ca.crt
TLS_KEY_PATH=/opt/cert/apps/crm-campaign/crm-campaign.key
TLS_CERT_PATH=/opt/cert/apps/crm-campaign/crm-campaign.crt
TLS_SERVER_NAME=app.bponet.com.co
```

El puerto `3011` debe estar permitido desde el VPS del CRM hacia el VPS
develop de api-whatsapp. Si el CRM corre nativo en el mismo VPS develop,
también puede usarse `USER_MS_HOST=127.0.0.1`.

### Opción C — desarrollo local con túnel SSH

```bash
ssh -N -L 3011:127.0.0.1:3011 <usuario>@wagent.bponet.com.co
```

Y en el `.env` local:

```env
USER_MS_HOST=127.0.0.1
USER_MS_PORT=3011
TLS_ENABLED=true
TLS_CA_PATH=/Volumes/KINGSTON/bpo/authentication/certws/ca.crt
TLS_KEY_PATH=/Volumes/KINGSTON/bpo/authentication/certws/crm-campaign.key
TLS_CERT_PATH=/Volumes/KINGSTON/bpo/authentication/certws/crm-campaign.crt
TLS_SERVER_NAME=app.bponet.com.co
```

### Variables que deben coincidir con auth-ms

```env
JWT_SECRET=<igual a auth-ms>
JWT_ISSUER=bponet-auth
JWT_AUDIENCE=bponet-apps
SERVICE_API_KEY=<igual a auth-ms>
AUTH_API_URL=https://app.bponet.com.co/auth/api
```

## 4. Frontend

El login corporativo sigue apuntando al SSO:

```ts
authUrl: 'https://auth.bponet.com.co/login'
```

Para el CRM desplegado en develop, ajustar en `src/enviroment/enviroment.ts`:

```ts
redirectUri: 'https://<url-del-crm-develop>/'
url: 'https://<url-del-crm-develop>/api'
urlQRCode: 'https://<url-del-crm-develop>/digital-card/invite/'
```

Y agregar el origen del CRM en `SSO_ALLOWED_ORIGINS` de auth-ms. El `.env`
actual de auth-ms ya incluye `campaign.bponet.com.co` y `localhost`; si el CRM
develop usa otro dominio, hay que agregarlo.

## 5. Verificación rápida

```bash
# TLS/mTLS contra auth-ms
openssl s_client \
  -connect 127.0.0.1:3011 \
  -CAfile /opt/cert/apps/crm-campaign/ca.crt \
  -cert /opt/cert/apps/crm-campaign/crm-campaign.crt \
  -key /opt/cert/apps/crm-campaign/crm-campaign.key \
  -servername app.bponet.com.co

# Login local del CRM
curl -X POST https://<url-del-crm>/api/auth/login-local \
  -H 'Content-Type: application/json' \
  -d '{"email":"...","password":"..."}'
```

Si el TLS no está habilitado en el auth-ms develop, cambiar
`TLS_ENABLED=false`; si está habilitado con mTLS, mantener las tres rutas de
certificados.
