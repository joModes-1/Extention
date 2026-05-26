// Smoke test: enqueue a job into the compiled Agenda adapter and report status
const path = require('path');
const envPath = path.resolve(__dirname, '..', 'apps', 'api', '.env');
require('dotenv').config({ path: envPath });

(async () => {
  try {
    const adapterPath = path.resolve(__dirname, '..', 'apps', 'api', 'dist', 'services', 'agendaAdapter');
    const mod = require(adapterPath);
    const q = mod.agendaQueueService;

    const id = 'smoke-' + Date.now();
    const job = await q.addJob({ userId: 'smoketest', requestId: id, content: 'const a = 1;', language: 'ts', userPlan: 'pro' });
    console.log('queued', job && job.attrs && (job.attrs.data && job.attrs.data.requestId ? job.attrs.data.requestId : job.attrs._id));
    const status = await q.getJobStatus(id);
    console.log('status', status);
    process.exit(0);
  } catch (err) {
    console.error('SMOKE_ERR', err && err.message ? err.message : err);
    process.exit(1);
  }
})();
