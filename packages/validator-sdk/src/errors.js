"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ValidatorConfigError = exports.ValidatorNetworkError = exports.ValidatorTimeoutError = exports.ValidatorExecutionError = exports.ValidatorLoadError = exports.ValidatorError = void 0;
class ValidatorError extends Error {
    code;
    details;
    constructor(message, code, details) {
        super(message);
        this.code = code;
        this.details = details;
        this.name = 'ValidatorError';
    }
}
exports.ValidatorError = ValidatorError;
class ValidatorLoadError extends ValidatorError {
    constructor(message, details) {
        super(message, 'LOAD_ERROR', details);
        this.name = 'ValidatorLoadError';
    }
}
exports.ValidatorLoadError = ValidatorLoadError;
class ValidatorExecutionError extends ValidatorError {
    validatorName;
    constructor(message, validatorName, details) {
        super(message, 'EXECUTION_ERROR', details);
        this.validatorName = validatorName;
        this.name = 'ValidatorExecutionError';
    }
}
exports.ValidatorExecutionError = ValidatorExecutionError;
class ValidatorTimeoutError extends ValidatorError {
    constructor(validatorName, timeoutMs) {
        super(`Validator ${validatorName} timed out after ${timeoutMs}ms`, 'TIMEOUT', { validatorName, timeoutMs });
        this.name = 'ValidatorTimeoutError';
    }
}
exports.ValidatorTimeoutError = ValidatorTimeoutError;
class ValidatorNetworkError extends ValidatorError {
    endpoint;
    constructor(message, endpoint, details) {
        super(message, 'NETWORK_ERROR', { endpoint, ...details });
        this.endpoint = endpoint;
        this.name = 'ValidatorNetworkError';
    }
}
exports.ValidatorNetworkError = ValidatorNetworkError;
class ValidatorConfigError extends ValidatorError {
    configKey;
    constructor(message, configKey, details) {
        super(message, 'CONFIG_ERROR', { configKey, ...details });
        this.configKey = configKey;
        this.name = 'ValidatorConfigError';
    }
}
exports.ValidatorConfigError = ValidatorConfigError;
//# sourceMappingURL=errors.js.map