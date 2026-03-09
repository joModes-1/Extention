import * as vscode from 'vscode';

export class StatusBarManager {
    private statusBarItem: vscode.StatusBarItem;
    private animationInterval?: NodeJS.Timeout;

    constructor() {
        this.statusBarItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Right,
            100
        );
        this.statusBarItem.show();
    }

    update(text: string, isLoading: boolean = false) {
        if (isLoading) {
            this.startLoadingAnimation(text);
        } else {
            this.stopLoadingAnimation();
            this.statusBarItem.text = `$(shield) ${text}`;
            this.statusBarItem.tooltip = `AI Validator: ${text}`;
        }
    }

    showLoginPrompt(apiUrl: string) {
        this.stopLoadingAnimation();
        this.statusBarItem.text = `$(sign-in) Login to AI Validator`;
        this.statusBarItem.tooltip = 'Click to check auth or login';
        // When clicked, try to refresh auth first (in case user logged in via web)
        this.statusBarItem.command = 'aiValidator.refreshAuth';
        this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    }

    showAuthenticated(userEmail: string) {
        this.stopLoadingAnimation();
        this.statusBarItem.text = `$(shield) ${userEmail}`;
        this.statusBarItem.tooltip = 'AI Validator - Click to open panel';
        this.statusBarItem.command = 'aiValidator.openPanel';
        this.statusBarItem.backgroundColor = undefined;
    }

    private startLoadingAnimation(text: string) {
        const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
        let frameIndex = 0;

        this.stopLoadingAnimation();
        
        this.animationInterval = setInterval(() => {
            this.statusBarItem.text = `${frames[frameIndex]} ${text}`;
            frameIndex = (frameIndex + 1) % frames.length;
        }, 100);
    }

    private stopLoadingAnimation() {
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
