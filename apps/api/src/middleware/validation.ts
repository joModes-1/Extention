import { Request, Response, NextFunction } from 'express';
import { z, ZodError } from 'zod';
import { AppError } from './errorHandler';

export function validateRequest(schema: z.ZodSchema) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await schema.parseAsync(req.body);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        // Return field-level details — previously `errors` was computed then silently
        // dropped by passing only the string message to AppError (A-13).
        const details = error.errors.map(err => ({
          path: err.path.join('.') || '(root)',
          message: err.message
        }));
        return res.status(422).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Validation failed', details }
        });
      }
      next(error);
    }
  };
}

export function validateQuery(schema: z.ZodSchema) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await schema.parseAsync(req.query);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const details = error.errors.map(err => ({
          path: err.path.join('.') || '(root)',
          message: err.message
        }));
        return res.status(400).json({
          success: false,
          error: { code: 'INVALID_QUERY', message: 'Invalid query parameters', details }
        });
      }
      next(error);
    }
  };
}

export function validateParams(schema: z.ZodSchema) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await schema.parseAsync(req.params);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const details = error.errors.map(err => ({
          path: err.path.join('.') || '(root)',
          message: err.message
        }));
        return res.status(400).json({
          success: false,
          error: { code: 'INVALID_PARAMS', message: 'Invalid path parameters', details }
        });
      }
      next(error);
    }
  };
}
