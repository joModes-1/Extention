"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateRequest = validateRequest;
exports.validateQuery = validateQuery;
exports.validateParams = validateParams;
const zod_1 = require("zod");
const errorHandler_1 = require("./errorHandler");
function validateRequest(schema) {
    return async (req, res, next) => {
        try {
            await schema.parseAsync(req.body);
            next();
        }
        catch (error) {
            if (error instanceof zod_1.ZodError) {
                const errors = error.errors.map(err => ({
                    path: err.path.join('.'),
                    message: err.message
                }));
                next(new errorHandler_1.AppError('Validation failed', 422, 'VALIDATION_ERROR'));
            }
            else {
                next(error);
            }
        }
    };
}
function validateQuery(schema) {
    return async (req, res, next) => {
        try {
            await schema.parseAsync(req.query);
            next();
        }
        catch (error) {
            if (error instanceof zod_1.ZodError) {
                const errors = error.errors.map(err => ({
                    path: err.path.join('.'),
                    message: err.message
                }));
                next(new errorHandler_1.AppError('Invalid query parameters', 400, 'INVALID_QUERY'));
            }
            else {
                next(error);
            }
        }
    };
}
function validateParams(schema) {
    return async (req, res, next) => {
        try {
            await schema.parseAsync(req.params);
            next();
        }
        catch (error) {
            if (error instanceof zod_1.ZodError) {
                const errors = error.errors.map(err => ({
                    path: err.path.join('.'),
                    message: err.message
                }));
                next(new errorHandler_1.AppError('Invalid path parameters', 400, 'INVALID_PARAMS'));
            }
            else {
                next(error);
            }
        }
    };
}
//# sourceMappingURL=validation.js.map