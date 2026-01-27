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
    if (!process.env.GROQ_API_KEY) {
      logger.warn('GROQ_API_KEY is not set. AI validators will not be available.');
    }
    if (this.isInitialized) {
      logger.info('Validator manager already initialized.');
      return;
    }

    logger.info('Initializing validator manager and loading all validators...');
    this.validators = await getValidatorInstances();
    this.isInitialized = true;
    logger.info(`✅ Validator manager initialized with ${this.validators.length} validators.`);
  }

  public getValidators(): Validator[] {
    if (!this.isInitialized) {
      throw new Error('Validator manager has not been initialized. Please call initialize() first.');
    }
    return this.validators;
  }
}

export const validatorManager = ValidatorManager.getInstance();
