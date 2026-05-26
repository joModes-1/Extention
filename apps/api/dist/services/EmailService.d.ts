export declare class EmailService {
    static sendIssueReport(opts: {
        fromName: string;
        fromEmail: string;
        type: string;
        title: string;
        description: string;
    }): Promise<void>;
    static sendVerificationCode(email: string, code: string): Promise<void>;
}
//# sourceMappingURL=EmailService.d.ts.map