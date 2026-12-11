import {
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  private readonly logger = new Logger(JwtAuthGuard.name);

  handleRequest<TUser = any>(
    err: unknown,
    user: unknown,
    info: unknown,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    context?: ExecutionContext,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    status?: unknown,
  ): TUser {
    if (err || !user) {
      const errorObj = err instanceof Error ? err : null;
      const infoObj = info as { name?: string; message?: string } | null;
      const userRecord = user ? (user as Record<string, unknown>) : null;

      this.logger.error('JwtAuthGuard Error', {
        err: errorObj,
        info: infoObj,
        userId: userRecord ? userRecord['_id'] : undefined,
      });

      // Preserva excepciones de negocio lanzadas por la estrategia
      // (p. ej. 403 TRIAL_EXPIRED o USER_BLOCKED_*).
      if (err instanceof HttpException) {
        throw err;
      }
      if (infoObj && infoObj.name === 'TokenExpiredError') {
        throw new UnauthorizedException('SESSION_EXPIRED');
      }
      throw new UnauthorizedException(errorObj?.message || 'UNAUTHORIZED');
    }

    this.logger.log(
      `Authentication Success for user: ${String((user as Record<string, unknown>)['_id'])}`,
    );
    return user as TUser;
  }
}
