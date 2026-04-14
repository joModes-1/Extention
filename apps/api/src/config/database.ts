import mongoose from 'mongoose';
import { config } from './index';
import { logger } from './logger';

// FIX: Track if listeners have been registered to prevent duplicates
let listenersRegistered = false;

export async function connectDatabase(): Promise<void> {
  try {
    mongoose.set('bufferCommands', false);

    // FIX: Register event listeners BEFORE connecting to catch all errors consistently
    if (!listenersRegistered) {
      mongoose.connection.on('connected', () => {
        logger.info('MongoDB connected');
      });

      mongoose.connection.on('error', (error) => {
        logger.error('MongoDB connection error:', error);
      });

      mongoose.connection.on('disconnected', () => {
        logger.warn('MongoDB disconnected');
      });

      mongoose.connection.on('reconnected', () => {
        logger.info('MongoDB reconnected');
      });

      listenersRegistered = true;
    }

    await mongoose.connect(config.database.mongoUri, {
      dbName: config.database.dbName,
      retryWrites: true,
      w: 'majority',
      serverSelectionTimeoutMS: 30000,
      socketTimeoutMS: 45000,
      maxPoolSize: 10,
      maxIdleTimeMS: 30000,
      waitQueueTimeoutMS: 30000,
    });

  } catch (error) {
    logger.error('Failed to connect to MongoDB:', error);
    throw error;
  }
}

export async function closeDatabase(): Promise<void> {
  try {
    await mongoose.connection.close();
    logger.info('Database connection closed');
  } catch (error) {
    logger.error('Error closing database connection:', error);
    // FIX: Force disconnect if close fails
    try {
      mongoose.disconnect();
    } catch {
      // ignore disconnect errors
    }
    throw error; // Re-throw so caller knows close failed
  }
}
