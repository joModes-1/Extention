import crypto from 'crypto';
import { Team, ITeam, TeamMemberRole } from '../models/Team';
import { TeamInvitation } from '../models/TeamInvitation';
import { User } from '../models/User';
import { CreditService } from './CreditService';
import { EmailService } from './EmailService';
import { UserPlan } from '@ai-validator/shared/types';
import { logger } from '../config/logger';

const INVITE_TTL_DAYS = 7;

export class TeamError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = 'TeamError';
  }
}

/**
 * Team accounts: one paid subscription shared by several people.
 *
 * Billing design (deliberately NON-invasive): joining a team sets the member's
 * plan to TEAM via the existing CreditService.setPlan, so members get the TEAM
 * allowance through the SAME credit path every other plan uses. No change to
 * deduction/quota logic — nothing in the existing billing flow is touched.
 * Leaving or being removed reverts the member to FREE.
 */
export class TeamService {
  static readonly INVITE_TTL_DAYS = INVITE_TTL_DAYS;

  /** The team a user belongs to (as owner or member), or null. */
  static async getTeamForUser(userId: string): Promise<ITeam | null> {
    return Team.findOne({ 'members.userId': userId, status: { $ne: 'cancelled' } });
  }

  private static roleOf(team: ITeam, userId: string): TeamMemberRole | null {
    return team.members.find((m) => m.userId === userId)?.role ?? null;
  }

  private static assertCanManage(team: ITeam, userId: string): void {
    const role = this.roleOf(team, userId);
    if (role !== 'owner' && role !== 'admin') {
      throw new TeamError('Only the team owner or an admin can do this.', 403);
    }
  }

  /** Create a team. The creator becomes owner and its first member. */
  static async createTeam(ownerId: string, ownerEmail: string, name: string, seats = 5): Promise<ITeam> {
    const existing = await this.getTeamForUser(ownerId);
    if (existing) throw new TeamError('You already belong to a team. Leave it before creating another.', 409);

    const team = await Team.create({
      name: (name || `${ownerEmail.split('@')[0]}'s team`).trim().slice(0, 80),
      ownerId,
      ownerEmail: ownerEmail.toLowerCase(),
      seats,
      status: 'active',
      members: [{ userId: ownerId, email: ownerEmail.toLowerCase(), role: 'owner', joinedAt: new Date() }]
    });

    await this.applyTeamPlan(ownerId);
    logger.info('[Team] created', { teamId: String(team._id), ownerId });
    return team;
  }

  /** Invite an email to the team. Reuses a pending invite for the same address. */
  static async invite(actorId: string, email: string, role: 'admin' | 'member', dashboardUrl: string): Promise<{ invitationId: string; acceptUrl: string; emailed: boolean }> {
    const target = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(target)) throw new TeamError('Enter a valid email address.');

    const team = await this.getTeamForUser(actorId);
    if (!team) throw new TeamError('You are not in a team. Create one first.', 404);
    this.assertCanManage(team, actorId);

    if (team.members.some((m) => m.email === target)) {
      throw new TeamError('That person is already a member of this team.', 409);
    }
    const pendingCount = await TeamInvitation.countDocuments({ teamId: String(team._id), status: 'pending' });
    if (team.members.length + pendingCount >= team.seats) {
      throw new TeamError(`No seats left (${team.seats}). Remove a member or add seats before inviting.`, 409);
    }

