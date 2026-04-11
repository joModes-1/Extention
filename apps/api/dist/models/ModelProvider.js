"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ModelProvider = void 0;
const mongoose_1 = require("mongoose");
const modelProviderSchema = new mongoose_1.Schema({
    userId: {
        type: String,
        required: true,
        index: true
    },
    provider: {
        type: String,
        required: true,
        enum: ['openai', 'anthropic', 'google', 'azure', 'openrouter', 'custom']
    },
    name: {
        type: String,
        required: true,
        trim: true,
        maxlength: 80
    },
    apiKey: {
        type: String,
        required: true,
        trim: true
    },
    defaultModel: {
        type: String,
        trim: true
    },
    baseUrl: {
        type: String,
        trim: true
    }
}, {
    timestamps: true
});
modelProviderSchema.index({ userId: 1, provider: 1, name: 1 }, { unique: false });
modelProviderSchema.set('toJSON', {
    transform: function (doc, ret) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        return ret;
    }
});
exports.ModelProvider = (0, mongoose_1.model)('ModelProvider', modelProviderSchema);
//# sourceMappingURL=ModelProvider.js.map