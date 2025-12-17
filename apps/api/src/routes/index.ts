import { Express } from 'express';
import authRoutes from './auth';
import validateRoutes from './validate';
import feedbackRoutes from './feedback';
import usageRoutes from './usage';
import autofixRoutes from './autofix';
import applyFixRoutes from './applyFix';
import healthRoutes from './health';
import adminRoutes from './admin';
import windsurfRoutes from './windsurf';
import { config } from '../config';

export function setupRoutes(app: Express): void {
  const apiPrefix = `/api/${config.api.version}`;

  // Auth routes
  app.use(`${apiPrefix}/auth`, authRoutes);

  // Validation routes
  app.use(`${apiPrefix}/validate`, validateRoutes);

  // Feedback routes
  app.use(`${apiPrefix}/feedback`, feedbackRoutes);

  // Usage routes
  app.use(`${apiPrefix}/usage`, usageRoutes);

  // Auto-fix routes
  app.use(`${apiPrefix}`, autofixRoutes);

  // Apply fix routes (for dashboard)
  app.use(`${apiPrefix}/apply-fix`, applyFixRoutes);

  // Health routes
  app.use(`${apiPrefix}/health`, healthRoutes);

  // Admin routes
  app.use(`${apiPrefix}/admin`, adminRoutes);

  // Windsurf integration routes
  app.use(`${apiPrefix}`, windsurfRoutes);

  // API documentation
  app.get(`${apiPrefix}`, (req, res) => {
    res.json({
      version: config.api.version,
      endpoints: {
        auth: {
          login: `POST ${apiPrefix}/auth/login`,
          refresh: `POST ${apiPrefix}/auth/refresh`,
          logout: `POST ${apiPrefix}/auth/logout`
        },
        validate: {
          sync: `POST ${apiPrefix}/validate/sync`,
          async: `POST ${apiPrefix}/validate/async`,
          batch: `POST ${apiPrefix}/validate/batch`,
          result: `GET ${apiPrefix}/validate/result/:jobId`,
          code: `POST ${apiPrefix}/validate/code`,
          text: `POST ${apiPrefix}/validate/text`,
          design: `POST ${apiPrefix}/validate/design`
        },
        feedback: {
          submit: `POST ${apiPrefix}/feedback`,
          get: `GET ${apiPrefix}/feedback/:issueId`
        },
        usage: {
          get: `GET ${apiPrefix}/usage`,
          history: `GET ${apiPrefix}/usage/history`
        },
        autoFix: {
          enable: `POST ${apiPrefix}/auto-fix/enable`,
          disable: `POST ${apiPrefix}/auto-fix/disable`,
          status: `GET ${apiPrefix}/auto-fix/status`,
          clearQueue: `POST ${apiPrefix}/auto-fix/clear-queue`,
          history: `GET ${apiPrefix}/auto-fix/history`
        },
        health: {
          check: `GET ${apiPrefix}/health`
        },
        admin: {
          stats: `GET ${apiPrefix}/admin/stats`,
          recentValidations: `GET ${apiPrefix}/admin/validations/recent`,
          validationDetails: `GET ${apiPrefix}/admin/validations/:id`,
          analytics: `GET ${apiPrefix}/admin/analytics/usage`
        }
      }
    });
  });
}
