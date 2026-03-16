"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppError = void 0;
exports.errorHandler = errorHandler;
const logger_1 = require("../config/logger");
class AppError extends Error {
    statusCode;
    isOperational;
    code;
    constructor(message, statusCode, code) {
        super(message);
        this.statusCode = statusCode;
        this.isOperational = true;
        this.code = code;
        Error.captureStackTrace(this, this.constructor);
    }
}
exports.AppError = AppError;
function errorHandler(err, req, res, next) {
    let error = err;
    // Log error
    logger_1.logger.error({
        message: error.message,
        stack: error.stack,
        path: req.path,
        method: req.method,
        ip: req.ip
    });
    // Default to 500 server error
    if (!error.statusCode) {
        error = new AppError('Internal server error', 500, 'INTERNAL_ERROR');
    }
    // Send error response
    const response = {
        code: error.code || 'ERROR',
        message: error.message || 'Something went wrong',
        details: process.env.NODE_ENV === 'development' ? {
            stack: error.stack,
            path: req.path
        } : undefined
    };
    res.status(error.statusCode).json({
        success: false,
        error: response
    });
}
//# sourceMappingURL=errorHandler.js.map