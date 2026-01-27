"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.UserPlan = exports.UserRole = void 0;
var UserRole;
(function (UserRole) {
    UserRole["USER"] = "user";
    UserRole["ADMIN"] = "admin";
    UserRole["ENTERPRISE"] = "enterprise";
})(UserRole || (exports.UserRole = UserRole = {}));
var UserPlan;
(function (UserPlan) {
    UserPlan["FREE"] = "free";
    UserPlan["PRO"] = "pro";
    UserPlan["TEAM"] = "team";
    UserPlan["ENTERPRISE"] = "enterprise";
})(UserPlan || (exports.UserPlan = UserPlan = {}));
//# sourceMappingURL=user.js.map