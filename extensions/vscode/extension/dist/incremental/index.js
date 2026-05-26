"use strict";
/**
 * Incremental Validation Module
 *
 * Provides file-level caching and incremental validation for VS Code extension.
 *
 * Usage:
 * ```typescript
 * import {
 *   IncrementalValidator,
 *   extractChangedSlices,
 *   computeContentHash,
 *   CodeSlice
 * } from './incremental';
 *
 * // On file save
 * const validator = new IncrementalValidator(diagnosticCollection);
 * const { slices, skipValidation } = validator.extractSlicesForValidation(filePath, content);
 *
 * if (!skipValidation) {
 *   sendToAI({ file: filePath, slices });
 * }
 * ```
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.computeContentHash = exports.extractChangedSlices = exports.IncrementalValidator = exports.DiffAnalyzer = void 0;
var diffAnalyzer_1 = require("./diffAnalyzer");
Object.defineProperty(exports, "DiffAnalyzer", { enumerable: true, get: function () { return diffAnalyzer_1.DiffAnalyzer; } });
var incrementalValidator_1 = require("./incrementalValidator");
Object.defineProperty(exports, "IncrementalValidator", { enumerable: true, get: function () { return incrementalValidator_1.IncrementalValidator; } });
Object.defineProperty(exports, "extractChangedSlices", { enumerable: true, get: function () { return incrementalValidator_1.extractChangedSlices; } });
Object.defineProperty(exports, "computeContentHash", { enumerable: true, get: function () { return incrementalValidator_1.computeContentHash; } });
//# sourceMappingURL=index.js.map