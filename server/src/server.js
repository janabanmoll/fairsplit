import app from './app.js';
import { config } from './config.js';
import { getDb } from './db/index.js';
import { runDueRecurring } from './services/recurring.js';
import { processOutbox, queueWeeklyDigests } from './services/outbox.js';

getDb();

const emailWorkerEnabled =
  process.env.ENABLE_EMAIL_WORKER === 'true' || Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

async function runBackgroundJobs() {
  try {
    const run = runDueRecurring({ limit: 200 });
    if (run.created) console.log(`Recurring expenses created: ${run.created}`);
  } catch (error) {
    console.error('Recurring expense run failed:', error.message);
  }

  if (!emailWorkerEnabled) return;
  try {
    queueWeeklyDigests(getDb());
    const delivery = await processOutbox(getDb(), { limit: 50 });
    if (delivery.total) console.log(`Email delivery: ${delivery.sent} sent, ${delivery.failed} failed`);
  } catch (error) {
    console.error('Email worker failed:', error.message);
  }
}

app.listen(config.port, () => {
  console.log(`FairSplit API ready at http://localhost:${config.port}/api`);
  console.log(`Database: ${config.dbPath}`);
  if (config.isProduction) console.log('Serving the built React app from client/dist');

  if (process.env.DISABLE_BACKGROUND_JOBS !== 'true') {
    runBackgroundJobs();
    const timer = setInterval(runBackgroundJobs, 15 * 60 * 1000);
    timer.unref();
  }
});
