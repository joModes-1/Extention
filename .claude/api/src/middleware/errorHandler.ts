import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger';
import { ApiError } from '@ai-validator/shared/types';

export class AppError extends Error {
  statusCode: number;
  isOperational: boolean;
  code?: string;

  constructor(message: string, statusCode: number, code?: string) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
    this.code = code;
    Error.captureStackTrace(this, this.constructor);
  }
}

export function errorHandler(
  err: Error | AppError,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  let error = err as AppError;

  // Log error
  logger.error({
    message: error.message,
    stack: error.stack,
    path: req.path,
    method: req.method,
    ip: req.ip
  });

  // Default to 500 server error
  if (!error.statusCode) {
    error = new AppError(
      'Internal server error',
      500,
      'INTERNAL_ERROR'
    );
  }

  // Send error response
  const response: ApiError = {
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
