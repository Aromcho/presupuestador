import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { mkdirSync } from 'fs';
import helmet from 'helmet';
import { resolve } from 'path';
import { AppModule } from './app.module';

async function bootstrap() {
  // rawBody: el cuerpo tal cual llegó, para comprobar la firma de los avisos de YCloud (WhatsApp)
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  const config = app.get(ConfigService);

  app.set('trust proxy', 1);
  app.setGlobalPrefix('api');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
  app.use(compression());
  app.use(cookieParser());
  app.enableCors({
    origin: (config.get<string>('CORS_ORIGINS') ?? 'http://localhost:3000').split(',').map((s) => s.trim()),
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: false,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );

  // Fotos de equipos (WebP) y PDFs
  const uploads = resolve(config.get<string>('UPLOADS_DIR') ?? './uploads');
  mkdirSync(uploads, { recursive: true });
  app.useStaticAssets(uploads, { prefix: '/uploads', maxAge: '365d', immutable: true });

  const doc = new DocumentBuilder()
    .setTitle('Panel admin Gesetec — API')
    .setDescription('Catálogo, listas de precios, dólar BNA, Excel, plantillas y presupuestos')
    .setVersion('1.0')
    .addCookieAuth('gc_session')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc));

  app.enableShutdownHooks();
  const port = Number(config.get('PORT') ?? 4000);
  const host = config.get<string>('HOST');
  await (host ? app.listen(port, host) : app.listen(port));
  Logger.log(`API lista en http://localhost:${port}/api  ·  Docs: /api/docs`, 'Bootstrap');
}
bootstrap();
