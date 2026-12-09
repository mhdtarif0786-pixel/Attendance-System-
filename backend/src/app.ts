import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { getCache } from './infrastructure/cache.js';
import { errorHandler } from './middleware/errorHandler.js';
import { generalRateLimiter } from './middleware/rateLimit.js';
import { adminAttendanceRouter } from './routes/adminAttendanceRoutes.js';
import { adminOrgRouter } from './routes/adminOrgRoutes.js';
import { adminReportsRouter } from './routes/adminReportsRoutes.js';
import { adminUsersRouter, registerBulkImportHandler } from './routes/adminUsersRoutes.js';
import { authRouter } from './routes/authRoutes.js';
import { portalRouter } from './routes/portalRoutes.js';
import { registerNotificationHandlers } from './services/notificationService.js';

export function createApp() {
  registerNotificationHandlers();
  registerBulkImportHandler();

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(
    cors({
      origin: env.FRONTEND_URL.split(',').map((s) => s.trim()),
      credentials: true,
    }),
  );

  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(generalRateLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'smart-attendance-api',
      cacheBackend: getCache().getBackendType(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminOrgRouter);
  app.use('/api/admin/users', adminUsersRouter);
  app.use('/api/admin', adminAttendanceRouter);
  app.use('/api/admin/reports', adminReportsRouter);
  app.use('/api/portal', portalRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: 'ROUTE_NOT_FOUND', message: 'API endpoint not found' },
    });
  });

  app.use(errorHandler);
  return app;
}
