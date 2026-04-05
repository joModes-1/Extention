"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.fileDiscoveryService = exports.FileDiscoveryService = void 0;
const logger_1 = require("../config/logger");
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const DEFAULT_EXCLUDE_PATTERNS = [
    // Dependencies and package managers
    'node_modules',
    'bower_components',
    'jspm_packages',
    '.pnpm-store',
    'vendor', // PHP/Composer
    // Build outputs
    'dist',
    'build',
    'out',
    '.output',
    '.nuxt',
    '.next',
    '.vercel',
    '.serverless',
    'target', // Rust/Java build
    'bin',
    'obj',
    // DevOps / Infrastructure
    '.docker',
    'docker',
    '.dockerignore',
    '.kubernetes',
    '.k8s',
    'helm',
    'charts',
    '.helm',
    // Cloud / Deployment Artifacts
    '.firebase',
    '.netlify',
    '.aws',
    '.sst',
    '.server',
    '.now',
    '.vercel',
    '.amplify',
    // Coverage and test reports
    'coverage',
    '.nyc_output',
    '.coverage',
    'htmlcov',
    '__pycache__',
    '.pytest_cache',
    '.tox',
    // Testing directories and mock data
    '__tests__',
    '__mocks__',
    '__fixtures__',
    'cypress',
    'playwright-report',
    'test-results',
    'tests',
    'test',
    'spec',
    '.spec',
    '*.spec.*',
    '*.test.*',
    'e2e',
    'integration-tests',
    'unit-tests',
    'vitest-coverage',
    'jest-coverage',
    // Monorepo / Tooling Systems
    '.nx',
    '.lerna',
    'rush',
    'pnpm-workspace.yaml',
    // AI / ML Projects
    '.ipynb_checkpoints',
    '.mlflow',
    'wandb',
    '.dvc',
    'models',
    'checkpoints',
    '*.h5',
    '*.pkl',
    '*.pickle',
    '*.onnx',
    '*.pt',
    '*.pth',
    '*.ckpt',
    '*.safetensors',
    // Version control
    '.git',
    '.svn',
    '.hg',
    // IDE and editor files
    '.vscode',
    '.idea',
    '.vs',
    '*.swp',
    '*.swo',
    '*~',
    '.DS_Store',
    'Thumbs.db',
    // Cache directories
    '.cache',
    '.turbo',
    '.parcel-cache',
    '.webpack',
    '.rollup.cache',
    '.eslintcache',
    '.stylelintcache',
    '.prettiercache',
    '.cache-loader',
    // Log files
    '*.log',
    '*.logs',
    'logs',
    'npm-debug.log*',
    'yarn-debug.log*',
    'yarn-error.log*',
    'pnpm-debug.log*',
    'lerna-debug.log*',
    '*.out',
    '*.err',
    '*.pid',
    // Lock files (not actual source code)
    '*.lock',
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'composer.lock',
    'Pipfile.lock',
    'Gemfile.lock',
    'Cargo.lock',
    'poetry.lock',
    'bun.lockb',
    // Minified/bundled files
    '*.min.js',
    '*.min.css',
    '*.min.map',
    '*.bundle.js',
    '*.chunk.js',
    // Generated files
    '*.generated.*',
    '*.gen.*',
    '*.d.ts', // Type definitions (generated)
    '*.d.mts',
    '*.d.cts',
    // Config files (not source code to validate)
    '.prettierrc*',
    '.eslintrc*',
    '.stylelintrc*',
    '.babelrc*',
    '.postcssrc*',
    '.browserslistrc',
    '.editorconfig',
    '.gitignore',
    '.gitattributes',
    '.npmignore',
    '.dockerignore',
    '.env*', // Environment files
    '.env.local',
    '.env.development',
    '.env.production',
    '.env.test',
    '.secrets',
    'Makefile',
    'makefile',
    'CMakeLists.txt',
    '*.mk',
    '*.cmake',
    // Documentation files (not code)
    '*.md',
    '*.markdown',
    '*.txt',
    '*.rst',
    'LICENSE*',
    'LICENSE-*',
    'COPYING*',
    'AUTHORS*',
    'CONTRIBUTORS*',
    'CHANGELOG*',
    'HISTORY*',
    'NOTICE*',
    'README*',
    'TODO*',
    // Image and media files
    '*.png',
    '*.jpg',
    '*.jpeg',
    '*.gif',
    '*.svg',
    '*.ico',
    '*.webp',
    '*.bmp',
    '*.tiff',
    '*.mp3',
    '*.mp4',
    '*.wav',
    '*.avi',
    '*.mov',
    '*.webm',
    '*.ogg',
    '*.pdf',
    '*.doc',
    '*.docx',
    '*.xls',
    '*.xlsx',
    // Font files
    '*.woff',
    '*.woff2',
    '*.ttf',
    '*.eot',
    '*.otf',
    // Data files
    '*.json', // Most JSON files are config/data, not source code
    '*.yaml',
    '*.yml',
    '*.xml',
    '*.csv',
    '*.tsv',
    '*.sql', // SQL dumps
    // Database / Local Dev Storage
    '*.sqlite',
    '*.db',
    '*.db3',
    '*.sqlite3',
    '*.realm',
    // Binary / Compiled Language Artifacts
    '*.o',
    '*.so',
    '*.dll',
    '*.exe',
    '*.bin',
    '*.dylib',
    '*.a',
    '*.lib',
    '*.class',
    '*.jar',
    '*.war',
    '*.ear',
    // Mobile Development - Android
    '.gradle',
    'captures',
    '.externalNativeBuild',
    // Mobile Development - iOS
    'DerivedData',
    '.build',
    'xcuserdata',
    '*.xcworkspace',
    '*.xcodeproj',
    'Pods',
    'Podfile.lock',
    // Static Site Generators
    '.public',
    '.storybook',
    // Archive files
    '*.zip',
    '*.tar',
    '*.gz',
    '*.bz2',
    '*.7z',
    '*.rar',
    // Other generated/non-code files
    '*.map', // Source maps
    '*.tmp',
    '*.temp',
    '*.bak',
    '*.backup',
    '*.orig',
    '*.rej',
    '.terraform',
    '*.tfstate*',
];
const LANGUAGE_EXTENSIONS = {
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.js': 'javascript',
    '.jsx': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.py': 'python',
    '.java': 'java',
    '.go': 'go',
    '.rs': 'rust',
    '.cpp': 'cpp',
    '.cc': 'cpp',
    '.cxx': 'cpp',
    '.c': 'c',
    '.cs': 'csharp',
    '.rb': 'ruby',
    '.php': 'php',
    '.swift': 'swift',
    '.kt': 'kotlin',
    '.scala': 'scala',
    '.vue': 'vue',
    '.svelte': 'svelte'
};
// AI Model pricing (per 1K tokens) - approximate for cost estimation
const AI_MODEL_PRICING = {
    'claude-3-opus': { input: 0.015, output: 0.075, description: 'Claude 3 Opus' },
    'claude-3-sonnet': { input: 0.003, output: 0.015, description: 'Claude 3 Sonnet' },
    'claude-3-haiku': { input: 0.00025, output: 0.00125, description: 'Claude 3 Haiku' },
    'gpt-4': { input: 0.03, output: 0.06, description: 'GPT-4' },
    'gpt-4-turbo': { input: 0.01, output: 0.03, description: 'GPT-4 Turbo' },
    'gpt-3.5-turbo': { input: 0.0005, output: 0.0015, description: 'GPT-3.5 Turbo' },
    'groq-llama-3-70b': { input: 0.0007, output: 0.0009, description: 'Groq Llama 3 70B' },
    'groq-llama-3-8b': { input: 0.0002, output: 0.0002, description: 'Groq Llama 3 8B' },
    'default': { input: 0.003, output: 0.012, description: 'Default (Sonnet-level)' }
};
// Average tokens per line of code (conservative estimate)
const TOKENS_PER_LINE = 4.5;
// Entry point patterns for file prioritization
const ENTRY_PATTERNS = [
    /index\.(ts|tsx|js|jsx|mjs)$/i,
    /main\.(ts|tsx|js|jsx|mjs)$/i,
    /app\.(ts|tsx|js|jsx|mjs)$/i,
    /server\.(ts|tsx|js|jsx|mjs)$/i,
    /cli\.(ts|tsx|js|jsx|mjs)$/i,
    /^(src|lib|app)\/index\./i,
    /^(src|lib|app)\/main\./i
];
class FileDiscoveryService {
    async discover(workspaceRoot, options = {}) {
        const startTime = Date.now();
        const { excludePatterns = DEFAULT_EXCLUDE_PATTERNS, maxFileSizeBytes = 1024 * 1024, // 1MB
        maxFiles = 10000 } = options;
        logger_1.logger.info('[FileDiscovery] Starting workspace scan', { workspaceRoot });
        // Verify directory exists and is accessible
        try {
            const stats = await fs.stat(workspaceRoot);
            if (!stats.isDirectory()) {
                logger_1.logger.error('[FileDiscovery] Path is not a directory', { workspaceRoot });
                return this.createEmptyResult(options);
            }
        }
        catch (error) {
            logger_1.logger.error('[FileDiscovery] Cannot access workspace', {
                workspaceRoot,
                error: error?.message || error?.code || String(error)
            });
            return this.createEmptyResult(options);
        }
        const files = [];
        const largeFiles = [];
        const languages = new Map();
        await this.scanDirectory(workspaceRoot, '', files, largeFiles, languages, {
            excludePatterns,
            maxFileSizeBytes,
            maxFiles,
            currentCount: 0
        });
        const totalLines = files.reduce((sum, f) => sum + f.lineCount, 0);
        const totalSizeBytes = files.reduce((sum, f) => sum + f.size, 0);
        const entryPoints = files.filter(f => f.isEntryPoint).map(f => f.relativePath);
        // Cost estimation based on AI model pricing
        const aiModel = options.aiModel || 'default';
        const modelPricing = AI_MODEL_PRICING[aiModel] || AI_MODEL_PRICING['default'];
        // Estimate tokens (input: code content, output: analysis results)
        // Input tokens: lines × TOKENS_PER_LINE
        // Output tokens: assume ~500 tokens per file for analysis results
        const estimatedInputTokens = totalLines * TOKENS_PER_LINE;
        const estimatedOutputTokens = files.length * 500; // Approximate output per file
        // Calculate cost (price is per 1K tokens)
        const inputCost = (estimatedInputTokens / 1000) * modelPricing.input;
        const outputCost = (estimatedOutputTokens / 1000) * modelPricing.output;
        const estimatedCost = inputCost + outputCost;
        // Time estimation: ~2s per file for AI validators, faster for local
        const estimatedTimeSeconds = files.length * 2.5;
        const result = {
            fileCount: files.length,
            totalLines,
            totalSizeBytes,
            estimatedCost: Math.round(estimatedCost * 100) / 100,
            estimatedTimeSeconds: Math.round(estimatedTimeSeconds),
            files: this.sortByPriority(files),
            largeFiles,
            entryPoints,
            languages,
            costBreakdown: {
                model: aiModel,
                inputTokens: Math.round(estimatedInputTokens),
                outputTokens: Math.round(estimatedOutputTokens),
                inputCost: Math.round(inputCost * 1000) / 1000,
                outputCost: Math.round(outputCost * 1000) / 1000,
                description: modelPricing.description
            }
        };
        logger_1.logger.info('[FileDiscovery] Scan complete', {
            durationMs: Date.now() - startTime,
            filesFound: files.length,
            totalLines,
            estimatedCost: result.estimatedCost,
            entryPoints: entryPoints.length,
            aiModel: modelPricing.description
        });
        return result;
    }
    createEmptyResult(options) {
        const aiModel = options.aiModel || 'default';
        const modelPricing = AI_MODEL_PRICING[aiModel] || AI_MODEL_PRICING['default'];
        return {
            fileCount: 0,
            totalLines: 0,
            totalSizeBytes: 0,
            estimatedCost: 0,
            estimatedTimeSeconds: 0,
            files: [],
            largeFiles: [],
            entryPoints: [],
            languages: new Map(),
            costBreakdown: {
                model: aiModel,
                inputTokens: 0,
                outputTokens: 0,
                inputCost: 0,
                outputCost: 0,
                description: modelPricing.description
            }
        };
    }
    async scanDirectory(root, relativeDir, files, largeFiles, languages, config) {
        if (config.currentCount >= config.maxFiles) {
            return;
        }
        const currentDir = path.join(root, relativeDir);
        try {
            const entries = await fs.readdir(currentDir, { withFileTypes: true });
            for (const entry of entries) {
                const relativePath = relativeDir
                    ? path.join(relativeDir, entry.name)
                    : entry.name;
                // Check exclusion patterns
                if (this.shouldExclude(entry.name, relativePath, config.excludePatterns)) {
                    continue;
                }
                if (entry.isDirectory()) {
                    await this.scanDirectory(root, relativePath, files, largeFiles, languages, config);
                }
                else if (entry.isFile()) {
                    const fullPath = path.join(root, relativePath);
                    const stat = await fs.stat(fullPath);
                    // Check file size
                    if (stat.size > config.maxFileSizeBytes) {
                        largeFiles.push({
                            path: fullPath,
                            size: stat.size,
                            relativePath
                        });
                        continue;
                    }
                    const language = this.detectLanguage(entry.name);
                    if (!language) {
                        continue; // Skip non-code files
                    }
                    // Count lines (quick read)
                    const lineCount = await this.countLines(fullPath);
                    const isEntryPoint = this.isEntryPoint(entry.name, relativePath);
                    const discoveredFile = {
                        path: fullPath,
                        relativePath,
                        size: stat.size,
                        language,
                        isEntryPoint,
                        lineCount,
                        lastModified: stat.mtime
                    };
                    files.push(discoveredFile);
                    config.currentCount++;
                    // Track language counts
                    languages.set(language, (languages.get(language) || 0) + 1);
                    if (config.currentCount >= config.maxFiles) {
                        logger_1.logger.warn('[FileDiscovery] Max files limit reached', { maxFiles: config.maxFiles });
                        return;
                    }
                }
            }
        }
        catch (error) {
            logger_1.logger.warn('[FileDiscovery] Error reading directory', {
                dir: currentDir,
                error: error?.message || error?.code || String(error)
            });
        }
    }
    shouldExclude(name, relativePath, patterns) {
        const normalizedPath = relativePath.replace(/\\/g, '/');
        return patterns.some(pattern => {
            // Escape regex special characters except * which is our glob wildcard
            const escapedPattern = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
            if (pattern.includes('*')) {
                // Convert glob * to regex .*
                const regexPattern = escapedPattern.replace(/\*/g, '.*');
                const regex = new RegExp(`^${regexPattern}$`);
                // Check against file name, relative path, and any path segment
                return regex.test(name) ||
                    regex.test(normalizedPath) ||
                    normalizedPath.split('/').some(segment => regex.test(segment));
            }
            // Exact match for directory/file name
            if (name === pattern)
                return true;
            // Directory match anywhere in path (e.g., node_modules at any level)
            if (normalizedPath.includes(`/${pattern}/`))
                return true;
            // Starts with pattern (for .env*, .prettierrc*, etc.)
            if (pattern.startsWith('.') && name.startsWith(pattern))
                return true;
            return false;
        });
    }
    detectLanguage(fileName) {
        const ext = path.extname(fileName).toLowerCase();
        return LANGUAGE_EXTENSIONS[ext] || null;
    }
    isEntryPoint(fileName, relativePath) {
        const normalizedPath = relativePath.replace(/\\/g, '/');
        return ENTRY_PATTERNS.some(pattern => pattern.test(normalizedPath));
    }
    async countLines(filePath) {
        try {
            const content = await fs.readFile(filePath, 'utf-8');
            return content.split(/\r?\n/).length;
        }
        catch {
            return 0;
        }
    }
    sortByPriority(files) {
        return [...files].sort((a, b) => {
            // Entry points first
            if (a.isEntryPoint && !b.isEntryPoint)
                return -1;
            if (!a.isEntryPoint && b.isEntryPoint)
                return 1;
            // Then by recency (newer first)
            const timeDiff = b.lastModified.getTime() - a.lastModified.getTime();
            if (timeDiff !== 0)
                return timeDiff;
            // Then by size (smaller first)
            return a.size - b.size;
        });
    }
}
exports.FileDiscoveryService = FileDiscoveryService;
exports.fileDiscoveryService = new FileDiscoveryService();
//# sourceMappingURL=FileDiscoveryService.js.map