import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { config } from './config.js';
import { getDb, plain } from './db/index.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { rateLimit } from './middleware/rateLimit.js';
import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboard.js';
import budgetsRoutes from './routes/budgets.js';
import expensesRoutes from './routes/expenses.js';
import groupsRoutes from './routes/groups.js';
import recurringRoutes from './routes/recurring.js';
import receiptsRoutes from './routes/receipts.js';
import settlementsRoutes from './routes/settlements.js';
import workspaceRoutes from './routes/workspaces.js';
import analyticsRoutes from './routes/analytics.js';

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || config.allowedOrigins.includes(origin) || /^https:\/\/[^.]+\.netlify\.app$/.test(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
  }),
);
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  const tables = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(plain);
  res.json({ status: 'ok', service: 'fairsplit-api', tables: tables.length });
});

app.use(
  '/api',
  rateLimit({
    prefix: 'api',
    max: 120,
    windowMs: 60_000,
    skip: (req) => req.path.startsWith('/api/auth'),
  }),
);

app.use('/api/auth', authRoutes);
app.use('/api', workspaceRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/groups', groupsRoutes);
app.use('/api', analyticsRoutes);
app.use('/api', budgetsRoutes);
app.use('/api', expensesRoutes);
app.use('/api', receiptsRoutes);
app.use('/api', recurringRoutes);
app.use('/api', settlementsRoutes);
app.use('/api', notFoundHandler);

const indexHtml = path.join(config.clientDist, 'index.html');
if (existsSync(indexHtml)) {
  app.use(express.static(config.clientDist, { index: false }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    res.sendFile(indexHtml);
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
