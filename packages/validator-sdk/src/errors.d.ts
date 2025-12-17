export declare class ValidatorError extends Error {
    code?: string | undefined;
    details?: any | undefined;
    constructor(message: string, code?: string | undefined, details?: any | undefined);
}
export declare class ValidatorLoadError extends ValidatorError {
    constructor(message: string, details?: any);
}
export declare class ValidatorExecutionError extends ValidatorError {
    validatorName: string;
    constructor(message: string, validatorName: string, details?: any);
}
export declare class ValidatorTimeoutError extends ValidatorError {
    constructor(validatorName: string, timeoutMs: number);
}
export declare class ValidatorNetworkError extends ValidatorError {
    endpoint?: string | undefined;
    constructor(message: string, endpoint?: string | undefined, details?: any);
}
export declare class ValidatorConfigError extends ValidatorError {
    configKey?: string | undefined;
    constructor(message: string, configKey?: string | undefined, details?: any);
}
//# sourceMappingURL=errors.d.ts.map