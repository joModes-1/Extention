"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ModelRotator = void 0;
const logger_1 = require("../config/logger");
class ModelRotator {
    models = [];
    usage = new Map();
    currentIndex = 0;
    rotationEnabled = true;
    fallbackEnabled = true;
    constructor() {
        this.initializeDefaultModels();
    }
    /**
     * Initialize all 14+ free models from Groq and OpenRouter
     */
    initializeDefaultModels() {
        // Groq Models (6)
        this.models.push({
            id: 'llama-3.3-70b-versatile',
            name: 'Llama 3.3 70B Versatile',
            provider: 'groq',
            contextLength: 128000,
            priority: 1,
            rateLimits: {
                requestsPerMinute: 30,
                tokensPerMinute: 144000,
                tokensPerDay: 1000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: true
            },
            apiEndpoint: 'https://api.groq.com/openai/v1'
        }, {
            id: 'gpt-oss-120b',
            name: 'GPT-OSS 120B',
            provider: 'groq',
            contextLength: 4000,
            priority: 2,
            rateLimits: {
                requestsPerMinute: 30,
                tokensPerMinute: 144000,
                tokensPerDay: 1000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: false
            },
            apiEndpoint: 'https://api.groq.com/openai/v1'
        }, {
            id: 'gpt-oss-20b',
            name: 'GPT-OSS 20B',
            provider: 'groq',
            contextLength: 8000,
            priority: 3,
            rateLimits: {
                requestsPerMinute: 30,
                tokensPerMinute: 144000,
                tokensPerDay: 1000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: false
            },
            apiEndpoint: 'https://api.groq.com/openai/v1'
        }, {
            id: 'llama-3.1-8b-instant',
            name: 'Llama 3.1 8B Instant',
            provider: 'groq',
            contextLength: 128000,
            priority: 4,
            rateLimits: {
                requestsPerMinute: 60,
                tokensPerMinute: 300000,
                tokensPerDay: 2000000
            },
            capabilities: {
                coding: true,
                reasoning: false,
                largeContext: true
            },
            apiEndpoint: 'https://api.groq.com/openai/v1'
        }, {
            id: 'compound',
            name: 'Groq Compound',
            provider: 'groq',
            contextLength: 128000,
            priority: 5,
            rateLimits: {
                requestsPerMinute: 30,
                tokensPerMinute: 144000,
                tokensPerDay: 1000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: true
            },
            apiEndpoint: 'https://api.groq.com/openai/v1'
        }, {
            id: 'compound-mini',
            name: 'Groq Compound Mini',
            provider: 'groq',
            contextLength: 128000,
            priority: 6,
            rateLimits: {
                requestsPerMinute: 60,
                tokensPerMinute: 300000,
                tokensPerDay: 2000000
            },
            capabilities: {
                coding: true,
                reasoning: false,
                largeContext: true
            },
            apiEndpoint: 'https://api.groq.com/openai/v1'
        });
        // OpenRouter Models (8)
        this.models.push({
            id: 'openrouter/aurora-alpha',
            name: 'Aurora Alpha',
            provider: 'openrouter',
            contextLength: 128000,
            priority: 1,
            rateLimits: {
                requestsPerMinute: 20,
                tokensPerMinute: 100000,
                tokensPerDay: 8000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: true
            },
            apiEndpoint: 'https://openrouter.ai/api/v1'
        }, {
            id: 'nvidia/nemotron-3-nano-30b-a3b:free',
            name: 'Nemotron 3 Nano 30B A3B',
            provider: 'openrouter',
            contextLength: 256000,
            priority: 2,
            rateLimits: {
                requestsPerMinute: 20,
                tokensPerMinute: 100000,
                tokensPerDay: 8000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: true
            },
            apiEndpoint: 'https://openrouter.ai/api/v1'
        }, {
            id: 'arcee-ai/trinity-large-preview:free',
            name: 'Trinity Large Preview',
            provider: 'openrouter',
            contextLength: 131000,
            priority: 3,
            rateLimits: {
                requestsPerMinute: 20,
                tokensPerMinute: 100000,
                tokensPerDay: 8000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: true
            },
            apiEndpoint: 'https://openrouter.ai/api/v1'
        }, {
            id: 'stepfun/step-3.5-flash:free',
            name: 'Step 3.5 Flash',
            provider: 'openrouter',
            contextLength: 256000,
            priority: 4,
            rateLimits: {
                requestsPerMinute: 20,
                tokensPerMinute: 100000,
                tokensPerDay: 8000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: true
            },
            apiEndpoint: 'https://openrouter.ai/api/v1'
        }, {
            id: 'openrouter/free',
            name: 'OpenRouter Free Router',
            provider: 'openrouter',
            contextLength: 200000,
            priority: 5,
            rateLimits: {
                requestsPerMinute: 20,
                tokensPerMinute: 100000,
                tokensPerDay: 8000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: true
            },
            apiEndpoint: 'https://openrouter.ai/api/v1'
        }, {
            id: 'upstage/solar-pro-3:free',
            name: 'Solar Pro 3',
            provider: 'openrouter',
            contextLength: 128000,
            priority: 6,
            rateLimits: {
                requestsPerMinute: 20,
                tokensPerMinute: 100000,
                tokensPerDay: 8000000
            },
            capabilities: {
                coding: true,
                reasoning: false,
                largeContext: true
            },
            apiEndpoint: 'https://openrouter.ai/api/v1'
        }, {
            id: 'liquid/lfm-2.5-1.2b-thinking:free',
            name: 'LFM 2.5 1.2B Thinking',
            provider: 'openrouter',
            contextLength: 32000,
            priority: 7,
            rateLimits: {
                requestsPerMinute: 20,
                tokensPerMinute: 100000,
                tokensPerDay: 8000000
            },
            capabilities: {
                coding: true,
                reasoning: true,
                largeContext: false
            },
            apiEndpoint: 'https://openrouter.ai/api/v1'
        }, {
            id: 'liquid/lfm-2.5-1.2b-instruct:free',
            name: 'LFM 2.5 1.2B Instruct',
            provider: 'openrouter',
            contextLength: 32000,
            priority: 8,
            rateLimits: {
                requestsPerMinute: 20,
                tokensPerMinute: 100000,
                tokensPerDay: 8000000
            },
            capabilities: {
                coding: true,
                reasoning: false,
                largeContext: false
            },
            apiEndpoint: 'https://openrouter.ai/api/v1'
        });
        // Initialize usage tracking for all models
        for (const model of this.models) {
            this.usage.set(model.id, {
                modelId: model.id,
                lastUsed: 0,
                requestCount: 0,
                tokenCount: 0,
                isAvailable: true,
                nextAvailableTime: 0,
                consecutiveFailures: 0
            });
        }
        logger_1.logger.info(`ModelRotator initialized with ${this.models.length} models`, {
            groq: this.models.filter(m => m.provider === 'groq').length,
            openrouter: this.models.filter(m => m.provider === 'openrouter').length
        });
    }
    /**
     * Gets the next available model using smart rotation
     */
    async getNextAvailableModel(requirements) {
        const now = Date.now();
        // Filter models by requirements
        let candidates = this.models;
        if (requirements) {
            candidates = this.models.filter(model => {
                if (requirements.coding && !model.capabilities.coding)
                    return false;
                if (requirements.reasoning && !model.capabilities.reasoning)
                    return false;
                if (requirements.largeContext && !model.capabilities.largeContext)
                    return false;
                return true;
            });
        }
        // Sort by priority first
        candidates = candidates.sort((a, b) => a.priority - b.priority);
        // Try to find an available model
        for (const model of candidates) {
            const usage = this.usage.get(model.id);
            if (!usage)
                continue;
            // Check if model is available
            if (await this.isModelAvailable(model, now)) {
                return model;
            }
        }
        // If no model is available, find the one that will be available soonest
        if (this.fallbackEnabled && candidates.length > 0) {
            const sortedByAvailability = candidates
                .map(model => ({
                model,
                nextAvailable: this.usage.get(model.id)?.nextAvailableTime || now
            }))
                .sort((a, b) => a.nextAvailable - b.nextAvailable);
            const soonest = sortedByAvailability[0];
            if (soonest && soonest.nextAvailable > now) {
                // Wait until the model is available
                const waitTime = soonest.nextAvailable - now;
                logger_1.logger.info(`Waiting ${waitTime}ms for model ${soonest.model.id} to become available`);
                await this.delay(waitTime);
                return soonest.model;
            }
        }
        return null;
    }
    /**
     * Checks if a model is currently available based on rate limits
     */
    async isModelAvailable(model, now) {
        const usage = this.usage.get(model.id);
        if (!usage)
            return false;
        // Check if model is marked as unavailable
        if (!usage.isAvailable && usage.nextAvailableTime > now) {
            return false;
        }
        // Check consecutive failures
        if (usage.consecutiveFailures >= 3) {
            // Mark as unavailable for 5 minutes
            usage.isAvailable = false;
            usage.nextAvailableTime = now + (5 * 60 * 1000);
            return false;
        }
        // Check rate limits
        const timeSinceLastRequest = now - usage.lastUsed;
        const minSpacing = Math.ceil(60000 / model.rateLimits.requestsPerMinute);
        if (timeSinceLastRequest < minSpacing) {
            return false;
        }
        return true;
    }
    /**
     * Records usage of a model
     */
    recordUsage(modelId, tokensUsed = 0, success = true) {
        const usage = this.usage.get(modelId);
        if (!usage)
            return;
        const now = Date.now();
        usage.lastUsed = now;
        usage.requestCount++;
        usage.tokenCount += tokensUsed;
        const model = this.models.find(m => m.id === modelId);
        if (model) {
            // Calculate next available time based on rate limits
            const minSpacing = Math.ceil(60000 / model.rateLimits.requestsPerMinute);
            usage.nextAvailableTime = now + minSpacing;
        }
        if (success) {
            usage.consecutiveFailures = 0;
        }
        else {
            usage.consecutiveFailures++;
        }
        logger_1.logger.debug(`Model ${modelId} usage recorded`, {
            success,
            tokensUsed,
            totalRequests: usage.requestCount
        });
    }
    /**
     * Marks a model as failed and temporarily disables it
     */
    markModelFailed(modelId, error) {
        const usage = this.usage.get(modelId);
        if (!usage)
            return;
        usage.consecutiveFailures++;
        if (usage.consecutiveFailures >= 3) {
            // Disable for 5 minutes
            usage.isAvailable = false;
            usage.nextAvailableTime = Date.now() + (5 * 60 * 1000);
            logger_1.logger.warn(`Model ${modelId} disabled for 5 minutes due to consecutive failures`, {
                failures: usage.consecutiveFailures,
                error
            });
        }
    }
    /**
     * Resets a model's availability
     */
    resetModel(modelId) {
        const usage = this.usage.get(modelId);
        if (usage) {
            usage.isAvailable = true;
            usage.consecutiveFailures = 0;
            usage.nextAvailableTime = 0;
        }
    }
    /**
     * Gets all models
     */
    getAllModels() {
        return [...this.models];
    }
    /**
     * Gets available models
     */
    getAvailableModels() {
        const now = Date.now();
        return this.models.filter(model => {
            const usage = this.usage.get(model.id);
            return usage?.isAvailable && usage.nextAvailableTime <= now;
        });
    }
    /**
     * Gets usage statistics for all models
     */
    getStatistics() {
        return Array.from(this.usage.values()).map(u => ({
            modelId: u.modelId,
            requestCount: u.requestCount,
            tokenCount: u.tokenCount,
            isAvailable: u.isAvailable,
            consecutiveFailures: u.consecutiveFailures
        }));
    }
    /**
     * Adds a custom model
     */
    addModel(model) {
        this.models.push(model);
        this.usage.set(model.id, {
            modelId: model.id,
            lastUsed: 0,
            requestCount: 0,
            tokenCount: 0,
            isAvailable: true,
            nextAvailableTime: 0,
            consecutiveFailures: 0
        });
    }
    /**
     * Enables or disables model rotation
     */
    setRotationEnabled(enabled) {
        this.rotationEnabled = enabled;
    }
    /**
     * Enables or disables fallback waiting
     */
    setFallbackEnabled(enabled) {
        this.fallbackEnabled = enabled;
    }
    /**
     * Gets the best model for a specific chunk based on size and complexity
     */
    getModelForChunk(chunk, preferredModel) {
        // Count functions and complexity in chunk
        const sliceCount = chunk.slices?.length || 1;
        const maxContext = Math.max(...(chunk.slices?.map((s) => s.graph?.nodes?.length || 0) || [0]));
        const requirements = {
            coding: true,
            reasoning: sliceCount > 5 || maxContext > 50,
            largeContext: maxContext > 100
        };
        // If preferred model specified, try it first
        if (preferredModel) {
            const preferred = this.models.find(m => m.id === preferredModel);
            if (preferred) {
                const usage = this.usage.get(preferred.id);
                if (usage?.isAvailable && usage.nextAvailableTime <= Date.now()) {
                    return Promise.resolve(preferred);
                }
            }
        }
        return this.getNextAvailableModel(requirements);
    }
    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
exports.ModelRotator = ModelRotator;
exports.default = ModelRotator;
//# sourceMappingURL=ModelRotator.js.map