"use strict";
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const mongoose_1 = __importDefault(require("mongoose"));
const config_1 = require("../config");
const User_1 = require("../models/User");
const CreditService_1 = require("../services/CreditService");
const types_1 = require("@ai-validator/shared/types");
// Admin user configuration - change these values as needed
const ADMIN_CONFIG = {
    email: 'admin@example.com', // Change to your preferred admin email
    password: 'AdminPass123!', // Change to a secure password (min 8 chars)
    name: 'System Administrator'
};
async function createAdminUser() {
    try {
        // Connect to MongoDB
        console.log('Connecting to database...');
        await mongoose_1.default.connect(config_1.config.database?.mongoUri || process.env.MONGODB_URI || 'mongodb://localhost:27017/ai-validator', {
            dbName: config_1.config.database?.dbName || process.env.DB_NAME || 'ai_validator'
        });
        console.log('Connected to database');
        // Check if admin user already exists
        const existingUser = await User_1.User.findOne({ email: ADMIN_CONFIG.email.toLowerCase() });
        if (existingUser) {
            // Check if already an admin
            const userRole = existingUser.role;
            if (userRole === types_1.UserRole.ADMIN) {
                console.log(`User ${ADMIN_CONFIG.email} is already an admin.`);
                // Ensure admin is marked as verified
                if (!existingUser.emailVerified) {
                    existingUser.emailVerified = true;
                    await existingUser.save();
                    console.log(`Also marked admin as email verified.`);
                }
            }
            else {
                // Update existing user to admin
                existingUser.role = types_1.UserRole.ADMIN;
                existingUser.plan = types_1.UserPlan.ENTERPRISE;
                existingUser.emailVerified = true; // Auto-verify admin
                existingUser.status = 'active';
                await existingUser.save();
                console.log(`Updated existing user ${ADMIN_CONFIG.email} to admin role (marked as verified).`);
            }
            await mongoose_1.default.disconnect();
            return;
        }
        // Create new admin user
        console.log(`Creating admin user: ${ADMIN_CONFIG.email}`);
        const adminUser = new User_1.User({
            email: ADMIN_CONFIG.email.toLowerCase(),
            password: ADMIN_CONFIG.password,
            name: ADMIN_CONFIG.name,
            role: types_1.UserRole.ADMIN,
            plan: types_1.UserPlan.ENTERPRISE,
            emailVerified: true, // Auto-verify admin
            status: 'active'
        });
        await adminUser.save();
        // Initialize credits for admin
        await CreditService_1.CreditService.initializeUser(adminUser._id.toString(), types_1.UserPlan.ENTERPRISE);
        console.log('========================================');
        console.log('Admin user created successfully!');
        console.log('========================================');
        console.log(`Email:    ${ADMIN_CONFIG.email}`);
        console.log(`Password: ${ADMIN_CONFIG.password}`);
        console.log(`Role:     ${types_1.UserRole.ADMIN}`);
        console.log(`Plan:     ${types_1.UserPlan.ENTERPRISE}`);
        console.log('========================================');
        console.log('\nIMPORTANT: Change the default password after first login!');
        await mongoose_1.default.disconnect();
        console.log('\nDisconnected from database');
    }
    catch (error) {
        console.error('Failed to create admin user:', error);
        process.exit(1);
    }
}
// Run the script
createAdminUser();
//# sourceMappingURL=create-admin.js.map