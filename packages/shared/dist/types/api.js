"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RefreshTokenSchema = exports.LoginRequestSchema = void 0;
const zod_1 = require("zod");
// Auth schemas
exports.LoginRequestSchema = zod_1.z.object({
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(8)
});
exports.RefreshTokenSchema = zod_1.z.object({
    refreshToken: zod_1.z.string()
});
//# sourceMappingURL=api.js.map