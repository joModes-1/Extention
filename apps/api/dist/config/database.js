"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.connectDatabase = connectDatabase;
exports.closeDatabase = closeDatabase;
const mongoose_1 = __importDefault(require("mongoose"));
const index_1 = require("./index");
const logger_1 = require("./logger");
async function connectDatabase() {
    try {
        mongoose_1.default.set('bufferCommands', false);
        mongoose_1.default.connection.on('connected', () => {
            logger_1.logger.info('MongoDB connected');
        });
        await mongoose_1.default.connect(index_1.config.database.mongoUri, {
            dbName: index_1.config.database.dbName,
            retryWrites: true,
            w: 'majority',
            serverSelectionTimeoutMS: 30000,
            socketTimeoutMS: 45000,
            maxPoolSize: 10,
            maxIdleTimeMS: 30000,
            waitQueueTimeoutMS: 30000,
        });
        mongoose_1.default.connection.on('error', (error) => {
            logger_1.logger.error('MongoDB connection error:', error);
        });
        mongoose_1.default.connection.on('disconnected', () => {
            logger_1.logger.warn('MongoDB disconnected');
        });
        mongoose_1.default.connection.on('reconnected', () => {
            logger_1.logger.info('MongoDB reconnected');
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to connect to MongoDB:', error);
        throw error;
    }
}
async function closeDatabase() {
    await mongoose_1.default.connection.close();
}
//# sourceMappingURL=database.js.map