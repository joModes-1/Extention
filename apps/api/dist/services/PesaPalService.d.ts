export declare class PesaPalService {
    static getToken(): Promise<string>;
    static getIpnId(token: string): Promise<string>;
    static submitOrder(opts: {
        token: string;
        ipnId: string;
        reference: string;
        amount: number;
        currency: string;
        description: string;
        email: string;
        firstName: string;
        lastName?: string;
        phone?: string;
        card?: {
            number: string;
            cvv: string;
            expiry_month: string;
            expiry_year: string;
            name: string;
        };
        redirectUrl: string;
    }): Promise<{
        orderTrackingId: string;
        redirectUrl: string;
    }>;
    static getTransactionStatus(token: string, orderTrackingId: string): Promise<string>;
    /**
     * High-level helper: token + IPN + submit order in one call.
     */
    static checkout(opts: {
        reference: string;
        amount: number;
        currency: string;
        description: string;
        email: string;
        firstName: string;
        lastName?: string;
        phone?: string;
        card?: {
            number: string;
            cvv: string;
            expiry_month: string;
            expiry_year: string;
            name: string;
        };
        redirectUrl: string;
    }): Promise<{
        orderTrackingId: string;
    }>;
}
//# sourceMappingURL=PesaPalService.d.ts.map