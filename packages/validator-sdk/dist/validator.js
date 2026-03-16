"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ValidatorRegistry = exports.Validator = exports.Severity = exports.ValidatorSource = exports.ValidatorType = void 0;
// Temporary: Define shared types locally until workspace resolution is fixed
var ValidatorType;
(function (ValidatorType) {
    ValidatorType["CODE"] = "code";
    ValidatorType["TEXT"] = "text";
    ValidatorType["DESIGN"] = "design";
})(ValidatorType || (exports.ValidatorType = ValidatorType = {}));
var ValidatorSource;
(function (ValidatorSource) {
    ValidatorSource["ESLINT"] = "eslint";
    ValidatorSource["FLAKE8"] = "flake8";
    ValidatorSource["SEMGREP"] = "semgrep";
    ValidatorSource["AXE_CORE"] = "axe-core";
    ValidatorSource["GPT4"] = "gpt-4";
    ValidatorSource["CLAUDE"] = "claude-3";
    ValidatorSource["GEMINI"] = "gemini-pro";
    ValidatorSource["LOCAL_GRAMMAR"] = "local-grammar";
    ValidatorSource["CONTRAST"] = "contrast-checker";
    ValidatorSource["CROSS_VALIDATOR"] = "cross-validator";
})(ValidatorSource || (exports.ValidatorSource = ValidatorSource = {}));
var Severity;
(function (Severity) {
    Severity["CRITICAL"] = "critical";
    Severity["MAJOR"] = "major";
    Severity["MINOR"] = "minor";
    Severity["INFO"] = "info";
})(Severity || (exports.Severity = Severity = {}));
class Validator {
    async health() {
        return { ok: true };
    }
    get timeBudgetMs() {
        return 5000; // Default 5 seconds
    }
    get priority() {
        return 50; // Default medium priority
    }
    createIssue(partial) {
        return {
            id: this.generateId(),
            type: this.manifest.type,
            source: this.manifest.source,
            severity: partial.severity || Severity.INFO,
            confidence: partial.confidence || 0.5,
            message: partial.message || '',
            range: partial.range || { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
            ...partial
        };
    }
    generateId() {
        return `${this.manifest.name}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    }
}
exports.Validator = Validator;
class ValidatorRegistry {
    validators = new Map();
    factories = new Map();
    register(validator) {
        const key = `${validator.manifest.type}:${validator.manifest.name}`;
        this.validators.set(key, validator);
    }
    registerFactory(type, name, factory) {
        const key = `${type}:${name}`;
        this.factories.set(key, factory);
    }
    get(type, name) {
        const key = `${type}:${name}`;
        return this.validators.get(key);
    }
    getByType(type) {
        return Array.from(this.validators.entries())
            .filter(([key]) => key.startsWith(`${type}:`))
            .map(([, validator]) => validator);
    }
    getAllValidators() {
        return Array.from(this.validators.values());
    }
    async createFromFactory(type, name, config) {
        const key = `${type}:${name}`;
        const factory = this.factories.get(key);
        if (factory) {
            const validator = factory.create(config);
            this.register(validator);
            return validator;
        }
        return undefined;
    }
}
exports.ValidatorRegistry = ValidatorRegistry;
//# sourceMappingURL=validator.js.map