import { Schema, model, Document } from 'mongoose';

export interface ITeamInvitation extends Document {
  teamId: string;
  teamName: string;
  /** Invitee email (lowercased). The invite is claimed by whoever owns this address. */
  email: string;
  invitedByUserId: string;
  invitedByEmail: string;
  /** Random token used in the accept link — the only secret in the flow. */
  token: string;
  role: 'admin' | 'member';
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: Date;
  acceptedAt?: Date;
  acceptedByUserId?: string;
  createdAt: Date;
}

const invitationSchema = new Schema<ITeamInvitation>(
  {
    teamId: { type: String, required: true, index: true, ref: 'Team' },
    teamName: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    invitedByUserId: { type: String, required: true, ref: 'User' },
    invitedByEmail: { type: String, required: true },
    token: { type: String, required: true, unique: true, index: true },
    role: { type: String, enum: ['admin', 'member'], default: 'member' },
    status: { type: String, enum: ['pending', 'accepted', 'revoked', 'expired'], default: 'pending', index: true },
    expiresAt: { type: Date, required: true },
    acceptedAt: { type: Date },
    acceptedByUserId: { type: String, ref: 'User' }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Only one live invite per (team, email) — re-inviting reuses/replaces the pending one.
invitationSchema.index({ teamId: 1, email: 1, status: 1 });

export const TeamInvitation = model<ITeamInvitation>('TeamInvitation', invitationSchema);
