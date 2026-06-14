import { Router } from 'express';
import mongoose from 'mongoose';
import { config } from '../config';

const router: ReturnType<typeof Router> = Router();

interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  version: string;
  services: {
    database: boolean;
    cache: boolean;
    queue: boolean;
    ai: {
      claude: boolean;
    };
  };
  uptime: number;
}

router.get('/', async (req, res) => {
  try {
    const startTime = Date.now();
    
    // Check database connection via readyState — never call connectDatabase() here
    // as load-balancers poll /health frequently and calling it spams new connections.
    // readyState 1 = connected, 2 = connecting, 0/3 = disconnected/disconnecting.
    const databaseHealthy = mongoose.connection.readyState === 1;



    // AI provider is checked internally to set overall status but NOT exposed in
    // the public response — it would reveal which providers are configured (SEC-P2-03).
    const aiConfigured = !!(process.env.PLATFORM_API_KEY || process.env.ANTHROPIC_API_KEY);

    let overallStatus: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
    if (!databaseHealthy) {
      overallStatus = 'unhealthy';
    } else if (!aiConfigured) {
      overallStatus = 'degraded';
    }

    const responseTime = Date.now() - startTime;

    // Public health response: status + database only.
    // version and provider flags are removed — they aid reconnaissance (SEC-P2-03).
    res.status(overallStatus === 'unhealthy' ? 503 : 200).json({
      status: overallStatus,
      timestamp: new Date().toISOString(),
      services: { database: databaseHealthy },
      uptime: process.uptime(),
      responseTime
    });
  } catch (error) {
    console.error('Health check failed:', error);
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      error: 'Health check failed'
    });
  }
});

export default router;
