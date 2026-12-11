import { Global, Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'fs';

function buildTlsOptions(configService: ConfigService) {
  const tlsEnabled = configService.get<string>('TLS_ENABLED') === 'true';
  if (!tlsEnabled) {
    return undefined;
  }

  const keyPath = configService.get<string>('TLS_KEY_PATH');
  const certPath = configService.get<string>('TLS_CERT_PATH');
  const caPath = configService.get<string>('TLS_CA_PATH');

  const tlsOptions: Record<string, Buffer> = {};
  if (caPath) {
    tlsOptions.ca = readFileSync(caPath);
  }
  // mTLS: el cliente presenta su propio certificado
  if (keyPath && certPath) {
    tlsOptions.key = readFileSync(keyPath);
    tlsOptions.cert = readFileSync(certPath);
  }

  return tlsOptions;
}

@Global()
@Module({
  imports: [
    ClientsModule.registerAsync([
      {
        name: 'USER_SERVICE',
        useFactory: (configService: ConfigService) => {
          const tlsOptions = buildTlsOptions(configService);

          return {
            transport: Transport.TCP,
            options: {
              host: configService.get<string>('USER_MS_HOST') || '127.0.0.1',
              port: Number(
                configService.get<string | number>('USER_MS_PORT') || 3011,
              ),
              ...(tlsOptions ? { tlsOptions } : {}),
            },
          };
        },
        inject: [ConfigService],
      },
    ]),
  ],
  exports: [ClientsModule],
})
export class TcpClientModule {}
