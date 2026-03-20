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

export { DiffAnalyzer, IncrementalValidationInput, AffectedRange, DiffResult, LineChange } from './diffAnalyzer';
export { 
  IncrementalValidator, 
  IncrementalValidationConfig, 
  CachedValidation,
  CodeSlice,
  extractChangedSlices,
  computeContentHash
} from './incrementalValidator';
