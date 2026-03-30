"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebSocketEvent = exports.ValidationRequestSchema = exports.IssueType = exports.ValidatorSource = exports.ValidatorType = exports.Severity = void 0;
const zod_1 = require("zod");
// Severity levels
var Severity;
(function (Severity) {
    Severity["CRITICAL"] = "critical";
    Severity["MAJOR"] = "major";
    Severity["MINOR"] = "minor";
    Severity["INFO"] = "info";
})(Severity || (exports.Severity = Severity = {}));
// Validator types
var ValidatorType;
(function (ValidatorType) {
    ValidatorType["CODE"] = "code";
    ValidatorType["TEXT"] = "text";
    ValidatorType["DESIGN"] = "design";
})(ValidatorType || (exports.ValidatorType = ValidatorType = {}));
// Validator sources
var ValidatorSource;
(function (ValidatorSource) {
    ValidatorSource["ESLINT"] = "eslint";
    ValidatorSource["ESLINT_READY"] = "eslint-ready";
    ValidatorSource["FLAKE8"] = "flake8";
    ValidatorSource["SEMGREP"] = "semgrep";
    ValidatorSource["AXE_CORE"] = "axe-core";
    ValidatorSource["GPT4"] = "gpt-4";
    ValidatorSource["CLAUDE"] = "claude-3";
    ValidatorSource["GEMINI"] = "gemini-pro";
    ValidatorSource["GROQ_LLAMA"] = "groq-llama";
    ValidatorSource["GROQ_LLAMA_70B"] = "groq-llama-70b";
    ValidatorSource["GROQ_LLAMA_70B_ALT"] = "groq-llama-70b-alt";
    ValidatorSource["LOCAL_GRAMMAR"] = "local-grammar";
    ValidatorSource["CONTRAST"] = "contrast-checker";
    ValidatorSource["CROSS_VALIDATOR"] = "cross-validator";
})(ValidatorSource || (exports.ValidatorSource = ValidatorSource = {}));
// Issue types (more granular than ValidatorType)
var IssueType;
(function (IssueType) {
    IssueType["BUG"] = "bug";
    IssueType["SECURITY"] = "security";
    IssueType["PERFORMANCE"] = "performance";
    IssueType["STYLE"] = "style";
    IssueType["QUALITY"] = "quality";
    IssueType["CODE"] = "code";
    IssueType["TEXT"] = "text";
    IssueType["DESIGN"] = "design";
})(IssueType || (exports.IssueType = IssueType = {}));
// Validation request schemas
exports.ValidationRequestSchema = zod_1.z.object({
    fileName: zod_1.z.string().optional(),
    fileType: zod_1.z.enum(['code', 'text', 'design']).optional(),
    language: zod_1.z.string().optional(),
    content: zod_1.z.string(),
    validationScope: zod_1.z.enum(['full_file', 'selection']).optional(),
    selectionRanges: zod_1.z.array(zod_1.z.object({
        start: zod_1.z.number(),
        end: zod_1.z.number()
    })).optional(),
    selectionLineRange: zod_1.z.object({
        startLine: zod_1.z.number(),
        endLine: zod_1.z.number()
    }).optional(),
    preferences: zod_1.z.object({
        privacyMode: zod_1.z.enum(['local-only', 'third-party-allowed', 'enterprise']).optional(),
        styleGuide: zod_1.z.string().optional(),
        tone: zod_1.z.string().optional(),
        maxIssues: zod_1.z.number().optional(),
        severityFilter: zod_1.z.array(zod_1.z.enum(['critical', 'major', 'minor', 'info'])).optional()
    }).optional()
});
// WebSocket events
var WebSocketEvent;
(function (WebSocketEvent) {
    WebSocketEvent["VALIDATION_STARTED"] = "validation.started";
    WebSocketEvent["VALIDATION_PROGRESS"] = "validation.progress";
    WebSocketEvent["VALIDATION_RESULT"] = "validation.result";
    WebSocketEvent["ALERT_QUOTA"] = "alert.quota";
    WebSocketEvent["BILLING_UPDATE"] = "billing.update";
})(WebSocketEvent || (exports.WebSocketEvent = WebSocketEvent = {}));
//# sourceMappingURL=validation.js.map