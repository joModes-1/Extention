/**
 * PM2 ecosystem — multiple workers via replicas of a single entrypoint.
 *
 * Scale workers:   WORKER_REPLICAS=5 pm2 start ecosystem.config.js
 * Reload workers:  pm2 reload worker
 * Monitor:         pm2 monit
 *
 * For Docker/K8s, set `replicas: N` on the worker service instead of running PM2.
 * Agenda uses MongoDB document locks to coordinate between replicas automatically.
 */
module.exports = {
  apps: [
    {
      name: 'api',
      script: 'apps/api/dist/server.js',
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      env: {
        NODE_ENV: 'production',
        PORT: process.env.PORT || 3000
      }
    },
    {
      name: 'worker',
      script: 'apps/worker/dist/worker.js',
      // Number of independent worker processes.
      // Each polls MongoDB and locks jobs; Agenda prevents double-processing.
      // Start with 3 and raise if queue depth stays high.
      instances: parseInt(process.env.WORKER_REPLICAS || '1'),
      exec_mode: 'fork', // NOT cluster — each worker is a full independent process
      watch: false,
      env: {
        NODE_ENV: 'production',
        QUEUE_DRIVER: 'agenda',
        // Jobs each worker process will run in parallel (in-process concurrency).
        // total throughput = WORKER_REPLICAS * AGENDA_CONCURRENCY
        AGENDA_CONCURRENCY: '5',
        AGENDA_POLL_INTERVAL: '5 seconds'
      }
    }
  ]
};
