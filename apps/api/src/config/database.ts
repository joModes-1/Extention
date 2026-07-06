import mongoose from 'mongoose';
import { config } from './index';
import { logger } from './logger';

// FIX: Track if listeners have been registered to prevent duplicates
let listenersRegistered = false;

export async function connectDatabase(): Promise<void> {
  try {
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

    // Retry the connect on transient DNS/SRV failures. mongodb+srv:// URIs do a
    // live DNS SRV lookup (_mongodb._tcp.<cluster>) on every connect; on flaky
    // home/ISP DNS that lookup can time out with `querySrv ETIMEOUT`, which would
    // otherwise fail the whole process/job. We retry a few times with backoff so
    // a momentary DNS blip self-heals instead of taking the connection down.
    const MAX_ATTEMPTS = 5;
    let lastErr: any;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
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
        return; // connected
      } catch (err: any) {
        lastErr = err;
        const msg = String(err?.message || err);
        const isTransientDns =
          /querySrv|ETIMEOUT|ENOTFOUND|EAI_AGAIN|ServerSelectionTimeout|getaddrinfo/i.test(msg);
        if (!isTransientDns || attempt === MAX_ATTEMPTS) break;
        const delay = Math.min(1000 * 2 ** (attempt - 1), 8000); // 1s,2s,4s,8s,8s
        logger.warn(
          `MongoDB connect attempt ${attempt}/${MAX_ATTEMPTS} failed (transient DNS/network): ${msg}. Retrying in ${delay}ms...`,
        );
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    throw lastErr;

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
