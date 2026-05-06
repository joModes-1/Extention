"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validatorManager = void 0;
const _1 = require(".");
const logger_1 = require("../config/logger");
class ValidatorManager {
    static instance;
    validators = [];
    isInitialized = false;
    constructor() { }
    static getInstance() {
        if (!ValidatorManager.instance) {
            ValidatorManager.instance = new ValidatorManager();
        }
        return ValidatorManager.instance;
    }
    async initialize() {
        if (this.isInitialized) {
            logger_1.logger.info('Validator manager already initialized.');
            return;
        }
        logger_1.logger.info('Initializing validator manager and loading all validators...');
        this.validators = await (0, _1.getValidatorInstances)();
        this.isInitialized = true;
        logger_1.logger.info(`✅ Validator manager initialized with ${this.validators.length} validators.`);
    }
    getValidators() {
        if (!this.isInitialized) {
            throw new Error('Validator manager has not been initialized. Please call initialize() first.');
        }
        return this.validators;
    }
}
exports.validatorManager = ValidatorManager.getInstance();
//# sourceMappingURL=manager.js.map