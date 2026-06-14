/**
 * Script to create an admin user in the database
 * 
 * Usage:
 *   cd apps/api
 *   npx ts-node src/scripts/create-admin.ts
 * 
 * Or:
 *   npm run create-admin
 */

import mongoose from 'mongoose';
import { config } from '../config';
import { User } from '../models/User';
import { CreditService } from '../services/CreditService';
import { UserPlan, UserRole } from '@ai-validator/shared/types';

// Read credentials from environment — never hardcode them in source (SEC-P1-12).
// Usage: ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=ChangeMe! npx ts-node src/scripts/create-admin.ts
const ADMIN_CONFIG = {
  email: (() => {
    const e = process.env.ADMIN_EMAIL;
    if (!e) throw new Error('ADMIN_EMAIL env var is required');
    return e;
  })(),
  password: (() => {
    const p = process.env.ADMIN_PASSWORD;
    if (!p || p.length < 12) throw new Error('ADMIN_PASSWORD env var must be at least 12 characters');
    return p;
  })(),
  name: process.env.ADMIN_NAME || 'System Administrator'
};

async function createAdminUser() {
  try {
    // Connect to MongoDB
    console.log('Connecting to database...');
    await mongoose.connect(config.database?.mongoUri || process.env.MONGODB_URI || 'mongodb://localhost:27017/ai-validator', {
      dbName: config.database?.dbName || process.env.DB_NAME || 'ai_validator'
    });
    console.log('Connected to database');

    // Check if admin user already exists
    const existingUser = await User.findOne({ email: ADMIN_CONFIG.email.toLowerCase() });
    
    if (existingUser) {
      // Check if already an admin
      const userRole = (existingUser as any).role;
      if (userRole === UserRole.ADMIN) {
        console.log(`User ${ADMIN_CONFIG.email} is already an admin.`);
        // Ensure admin is marked as verified
        if (!(existingUser as any).emailVerified) {
          (existingUser as any).emailVerified = true;
          await existingUser.save();
          console.log(`Also marked admin as email verified.`);
        }
      } else {
        // Update existing user to admin
        (existingUser as any).role = UserRole.ADMIN;
        (existingUser as any).plan = UserPlan.ENTERPRISE;
        (existingUser as any).emailVerified = true;  // Auto-verify admin
        (existingUser as any).status = 'active';
        await existingUser.save();
        console.log(`Updated existing user ${ADMIN_CONFIG.email} to admin role (marked as verified).`);
      }
      await mongoose.disconnect();
      return;
    }

    // Create new admin user
    console.log(`Creating admin user: ${ADMIN_CONFIG.email}`);
    
    const adminUser = new User({
      email: ADMIN_CONFIG.email.toLowerCase(),
      password: ADMIN_CONFIG.password,
      name: ADMIN_CONFIG.name,
      role: UserRole.ADMIN,
      plan: UserPlan.ENTERPRISE,
      emailVerified: true,  // Auto-verify admin
      status: 'active'
    });

    await adminUser.save();
    
    // Initialize credits for admin
    await CreditService.initializeUser((adminUser as any)._id.toString(), UserPlan.ENTERPRISE);
    
    console.log('========================================');
    console.log('Admin user created successfully!');
    console.log('========================================');
    console.log(`Email: ${ADMIN_CONFIG.email}`);
    // Do NOT print the password — it belongs in the operator's secrets store, not logs.
    console.log(`Role:  ${UserRole.ADMIN}`);
    console.log(`Plan:  ${UserPlan.ENTERPRISE}`);
    console.log('========================================');
    
    await mongoose.disconnect();
    console.log('\nDisconnected from database');
    
  } catch (error) {
    console.error('Failed to create admin user:', error);
    process.exit(1);
  }
}

// Run the script
createAdminUser();
