"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupRoutes = setupRoutes;
const auth_1 = __importDefault(require("./auth"));
const validate_1 = __importDefault(require("./validate"));
const feedback_1 = __importDefault(require("./feedback"));
const usage_1 = __importDefault(require("./usage"));
const health_1 = __importDefault(require("./health"));
const admin_1 = __importDefault(require("./admin"));
const modelProviders_1 = __importDefault(require("./modelProviders"));
const plan_1 = __importDefault(require("./plan"));
const config_1 = require("../config");
function setupRoutes(app) {
    const apiPrefix = `/api/${config_1.config.api.version}`;
    // Auth routes
    app.use(`${apiPrefix}/auth`, auth_1.default);
    // Validation routes
    app.use(`${apiPrefix}/validate`, validate_1.default);
    // Feedback routes
    app.use(`${apiPrefix}/feedback`, feedback_1.default);
    // Usage routes
    app.use(`${apiPrefix}/usage`, usage_1.default);
    // Health routes
    app.use(`${apiPrefix}/health`, health_1.default);
    // Model provider routes
    app.use(`${apiPrefix}/model-providers`, modelProviders_1.default);
    // Plan routes
    app.use(`${apiPrefix}/plan`, plan_1.default);
    // Admin routes
    app.use(`${apiPrefix}/admin`, admin_1.default);
    // API documentation
    app.get(`${apiPrefix}`, (req, res) => {
        res.json({
            version: config_1.config.api.version,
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
                }
            }
        });
    });
}
//# sourceMappingURL=index.js.map