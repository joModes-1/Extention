import mongoose, { Schema, Document } from 'mongoose';

/**
 * Dollar-denominated wallet for the "Validate Full" deep scan.
 *
 * This is SEPARATE from the token-credit system (Credit model). It bills the
 * deep validation against the REAL OpenRouter dollars a scan spends, with a
 * fixed markup:
 *
 *   - `realBudgetUsd` is the REAL provider budget the user has left (what we
 *     actually let them spend on OpenRouter).
 *   - The user is shown `realBudgetUsd * MARKUP` (see ValidationWalletService).
 *     A $8 top-up funds $4 of real budget but displays as an $8 balance, and
 *     each scan deducts `realSpend` from realBudgetUsd (displayed as
 *     `realSpend * MARKUP`). Margin = (MARKUP-1)/MARKUP.
 *
 * All money is stored as real USD; the display multiply happens at the service
 * boundary so the stored numbers are always the true provider figures.
 */
export interface IValidationWallet extends Document {
  userId: string;
  realBudgetUsd: number;      // remaining REAL provider budget (USD)
  totalPaidUsd: number;       // lifetime USD the user has paid us
  totalRealSpentUsd: number;  // lifetime REAL provider USD spent on their scans
  createdAt: Date;
  updatedAt: Date;
}

const ValidationWalletSchema: Schema = new Schema({
  userId: { type: String, required: true, unique: true, ref: 'User' },
  realBudgetUsd: { type: Number, required: true, default: 0 },
  totalPaidUsd: { type: Number, default: 0 },
  totalRealSpentUsd: { type: Number, default: 0 }
}, {
  timestamps: true
});

export const ValidationWallet = mongoose.model<IValidationWallet>('ValidationWallet', ValidationWalletSchema);
