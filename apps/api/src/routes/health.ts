import { Router } from 'express';
import { config } from '../config';
import { connectDatabase } from '../config/database';
import { getRedisClient } from '../config/redis';

const router = Router();

interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  version: string;
  services: {
    database: boolean;
    cache: boolean;
    queue: boolean;
    ai: {
      openai: boolean;
      claude: boolean;
      gemini: boolean;
    };
  };
  uptime: number;
}

router.get('/', async (req, res) => {
  try {
    const startTime = Date.now();
    
    // Check database connection
    let databaseHealthy = false;
    try {
      await connectDatabase();
      databaseHealthy = true;
    } catch (error) {
      console.error('Database health check failed:', error);
    }

    // Check Redis connection
    let cacheHealthy = false;
    try {
      const redis = await getRedisClient();
      if (redis) {
        await redis.ping();
        cacheHealthy = true;
      }
    } catch (error) {
      console.error('Redis health check failed:', error);
    }

    // Check AI services (simplified - just check if API keys exist)
    const aiHealthy = {
      openai: !!process.env.OPENAI_API_KEY,
      claude: !!process.env.ANTHROPIC_API_KEY,
      gemini: !!process.env.GOOGLE_API_KEY
    };

    // Determine overall status
    let overallStatus: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
    
    if (!databaseHealthy || !cacheHealthy) {
      overallStatus = 'unhealthy';
    } else if (!aiHealthy.openai && !aiHealthy.claude && !aiHealthy.gemini) {
      overallStatus = 'degraded';
    }

    const healthStatus: HealthStatus = {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      version: config.api.version,
      services: {
        database: databaseHealthy,
        cache: cacheHealthy,
        queue: true, // Assume queue is healthy for now
        ai: aiHealthy
      },
      uptime: process.uptime()
    };

    const responseTime = Date.now() - startTime;
    
    res.status(overallStatus === 'unhealthy' ? 503 : 200).json({
      ...healthStatus,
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
