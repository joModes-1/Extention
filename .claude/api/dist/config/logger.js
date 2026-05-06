"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.stream = exports.logger = void 0;
const winston_1 = __importDefault(require("winston"));
const index_1 = require("./index");
const envLogLevelRaw = process.env.LOG_LEVEL;
const quietLogs = process.env.QUIET_LOGS === '1' || process.env.QUIET_LOGS === 'true';
const defaultLevel = index_1.config.env === 'production' ? 'info' : 'debug';
const logLevel = envLogLevelRaw && envLogLevelRaw.trim() !== '' ? envLogLevelRaw : defaultLevel;
exports.logger = winston_1.default.createLogger({
    level: logLevel,
    format: winston_1.default.format.combine(winston_1.default.format.timestamp(), winston_1.default.format.errors({ stack: true }), winston_1.default.format.json()),
    defaultMeta: { service: 'api' },
    transports: [
        // Console transport
        new winston_1.default.transports.Console({
            level: quietLogs ? 'warn' : logLevel,
            format: winston_1.default.format.combine(winston_1.default.format.colorize(), winston_1.default.format.printf(({ timestamp, level, message, ...meta }) => {
                const metaStr = Object.keys(meta).length ? JSON.stringify(meta, null, 2) : '';
                return `${timestamp} [${level}]: ${message} ${metaStr}`;
            }))
        }),
        // File transport for errors
        new winston_1.default.transports.File({
            filename: 'logs/error.log',
            level: 'error'
        }),
        // File transport for combined logs
        new winston_1.default.transports.File({
            filename: 'logs/combined.log',
            level: quietLogs ? 'info' : logLevel
        })
    ]
});
// Create a stream object for Morgan
exports.stream = {
    write: (message) => {
        exports.logger.info(message.trim());
    }
};
//# sourceMappingURL=logger.js.map