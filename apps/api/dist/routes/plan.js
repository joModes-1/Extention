"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const crypto_1 = __importDefault(require("crypto"));
const auth_1 = require("../middleware/auth");
const CreditService_1 = require("../services/CreditService");
const User_1 = require("../models/User");
const PendingPayment_1 = require("../models/PendingPayment");
const PesaPalService_1 = require("../services/PesaPalService");
const types_1 = require("@ai-validator/shared/types");
const plans_1 = require("../config/plans");
const logger_1 = require("../config/logger");
const router = (0, express_1.Router)();
const PLAN_PRICES = {
    [types_1.UserPlan.PRO]: 500
};
const PLAN_CURRENCY = 'UGX';
/**
 * GET /api/v1/plan/list
 */
router.get('/list', (_req, res) => {
    const plans = plans_1.PUBLIC_PLANS.map((id) => {
        const info = plans_1.PLAN_CONFIG[id];
        return {
            id: info.id,
            name: info.name,
            priceUsd: info.priceUsd,
            priceLabel: info.priceLabel,
            description: info.description,
            features: info.features,
            cta: info.cta,
            limits: {
                validationsPerMonth: info.limits.validationsPerMonth,
                rpm: info.limits.rpm
            }
        };
    });
    res.json({ success: true, data: { plans } });
});
/**
 * GET /api/v1/plan/me
 */
router.get('/me', auth_1.authenticate, async (req, res, next) => {
    try {
        if (!req.user) {
            res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
            return;
        }
        const plan = req.user.plan || types_1.UserPlan.FREE;
        const planInfo = (0, plans_1.getPlanInfo)(plan);
        const credit = await CreditService_1.CreditService.getCreditInfo(req.user.id);
        res.json({
            success: true,
            data: {
                plan: planInfo.id,
                planName: planInfo.name,
                priceUsd: planInfo.priceUsd,
                priceLabel: planInfo.priceLabel,
                description: planInfo.description,
                features: planInfo.features,
                usage: {
                    validationsThisMonth: credit?.validationsThisMonth ?? 0,
                    validationsLimit: planInfo.limits.validationsPerMonth,
                    creditBalance: credit?.creditBalance ?? 0,
                    totalCreditsUsed: credit?.totalUsed ?? 0
                },
                limits: planInfo.limits
            }
        });
    }
    catch (err) {
        next(err);
    }
});
/**
 * POST /api/v1/plan/upgrade
 * Initiates a PesaPal payment for the requested plan.
 * Returns { paymentUrl } so the dashboard can redirect.
 */
router.post('/upgrade', auth_1.authenticate, async (req, res, next) => {
    try {
        if (!req.user) {
            res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
            return;
        }
        const target = String(req.body?.plan || '').toLowerCase();
        if (!Object.values(types_1.UserPlan).includes(target)) {
            res.status(400).json({ success: false, error: { message: 'Invalid plan' } });
            return;
        }
        if (target === types_1.UserPlan.ENTERPRISE || target === types_1.UserPlan.TEAM) {
            res.json({
                success: true,
                data: {
                    status: 'contact-sales',
                    message: 'Please contact sales@afya.ai to activate this plan.'
                }
            });
            return;
        }
        if (target === types_1.UserPlan.FREE) {
            // Downgrade to free immediately (no payment needed)
            await User_1.User.findByIdAndUpdate(req.user.id, { plan: types_1.UserPlan.FREE });
            await CreditService_1.CreditService.setPlan(req.user.id, types_1.UserPlan.FREE);
            res.json({ success: true, data: { status: 'active', plan: types_1.UserPlan.FREE } });
            return;
        }
        const price = PLAN_PRICES[target];
        if (!price) {
            res.status(400).json({ success: false, error: { message: 'Plan transition not supported' } });
            return;
        }
        const firstName = String(req.body?.firstName || req.user.email.split('@')[0]).trim();
        const lastName = String(req.body?.lastName || '').trim();
        const phone = String(req.body?.phone || '').trim();
        const card = req.body?.card ?? null;
        const reference = crypto_1.default.randomBytes(12).toString('hex');
        const dashboardOrigin = process.env.DASHBOARD_URL || 'http://localhost:3001';
        // Call PesaPal checkout (card is optional - user enters on PesaPal page)
        const checkoutResult = await PesaPalService_1.PesaPalService.checkout({
            reference,
            amount: price,
            currency: PLAN_CURRENCY,
            description: `AI Validator – ${target} plan`,
            email: req.user.email,
            firstName,
            lastName,
            phone,
            card,
            redirectUrl: `${dashboardOrigin}/payment-callback`
        });
        const { orderTrackingId } = checkoutResult;
        // Get PesaPal payment URL
        const paymentUrl = `https://pay.pesapal.com/iframe/PesapalIframe3/Index?OrderTrackingId=${orderTrackingId}`;
        // Persist so the IPN/verify routes can find this payment
        await PendingPayment_1.PendingPayment.create({
            userId: req.user.id,
            targetPlan: target,
            orderTrackingId,
            amount: price,
            currency: PLAN_CURRENCY
        });
        logger_1.logger.info('PesaPal checkout initiated', { userId: req.user.id, plan: target, orderTrackingId });
        res.json({ success: true, data: { orderTrackingId, paymentUrl } });
    }
    catch (err) {
        next(err);
    }
});
/**
 * GET /api/v1/plan/ipn
 * PesaPal fires this when a payment status changes.
 * Must respond 200 immediately; no auth.
 */
