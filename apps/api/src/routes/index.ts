import { Express } from 'express';
import authRoutes from './auth';
import validateRoutes from './validate';
import feedbackRoutes from './feedback';
import usageRoutes from './usage';
import healthRoutes from './health';
import adminRoutes from './admin';
import modelProvidersRoutes from './modelProviders';
import planRoutes from './plan';
import validationWalletRoutes from './validationWallet';
import teamRoutes from './team';
import paddleWebhookRoutes from './paddleWebhook';
import agentRoutes from './agent';
import { config } from '../config';
import { createGitHubPRReviewer } from '../integrations/github-pr-review';
import { prValidateBridge } from '../integrations/pr-validate-bridge';
import { autofixRouter } from '../integrations/autofix';

export function setupRoutes(app: Express): void {
  const apiPrefix = `/api/${config.api.version}`;

  // GitHub PR Review pipeline (GitHub App webhook — no auth middleware)
  if (
    process.env.GITHUB_APP_ID &&
    process.env.GITHUB_APP_PRIVATE_KEY &&
    process.env.GITHUB_WEBHOOK_SECRET
  ) {
    const prReviewer = createGitHubPRReviewer({
      appId: process.env.GITHUB_APP_ID,
      privateKey: process.env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, '\n'),
      webhookSecret: process.env.GITHUB_WEBHOOK_SECRET,
      checkName: process.env.GITHUB_APP_CHECK_NAME || 'Villa AI',
      validate: prValidateBridge,
    });
    app.use('/api/github-pr', prReviewer.router);
  }

  // Auth routes
  app.use(`${apiPrefix}/auth`, authRoutes);

  // Validation routes
  app.use(`${apiPrefix}/validate`, validateRoutes);

  // Feedback routes
  app.use(`${apiPrefix}/feedback`, feedbackRoutes);

  // Usage routes
  app.use(`${apiPrefix}/usage`, usageRoutes);

  // Health routes
  app.use(`${apiPrefix}/health`, healthRoutes);

  // Model provider routes
  app.use(`${apiPrefix}/model-providers`, modelProvidersRoutes);

  // Plan routes
  app.use(`${apiPrefix}/plan`, planRoutes);

  app.use(`${apiPrefix}/validation-wallet`, validationWalletRoutes);

  app.use(`${apiPrefix}/team`, teamRoutes);

  // Paddle payment webhook — no auth (verified via HMAC signature instead).
  // Mounted with express.raw() in server.ts, ahead of the global json() parser.
  app.use(`${apiPrefix}/payments/paddle`, paddleWebhookRoutes);

  // Agent routes (CLI chatbot request routing)
  app.use(`${apiPrefix}/agent`, agentRoutes);

  // Admin routes
  app.use(`${apiPrefix}/admin`, adminRoutes);

  // Autofix routes — Cline-powered AI edit pipeline
  app.use(`${apiPrefix}/autofix`, autofixRouter);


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
        health: {
          check: `GET ${apiPrefix}/health`
        },
        modelProviders: {
          list: `GET ${apiPrefix}/model-providers`,
          create: `POST ${apiPrefix}/model-providers`,
          update: `PATCH ${apiPrefix}/model-providers/:id`,
          remove: `DELETE ${apiPrefix}/model-providers/:id`
        },
        admin: {
          stats: `GET ${apiPrefix}/admin/stats`,
          recentValidations: `GET ${apiPrefix}/admin/validations/recent`,
          validationDetails: `GET ${apiPrefix}/admin/validations/:id`,
          analytics: `GET ${apiPrefix}/admin/analytics/usage`
        },
        autofix: {
          start: `POST ${apiPrefix}/autofix`,
          status: `GET ${apiPrefix}/autofix/:taskId/status`,
          diff: `GET ${apiPrefix}/autofix/:taskId/diff`,
          snapshot: `GET ${apiPrefix}/autofix/:taskId/snapshot`,
          accept: `POST ${apiPrefix}/autofix/:taskId/accept`,
          reject: `POST ${apiPrefix}/autofix/:taskId/reject`,
        }
      }
    });
  });
}