    const actor = team.members.find((m) => m.userId === actorId);
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);

    // Replace any live invite for this address so a re-invite doesn't stack.
    await TeamInvitation.updateMany({ teamId: String(team._id), email: target, status: 'pending' }, { $set: { status: 'revoked' } });

    const invite = await TeamInvitation.create({
      teamId: String(team._id),
      teamName: team.name,
      email: target,
      invitedByUserId: actorId,
      invitedByEmail: actor?.email || team.ownerEmail,
      token,
      role,
      status: 'pending',
      expiresAt
    });

    const acceptUrl = `${dashboardUrl.replace(/\/+$/, '')}/team/accept?token=${token}`;
    let emailed = false;
    try {
      await EmailService.sendTeamInvite({
        email: target,
        teamName: team.name,
        invitedByEmail: invite.invitedByEmail,
        acceptUrl,
        expiresInDays: INVITE_TTL_DAYS
      });
      emailed = true;
    } catch (err) {
      // Email is best-effort — the invite still exists and the link can be shared manually.
      logger.error('[Team] invite email failed', { email: target, error: (err as Error)?.message });
    }

    logger.info('[Team] invited', { teamId: String(team._id), email: target, emailed });
    return { invitationId: String(invite._id), acceptUrl, emailed };
  }

  /** Look up a pending invite by token (for the accept page to preview). */
  static async previewInvite(token: string): Promise<{ teamName: string; email: string; invitedByEmail: string; expiresAt: Date }> {
    const invite = await TeamInvitation.findOne({ token });
    if (!invite) throw new TeamError('Invitation not found.', 404);
    if (invite.status !== 'pending') throw new TeamError(`This invitation was already ${invite.status}.`, 409);
    if (invite.expiresAt.getTime() < Date.now()) {
      await TeamInvitation.updateOne({ _id: invite._id }, { $set: { status: 'expired' } });
      throw new TeamError('This invitation has expired.', 410);
    }
    return { teamName: invite.teamName, email: invite.email, invitedByEmail: invite.invitedByEmail, expiresAt: invite.expiresAt };
  }

  /**
   * Accept an invitation. The authenticated user's email must match the invite.
   * Atomically claims the invite so a double-click can't consume two seats.
   */
  static async acceptInvite(token: string, userId: string, userEmail: string): Promise<ITeam> {
    const invite = await TeamInvitation.findOne({ token });
    if (!invite) throw new TeamError('Invitation not found.', 404);
    if (invite.status !== 'pending') throw new TeamError(`This invitation was already ${invite.status}.`, 409);
    if (invite.expiresAt.getTime() < Date.now()) {
      await TeamInvitation.updateOne({ _id: invite._id }, { $set: { status: 'expired' } });
      throw new TeamError('This invitation has expired.', 410);
    }
    if (invite.email !== userEmail.toLowerCase()) {
      throw new TeamError(`This invitation was sent to ${invite.email}. Sign in with that account to accept.`, 403);
    }

    const existing = await this.getTeamForUser(userId);
    if (existing) {
      if (String(existing._id) === invite.teamId) {
        await TeamInvitation.updateOne({ _id: invite._id }, { $set: { status: 'accepted', acceptedAt: new Date(), acceptedByUserId: userId } });
        return existing;
      }
      throw new TeamError('You already belong to another team. Leave it before accepting this invitation.', 409);
    }

    const team = await Team.findById(invite.teamId);
    if (!team || team.status === 'cancelled') throw new TeamError('That team no longer exists.', 404);
    if (team.members.length >= team.seats) throw new TeamError('This team has no seats left.', 409);

    // Claim the invite FIRST (atomic) so concurrent accepts can't both proceed.
    const claimed = await TeamInvitation.findOneAndUpdate(
      { _id: invite._id, status: 'pending' },
      { $set: { status: 'accepted', acceptedAt: new Date(), acceptedByUserId: userId } },
      { new: false }
    );
    if (!claimed) throw new TeamError('This invitation was just used.', 409);

    // Seat-guarded add: only adds if still under the seat cap and not already a member.
    const updated = await Team.findOneAndUpdate(
      { _id: team._id, 'members.userId': { $ne: userId }, $expr: { $lt: [{ $size: '$members' }, '$seats'] } },
      { $push: { members: { userId, email: userEmail.toLowerCase(), role: invite.role, joinedAt: new Date() } } },
      { new: true }
    );
    if (!updated) {
      await TeamInvitation.updateOne({ _id: invite._id }, { $set: { status: 'pending', acceptedAt: null, acceptedByUserId: null } });
      throw new TeamError('Could not join — the team is full.', 409);
    }

    await this.applyTeamPlan(userId);
    logger.info('[Team] member joined', { teamId: String(team._id), userId });
    return updated;
  }

  /** Remove a member (owner/admin only). The owner cannot be removed. */
  static async removeMember(actorId: string, targetUserId: string): Promise<ITeam> {
    const team = await this.getTeamForUser(actorId);
    if (!team) throw new TeamError('You are not in a team.', 404);
    this.assertCanManage(team, actorId);
    if (targetUserId === team.ownerId) throw new TeamError('The team owner cannot be removed.', 400);
    if (!team.members.some((m) => m.userId === targetUserId)) throw new TeamError('That user is not a member.', 404);

    const updated = await Team.findByIdAndUpdate(team._id, { $pull: { members: { userId: targetUserId } } }, { new: true });
    await this.revertToFree(targetUserId);
    logger.info('[Team] member removed', { teamId: String(team._id), targetUserId });
    return updated!;
  }

  /** Leave the team. The owner must delete the team instead. */
  static async leave(userId: string): Promise<void> {
    const team = await this.getTeamForUser(userId);
    if (!team) throw new TeamError('You are not in a team.', 404);
    if (team.ownerId === userId) throw new TeamError('The owner cannot leave — delete the team instead.', 400);

    await Team.findByIdAndUpdate(team._id, { $pull: { members: { userId } } });
    await this.revertToFree(userId);
    logger.info('[Team] member left', { teamId: String(team._id), userId });
  }

  /** Delete the team (owner only). All members revert to FREE. */
  static async deleteTeam(actorId: string): Promise<void> {
    const team = await this.getTeamForUser(actorId);
    if (!team) throw new TeamError('You are not in a team.', 404);
    if (team.ownerId !== actorId) throw new TeamError('Only the owner can delete the team.', 403);

    const memberIds = team.members.map((m) => m.userId);
    await Team.findByIdAndUpdate(team._id, { $set: { status: 'cancelled', members: [] } });
    await TeamInvitation.updateMany({ teamId: String(team._id), status: 'pending' }, { $set: { status: 'revoked' } });
    for (const id of memberIds) await this.revertToFree(id);
    logger.info('[Team] deleted', { teamId: String(team._id) });
  }

  /** Revoke a pending invitation (owner/admin only). */
  static async revokeInvite(actorId: string, invitationId: string): Promise<void> {
    const team = await this.getTeamForUser(actorId);
    if (!team) throw new TeamError('You are not in a team.', 404);
    this.assertCanManage(team, actorId);
    const res = await TeamInvitation.updateOne(
      { _id: invitationId, teamId: String(team._id), status: 'pending' },
      { $set: { status: 'revoked' } }
    );
    if (res.matchedCount === 0) throw new TeamError('Pending invitation not found.', 404);
  }

  /** Pending invitations for a team. */
  static async listInvites(actorId: string) {
    const team = await this.getTeamForUser(actorId);
    if (!team) throw new TeamError('You are not in a team.', 404);
    return TeamInvitation.find({ teamId: String(team._id), status: 'pending' })
      .select('email role expiresAt createdAt invitedByEmail')
      .lean();
  }

  /** Grant the TEAM plan through the normal credit path. */
  private static async applyTeamPlan(userId: string): Promise<void> {
    try {
      await User.findByIdAndUpdate(userId, { plan: UserPlan.TEAM });
      await CreditService.setPlan(userId, UserPlan.TEAM);
    } catch (err) {
      logger.error('[Team] applyTeamPlan failed', { userId, error: (err as Error)?.message });
    }
  }

  /** Revert a departing member to the free plan. */
  private static async revertToFree(userId: string): Promise<void> {
    try {
      await User.findByIdAndUpdate(userId, { plan: UserPlan.FREE });
      await CreditService.setPlan(userId, UserPlan.FREE);
    } catch (err) {
      logger.error('[Team] revertToFree failed', { userId, error: (err as Error)?.message });
    }
  }

  /**
   * The subscription paying for this team ended — drop every member (including
   * the owner) to Free. Without this, cancelling the team subscription left all
   * 5 seats on the paid plan indefinitely.
   */
  static async revertTeamToFree(ownerUserId: string): Promise<void> {
    const team = await TeamService.getTeamForUser(ownerUserId);
    if (!team) return;
    for (const member of team.members || []) {
      await TeamService.revertToFree(String(member.userId));
    }
    logger.info('[Team] all members reverted to Free after subscription ended', {
      ownerUserId,
      memberCount: (team.members || []).length
    });
  }

  /** The team subscription became active again — restore every member's TEAM plan. */
  static async restoreTeamPlan(ownerUserId: string): Promise<void> {
    const team = await TeamService.getTeamForUser(ownerUserId);
    if (!team) return;
    for (const member of team.members || []) {
      await TeamService.applyTeamPlan(String(member.userId));
    }
    logger.info('[Team] all members restored to TEAM after subscription resumed', {
      ownerUserId,
      memberCount: (team.members || []).length
    });
  }
}