router.get('/ipn', async (req, res) => {
    const orderTrackingId = String(req.query.orderTrackingId || '');
    const notificationType = String(req.query.pesapalNotificationType || '');
    // Always acknowledge to stop PesaPal retries
    res.status(200).json({ orderNotificationType: notificationType, orderTrackingId, status: '200' });
    if (!orderTrackingId)
        return;
    try {
        const token = await PesaPalService_1.PesaPalService.getToken();
        const status = await PesaPalService_1.PesaPalService.getTransactionStatus(token, orderTrackingId);
        logger_1.logger.info('PesaPal IPN received', { orderTrackingId, status });
        if (status === 'COMPLETED') {
            const pending = await PendingPayment_1.PendingPayment.findOne({ orderTrackingId, paidAt: { $exists: false } });
            if (!pending)
                return;
            await User_1.User.findByIdAndUpdate(pending.userId, { plan: pending.targetPlan });
            await CreditService_1.CreditService.setPlan(pending.userId, pending.targetPlan);
            pending.paidAt = new Date();
            await pending.save();
            logger_1.logger.info('Plan upgraded via IPN', { userId: pending.userId, plan: pending.targetPlan });
        }
    }
    catch (err) {
        logger_1.logger.error('PesaPal IPN processing error', { orderTrackingId, error: err });
    }
});
/**
 * GET /api/v1/plan/verify/:orderTrackingId
 * Dashboard polls this after returning from PesaPal redirect.
 */
router.get('/verify/:orderTrackingId', auth_1.authenticate, async (req, res, next) => {
    try {
        if (!req.user) {
            res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
            return;
        }
        const { orderTrackingId } = req.params;
        const pending = await PendingPayment_1.PendingPayment.findOne({ orderTrackingId, userId: req.user.id });
        if (!pending) {
            res.status(404).json({ success: false, error: { message: 'Payment not found' } });
            return;
        }
        if (pending.paidAt) {
            res.json({ success: true, data: { status: 'completed', plan: pending.targetPlan } });
            return;
        }
        // Check live status from PesaPal
        const token = await PesaPalService_1.PesaPalService.getToken();
        const rawStatus = await PesaPalService_1.PesaPalService.getTransactionStatus(token, orderTrackingId);
        const status = (rawStatus || '').toUpperCase();
        logger_1.logger.info('PesaPal verify status', { orderTrackingId, rawStatus, status, userId: req.user.id });
        if (status === 'COMPLETED') {
            await User_1.User.findByIdAndUpdate(pending.userId, { plan: pending.targetPlan });
            await CreditService_1.CreditService.setPlan(pending.userId, pending.targetPlan);
            pending.paidAt = new Date();
            await pending.save();
            res.json({ success: true, data: { status: 'completed', plan: pending.targetPlan } });
        }
        else if (status === 'FAILED' || status === 'INVALID' || status === 'REVERSED') {
            res.json({ success: true, data: { status: 'failed' } });
        }
        else {
            // Return the raw status so the client can see what PesaPal is actually saying
            res.json({ success: true, data: { status: 'pending', rawStatus } });
        }
    }
    catch (err) {
        next(err);
    }
});
/**
 * GET /api/v1/plan/invoices
 * Returns all payments (paid + pending) for the authenticated user.
 */
router.get('/invoices', auth_1.authenticate, async (req, res, next) => {
    try {
        if (!req.user) {
            res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
            return;
        }
        const payments = await PendingPayment_1.PendingPayment.find({ userId: req.user.id })
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();
        const invoices = payments.map((p, i) => ({
            id: p._id.toString(),
            invoiceNumber: `INV-${String(payments.length - i).padStart(4, '0')}`,
            orderTrackingId: p.orderTrackingId,
            plan: p.targetPlan,
            amount: p.amount ?? 0,
            currency: p.currency ?? 'USD',
            status: p.paidAt ? 'paid' : 'pending',
            createdAt: p.createdAt,
            paidAt: p.paidAt ?? null
        }));
        res.json({ success: true, data: { invoices } });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=plan.js.map