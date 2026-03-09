import winston from 'winston';
import { config } from './index';

const envLogLevelRaw = process.env.LOG_LEVEL;
const quietLogs = process.env.QUIET_LOGS === '1' || process.env.QUIET_LOGS === 'true';
const defaultLevel = config.env === 'production' ? 'info' : 'debug';
const logLevel = envLogLevelRaw && envLogLevelRaw.trim() !== '' ? envLogLevelRaw : defaultLevel;

export const logger = winston.createLogger({
  level: logLevel,
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: { service: 'api' },
  transports: [
    // Console transport
    new winston.transports.Console({
      level: quietLogs ? 'warn' : logLevel,
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.printf(({ timestamp, level, message, ...meta }) => {
          const metaStr = Object.keys(meta).length ? JSON.stringify(meta, null, 2) : '';
          return `${timestamp} [${level}]: ${message} ${metaStr}`;
        })
      )
    }),
    // File transport for errors
    new winston.transports.File({
      filename: 'logs/error.log',
      level: 'error'
    }),
    // File transport for combined logs
    new winston.transports.File({
      filename: 'logs/combined.log',
      level: quietLogs ? 'info' : logLevel
    })
  ]
});

// Create a stream object for Morgan
export const stream = {
  write: (message: string) => {
    logger.info(message.trim());
  }
};
