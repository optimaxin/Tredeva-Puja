import type { Server as HttpServer } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { APP_NAME, resolveVersion } from './common/app-info.js';
import { getRequestId, requestIdMiddleware } from './common/http/request-id.js';
import { buildErrorBody } from './common/filters/error-response.js';
import type { Env } from './config/env.schema.js';
import { createHttpMetricsMiddleware } from './metrics/http-metrics.middleware.js';
import { MetricsService } from './metrics/metrics.service.js';
import { RealtimeGateway } from './modules/realtime/realtime.gateway.js';
import {
  CATALOG_ADMIN_PATH,
  createImageUploadParser,
} from './modules/catalog/image-upload.middleware.js';
import {
  createWebhookParser,
  RAZORPAY_WEBHOOK_PATH,
} from './modules/bookings/payments/webhook.middleware.js';
import {
  createPosterUploadParser,
  LIBRARY_ADMIN_PATH,
} from './modules/library/library-poster-upload.middleware.js';
import { LIVEKIT_WEBHOOK_PATH } from './modules/live-video/livekit-webhook.js';
import { WHATSAPP_WEBHOOK_PATH } from './modules/notifications/whatsapp/whatsapp-webhook.middleware.js';
import { createTempleDocumentParser } from './modules/temples/document-upload.middleware.js';
import {
  createDocumentUploadParser,
  DOCUMENT_UPLOAD_PATH,
  HIRING_UPLOAD_PATH,
} from './modules/pandits/raw-upload.middleware.js';

export const API_PREFIX = 'api/v1';
/** Served at the root, outside the /api/v1 prefix. */
export const UNPREFIXED_ROUTES = ['health/live', 'health/ready', 'metrics'];

const DEFAULT_DEV_ORIGINS = ['http://localhost:3000'];

/**
 * Everything that makes the app a real HTTP service. Shared by main.ts and the e2e test
 * so tests exercise the production wiring.
 */
export async function configureApp(app: INestApplication, env: Env): Promise<void> {
  const express = app as NestExpressApplication;

  express.set('trust proxy', env.TRUST_PROXY);
  express.disable('x-powered-by');

  // Request id first, so every later middleware, log line and error carries it.
  express.use(requestIdMiddleware);
  express.useLogger(app.get(Logger));
  express.use(createHttpMetricsMiddleware(app.get(MetricsService)));

  // Swagger UI needs inline scripts/styles; everything else keeps helmet's strict defaults.
  const strictHelmet = helmet();
  const docsHelmet = helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'script-src': ["'self'", "'unsafe-inline'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'upgrade-insecure-requests': null,
      },
    },
  });
  express.use((req: Request, res: Response, next: NextFunction) =>
    req.path.startsWith('/api/docs') ? docsHelmet(req, res, next) : strictHelmet(req, res, next),
  );

  express.enableCors({
    origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : DEFAULT_DEV_ORIGINS,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Idempotency-Key',
      'X-Request-Id',
      'X-Hiring-Token',
    ],
    exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Retry-After'],
    maxAge: 600,
  });

  // After CORS so a 413 still carries the CORS headers. Raw (binary) body for KYC uploads only;
  // everything else keeps Nest's JSON parser.
  express.use(DOCUMENT_UPLOAD_PATH, createDocumentUploadParser());
  express.use(HIRING_UPLOAD_PATH, createDocumentUploadParser(['authorization', 'x-hiring-token']));
  express.use(CATALOG_ADMIN_PATH, createImageUploadParser());
  // Trust-document uploads of temple onboarding (7a): the file is the raw body of POST /admin/temples/:id/documents.
  express.use('/api/v1/admin/temples', createTempleDocumentParser());
  // Library poster uploads (8b): the image is the raw body of POST /admin/library/videos/:id/poster.
  express.use(LIBRARY_ADMIN_PATH, createPosterUploadParser());
  // The Razorpay webhook HMAC is over the exact bytes: raw Buffer for this one path.
  express.use(RAZORPAY_WEBHOOK_PATH, createWebhookParser());
  // The LiveKit webhook signature covers the SHA-256 of the exact body bytes (slice 8a): raw Buffer for this one path too.
  express.use(LIVEKIT_WEBHOOK_PATH, createWebhookParser());
  // The WhatsApp webhook's X-Hub-Signature-256 is an HMAC over the exact body bytes (Phase 12b): raw Buffer here too.
  express.use(WHATSAPP_WEBHOOK_PATH, createWebhookParser());

  express.setGlobalPrefix(API_PREFIX, { exclude: UNPREFIXED_ROUTES });
  express.enableShutdownHooks();

  const config = new DocumentBuilder()
    .setTitle('Tredeva Puja API')
    .setDescription(
      'Business routes live under /api/v1. Errors use { error: { code, message, requestId, details? } }.',
    )
    .setVersion(resolveVersion(env))
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document, { jsonDocumentUrl: 'api/docs-json' });

  // Nest only mounts its 404 handler under the global prefix (and the excluded routes), so an
  // unknown path like /nope would fall through to Express's HTML page. Initialise now and add a
  // last-resort fallback so EVERY unknown route returns the standard error envelope.
  await app.init();
  // Socket.IO on the same HTTP server (path /socket.io). After init so every module registered its inbound events;
  // engine.io answers its own path before Express, so the 404 fallback below never sees socket traffic.
  await app.get(RealtimeGateway, { strict: false }).attach(app.getHttpServer() as HttpServer);
  express.use((req: Request, res: Response) => {
    res
      .status(404)
      .json(
        buildErrorBody('NOT_FOUND', `Cannot ${req.method} ${req.originalUrl}`, getRequestId(req)),
      );
  });
}

export { APP_NAME };
