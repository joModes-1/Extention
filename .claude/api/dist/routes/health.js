"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const config_1 = require("../config");
const database_1 = require("../config/database");
const redis_1 = require("../config/redis");
const router = (0, express_1.Router)();
router.get('/', async (req, res) => {
    try {
        const startTime = Date.now();
        // Check database connection
        let databaseHealthy = false;
        try {
            await (0, database_1.connectDatabase)();
            databaseHealthy = true;
        }
        catch (error) {
            console.error('Database health check failed:', error);
        }
        // Check Redis connection
        let cacheHealthy = false;
        try {
            const redis = await (0, redis_1.getRedisClient)();
            if (redis) {
                await redis.ping();
                cacheHealthy = true;
            }
        }
        catch (error) {
            console.error('Redis health check failed:', error);
        }
        // Check AI services (MVP - Claude only)
        const aiHealthy = {
            claude: !!process.env.ANTHROPIC_API_KEY
        };
        // Determine overall status
        let overallStatus = 'healthy';
        if (!databaseHealthy || !cacheHealthy) {
            overallStatus = 'unhealthy';
        }
        else if (!aiHealthy.claude) {
            overallStatus = 'degraded';
        }
        const healthStatus = {
            status: overallStatus,
            timestamp: new Date().toISOString(),
            version: config_1.config.api.version,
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
    }
    catch (error) {
        console.error('Health check failed:', error);
        res.status(503).json({
            status: 'unhealthy',
            timestamp: new Date().toISOString(),
            error: 'Health check failed'
        });
    }
});
exports.default = router;
//# sourceMappingURL=health.js.map