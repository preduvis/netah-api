import { NestFactory, Reflector } from '@nestjs/core';
import { AppModule } from './app.module';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  ClassSerializerInterceptor,
  Logger,
  ValidationPipe,
} from '@nestjs/common';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { allowedOrigins } from './common/allowed-origins';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ResponseInterceptor } from './response/response.interceptor';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Behind a reverse proxy the client IP comes from X-Forwarded-For; without
  // this every user shares the proxy's IP and the rate limiter. Set
  // TRUST_PROXY_HOPS to the number of proxies in front of the app (0 = none).
  const hops = Number(
    process.env.TRUST_PROXY_HOPS ??
      (process.env.NODE_ENV === 'production' ? 1 : 0),
  );
  if (hops > 0) app.set('trust proxy', hops);

  // CSP is off: this API only serves JSON (and Swagger UI, which needs inline
  // scripts). The other helmet defaults (HSTS, nosniff, frame options…) stay on.
  app.use(helmet({ contentSecurityPolicy: false }));

  app.useLogger(new Logger());

  app.use(cookieParser());

  app.enableCors({
    origin: allowedOrigins(),
    credentials: true, // 👈 allow cookies
    // Idempotency-Key is required by POST /admin/disputes/:id/actions/resolve;
    // a header missing from this list makes the browser block the preflight.
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Requested-With',
    ],
    exposedHeaders: ['Set-Cookie'],
  });

  const reflector = app.get(Reflector);

  app.useGlobalInterceptors(
    new ClassSerializerInterceptor(reflector),
    new ResponseInterceptor(reflector),
  );

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip unknown fields
      forbidNonWhitelisted: true, // throw error for extra fields
      transform: true, // convert payload to DTO instance
    }),
  );

  app.setGlobalPrefix('api/v1');

  const config = new DocumentBuilder()
    .setTitle('NETAH API')
    .setDescription('API documentation for NETAH app')
    .setVersion('1.0')
    .addCookieAuth('access_token')
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('api/v1/docs', app, document);
  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
bootstrap();
