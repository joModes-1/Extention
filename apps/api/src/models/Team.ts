import { Schema, model, Document } from 'mongoose';

export type TeamMemberRole = 'owner' | 'admin' | 'member';

export interface ITeamMember {
  userId: string;
  email: string;
  role: TeamMemberRole;
  joinedAt: Date;
}

export interface ITeam extends Document {
  name: string;
  ownerId: string;
  ownerEmail: string;
  /** Max members (owner included). Seats are what the subscription pays for. */
  seats: number;
  members: ITeamMember[];
  /** Subscription state for the team plan. */
  status: 'active' | 'past_due' | 'cancelled';
  /** Last successful payment, for renewal/reporting. */
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const teamMemberSchema = new Schema<ITeamMember>(
  {
    userId: { type: String, required: true, ref: 'User' },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: ['owner', 'admin', 'member'], default: 'member' },
    joinedAt: { type: Date, default: () => new Date() }
  },
  { _id: false }
);

const teamSchema = new Schema<ITeam>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    ownerId: { type: String, required: true, index: true, ref: 'User' },
    ownerEmail: { type: String, required: true, lowercase: true, trim: true },
    // Default 5 seats on the base $8 team subscription.
    seats: { type: Number, default: 5, min: 1, max: 100 },
    members: { type: [teamMemberSchema], default: [] },
    status: { type: String, enum: ['active', 'past_due', 'cancelled'], default: 'active', index: true },
    paidAt: { type: Date }
  },
  { timestamps: true }
);

// A user belongs to at most one team — fast lookup by membership.
teamSchema.index({ 'members.userId': 1 });

export const Team = model<ITeam>('Team', teamSchema);
