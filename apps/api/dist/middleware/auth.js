"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authenticate = authenticate;
exports.requirePlan = requirePlan;
exports.optionalAuth = optionalAuth;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const config_1 = require("../config");
const errorHandler_1 = require("./errorHandler");
const User_1 = require("../models/User");
async function authenticate(req, res, next) {
    try {
        const authHeader = req.headers.authorization;
        const token = authHeader?.startsWith('Bearer ')
            ? authHeader.substring(7)
            : req.cookies?.accessToken
                || req.query?.token; // Support token in query param for SSE
        const apiKey = req.headers['x-api-key'];
        // Try API key authentication first
        if (apiKey) {
            const user = await User_1.User.findOne({ apiKeys: apiKey });
            if (user) {
                req.user = {
                    id: user.id,
                    email: user.email,
                    plan: user.plan,
                    orgId: user.orgId
                };
                req.apiKey = apiKey;
                return next();
            }
            // If API key provided but invalid, return error
            throw new errorHandler_1.AppError('Invalid API key', 401, 'INVALID_API_KEY');
        }
        // Fall back to JWT authentication
        if (!token) {
            throw new errorHandler_1.AppError('Authentication required', 401, 'AUTH_REQUIRED');
        }
        const decoded = jsonwebtoken_1.default.verify(token, config_1.config.auth.jwtSecret);
        // Get user from database to ensure they exist
        const user = await User_1.User.findById(decoded.sub);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 401, 'USER_NOT_FOUND');
        }
        req.user = {
            id: user.id,
            email: user.email,
            plan: user.plan,
            orgId: user.orgId
        };
        next();
    }
    catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
            return next(new errorHandler_1.AppError('Invalid or expired token', 401, 'INVALID_TOKEN'));
        }
        next(error);
    }
}
function requirePlan(requiredPlans) {
    return (req, res, next) => {
        if (!req.user) {
            return next(new errorHandler_1.AppError('Authentication required', 401, 'AUTH_REQUIRED'));
        }
        if (!requiredPlans.includes(req.user.plan)) {
            return next(new errorHandler_1.AppError(`This feature requires one of: ${requiredPlans.join(', ')} plan`, 403, 'INSUFFICIENT_PLAN'));
        }
        next();
    };
}
function optionalAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ')
        ? authHeader.substring(7)
        : null;
    const apiKey = req.headers['x-api-key'];
    if (token || apiKey) {
        // Try authentication, but don't fail if it doesn't work
        authenticate(req, res, (err) => {
            if (err) {
                // Clear any partial auth data
                delete req.user;
                delete req.apiKey;
            }
            next();
        });
    }
    else {
        next();
    }
}
//# sourceMappingURL=auth.js.map