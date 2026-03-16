"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.StatusBarManager = void 0;
const vscode = __importStar(require("vscode"));
class StatusBarManager {
    constructor() {
        this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
        this.statusBarItem.show();
    }
    update(text, isLoading = false) {
        if (isLoading) {
            this.startLoadingAnimation(text);
        }
        else {
            this.stopLoadingAnimation();
            this.statusBarItem.text = `$(shield) ${text}`;
            this.statusBarItem.tooltip = `AI Validator: ${text}`;
        }
    }
    showLoginPrompt(apiUrl) {
        this.stopLoadingAnimation();
        this.statusBarItem.text = `$(sign-in) Login to AI Validator`;
        this.statusBarItem.tooltip = 'Click to check auth or login';
        // When clicked, try to refresh auth first (in case user logged in via web)
        this.statusBarItem.command = 'aiValidator.refreshAuth';
        this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    }
    showAuthenticated(userEmail) {
        this.stopLoadingAnimation();
        this.statusBarItem.text = `$(shield) ${userEmail}`;
        this.statusBarItem.tooltip = 'AI Validator - Click to open panel';
        this.statusBarItem.command = 'aiValidator.openPanel';
        this.statusBarItem.backgroundColor = undefined;
    }
    startLoadingAnimation(text) {
        const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
        let frameIndex = 0;
        this.stopLoadingAnimation();
        this.animationInterval = setInterval(() => {
            this.statusBarItem.text = `${frames[frameIndex]} ${text}`;
            frameIndex = (frameIndex + 1) % frames.length;
        }, 100);
    }
    stopLoadingAnimation() {
        if (this.animationInterval) {
            clearInterval(this.animationInterval);
            this.animationInterval = undefined;
        }
    }
    dispose() {
        this.stopLoadingAnimation();
        this.statusBarItem.dispose();
    }
}
exports.StatusBarManager = StatusBarManager;
//# sourceMappingURL=StatusBarManager.js.map