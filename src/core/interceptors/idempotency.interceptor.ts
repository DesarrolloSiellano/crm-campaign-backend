import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  BadRequestException,
} from '@nestjs/common';
import { Observable, from, lastValueFrom, of } from 'rxjs';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { tenantLocalStorage } from '../database/tenant.context';

/**
 * Peticiones idénticas concurrentes comparten la misma promesa. El mapa vive a
 * nivel de módulo para que también funcione si Nest crea más de una instancia
 * del interceptor.
 */
const inFlight = new Map<string, Promise<any>>();

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly idempotencyService: IdempotencyService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<any>> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest();
    const { method, url } = request;

    // Solo aplicamos idempotencia a métodos POST y PATCH
    if (!['POST', 'PATCH'].includes(method)) {
      return next.handle();
    }

    const idempotencyKey = request.headers['x-idempotency-key'];

    // Si no se envía la llave, permitimos la petición normalmente (u opcionalmente obligar su uso)
    if (!idempotencyKey) {
      return next.handle();
    }

    // Si la llave no es un UUID válido (opcional, para mayor seguridad)
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 10) {
      throw new BadRequestException('Invalid x-idempotency-key format');
    }

    // Buscar si la llave ya fue procesada (aislada por tenant/empresa)
    const store = tenantLocalStorage.getStore();
    const tenantId = store?.tenantId || 'public';
    const company = store?.companyId || 'public';

    const cachedRecord = await this.idempotencyService.findKey(
      idempotencyKey,
      method,
      url,
      tenantId,
      company,
    );

    if (cachedRecord) {
      // Si existe, devolvemos la respuesta guardada inmediatamente
      return of(cachedRecord.response);
    }

    const operationKey = `${tenantId}:${company}:${method}:${url}:${idempotencyKey}`;
    const pending = inFlight.get(operationKey);
    if (pending) {
      return from(pending);
    }

    // Si no existe, procesamos la petición y guardamos el resultado exitoso
    // ANTES de responder. Si se responde primero, un reintento inmediato del
    // cliente llega antes de que la llave esté persistida y duplica la acción.
    const operation = (async () => {
      const response = await lastValueFrom(next.handle());
      await this.idempotencyService
        .saveKey(idempotencyKey, method, url, response, tenantId, company)
        .catch((error) => {
          console.error('Error saving idempotency key:', error);
        });
      return response;
    })();

    inFlight.set(operationKey, operation);
    try {
      return of(await operation);
    } finally {
      inFlight.delete(operationKey);
    }
  }
}
