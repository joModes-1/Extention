export class ValidatorError extends Error {
  constructor(message: string, public code?: string, public details?: any) {
    super(message);
    this.name = 'ValidatorError';
  }
}

export class ValidatorLoadError extends ValidatorError {
  constructor(message: string, details?: any) {
    super(message, 'LOAD_ERROR', details);
    this.name = 'ValidatorLoadError';
  }
}

export class ValidatorExecutionError extends ValidatorError {
  constructor(message: string, public validatorName: string, details?: any) {
    super(message, 'EXECUTION_ERROR', details);
    this.name = 'ValidatorExecutionError';
  }
}

export class ValidatorTimeoutError extends ValidatorError {
  constructor(validatorName: string, timeoutMs: number) {
    super(`Validator ${validatorName} timed out after ${timeoutMs}ms`, 'TIMEOUT', { validatorName, timeoutMs });
    this.name = 'ValidatorTimeoutError';
  }
}

export class ValidatorNetworkError extends ValidatorError {
  constructor(message: string, public endpoint?: string, details?: any) {
    super(message, 'NETWORK_ERROR', { endpoint, ...details });
    this.name = 'ValidatorNetworkError';
  }
}

export class ValidatorConfigError extends ValidatorError {
  constructor(message: string, public configKey?: string, details?: any) {
    super(message, 'CONFIG_ERROR', { configKey, ...details });
    this.name = 'ValidatorConfigError';
  }
}
