import { Router } from './http/router.js';
import { getDb, plain } from './db.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { rateLimit } from './middleware/rateLimit.js';
import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboard.js';
import budgetsRoutes from './routes/budgets.js';
import expensesRoutes from './routes/expenses.js';
import groupsRoutes from './routes/groups.js';
import analyticsRoutes from './routes/analytics.js';
import recurringRoutes from './routes/recurring.js';
import receiptsRoutes from './routes/receipts.js';
import settlementsRoutes from './routes/settlements.js';
import workspaceRoutes from './routes/workspaces.js';
import { runDueRecurring } from './services/recurring.js';
import { processOutbox, queueWeeklyDigests } from './services/outbox.js';

const app = Router();

app.get('/api/health', (_req, res) => {
  const tables = getDb()
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map(plain);
  res.json({ status: 'ok', service: 'fairsplit-api-worker', tables: tables.length });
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

app.post('/api/internal/jobs', async (req, res) => {
  const expected = globalThis.__FAIRSPLIT_ENV__?.JOBS_TOKEN;
  if (!expected || req.headers['x-jobs-token'] !== expected) {
    return res.status(404).json({ error: { message: 'Not found', code: 'not_found' } });
  }
  const run = runDueRecurring({ limit: 200 });
  const digest = queueWeeklyDigests(getDb());
  const delivery = await processOutbox(getDb(), { limit: 50 });
  res.json({ run, digest, delivery });
});

app.use('/api/auth', authRoutes);
app.use('/api', workspaceRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/groups', groupsRoutes);
app.use('/api/groups', analyticsRoutes);
app.use('/api', budgetsRoutes);
app.use('/api', expensesRoutes);
app.use('/api', receiptsRoutes);
app.use('/api', recurringRoutes);
app.use('/api', settlementsRoutes);
app.use('/api', notFoundHandler);
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
