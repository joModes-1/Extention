import { Validator } from '@ai-validator/validator-sdk';
import { getValidatorInstances } from '.';
import { logger } from '../config/logger';

class ValidatorManager {
  private static instance: ValidatorManager;
  private validators: Validator[] = [];
  private isInitialized = false;

  private constructor() {}

  public static getInstance(): ValidatorManager {
    if (!ValidatorManager.instance) {
      ValidatorManager.instance = new ValidatorManager();
    }
    return ValidatorManager.instance;
  }

  public async initialize(): Promise<void> {
    if (this.isInitialized) {
      logger.info('Validator manager already initialized.');
      return;
    }

    logger.info('Initializing validator manager and loading all validators...');
    this.validators = await getValidatorInstances();
    this.isInitialized = true;
    logger.info(`✅ Validator manager initialized with ${this.validators.length} validators.`);
  }

  /** True once initialize() has resolved successfully. */
  public get ready(): boolean {
    return this.isInitialized;
  }

  public getValidators(): Validator[] {
    if (!this.isInitialized) {
      // Return empty array instead of throwing (L-08): the server binds its port
      // before validators finish loading (~25s cold start). Requests during that
      // window should get an empty-results response, not a 500.
      logger.warn('[ValidatorManager] getValidators() called before initialize() — returning [] during startup window');
      return [];
    }
    return this.validators;
  }
}

export const validatorManager = ValidatorManager.getInstance();
