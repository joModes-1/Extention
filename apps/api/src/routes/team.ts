import { Router } from 'express';
import { authenticate, AuthRequest } from '../middleware/auth';
import { TeamService, TeamError } from '../services/TeamService';

const router: ReturnType<typeof Router> = Router();

const dashboardUrl = () => process.env.DASHBOARD_URL || 'http://localhost:3002';

/** Map a TeamError to its status; anything else bubbles to the error handler. */
function handle(err: unknown, res: any, next: (e?: any) => void) {
  if (err instanceof TeamError) {
    return res.status(err.status).json({ success: false, error: { message: err.message } });
  }
  next(err);
}

/** GET /api/v1/team — the caller's team (null if none), with members + pending invites. */
router.get('/', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const team = await TeamService.getTeamForUser(req.user!.id);
    if (!team) return res.json({ success: true, data: null });

    const me = team.members.find((m) => m.userId === req.user!.id);
    const canManage = me?.role === 'owner' || me?.role === 'admin';
    const invites = canManage ? await TeamService.listInvites(req.user!.id) : [];

    res.json({
      success: true,
      data: {
        id: String(team._id),
        name: team.name,
        ownerId: team.ownerId,
        ownerEmail: team.ownerEmail,
        seats: team.seats,
        seatsUsed: team.members.length,
        status: team.status,
        myRole: me?.role ?? null,
        canManage,
        members: team.members.map((m) => ({ userId: m.userId, email: m.email, role: m.role, joinedAt: m.joinedAt })),
        pendingInvites: invites
      }
    });
  } catch (err) { handle(err, res, next); }
});

/** POST /api/v1/team — create a team (caller becomes owner). */
router.post('/', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const seats = Math.min(100, Math.max(1, Number(req.body?.seats) || 5));
    const team = await TeamService.createTeam(req.user!.id, req.user!.email, name, seats);
    res.status(201).json({ success: true, data: { id: String(team._id), name: team.name, seats: team.seats } });
  } catch (err) { handle(err, res, next); }
});

/** POST /api/v1/team/invite — invite an email (owner/admin). */
router.post('/invite', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const email = String(req.body?.email || '');
    const role = req.body?.role === 'admin' ? 'admin' : 'member';
    const result = await TeamService.invite(req.user!.id, email, role, dashboardUrl());
    res.json({ success: true, data: result });
  } catch (err) { handle(err, res, next); }
});

/** GET /api/v1/team/invite/:token — preview an invite (no auth: shown before sign-in). */
router.get('/invite/:token', async (req, res, next) => {
  try {
    const preview = await TeamService.previewInvite(String(req.params.token));
    res.json({ success: true, data: preview });
  } catch (err) { handle(err, res, next); }
});

/** POST /api/v1/team/accept — accept an invitation (must be signed in as the invited email). */
router.post('/accept', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const token = String(req.body?.token || '');
    if (!token) return res.status(400).json({ success: false, error: { message: 'token is required' } });
    const team = await TeamService.acceptInvite(token, req.user!.id, req.user!.email);
    res.json({ success: true, data: { id: String(team._id), name: team.name, seatsUsed: team.members.length, seats: team.seats } });
  } catch (err) { handle(err, res, next); }
});

/** DELETE /api/v1/team/invite/:id — revoke a pending invitation (owner/admin). */
router.delete('/invite/:id', authenticate, async (req: AuthRequest, res, next) => {
  try {
    await TeamService.revokeInvite(req.user!.id, String(req.params.id));
    res.json({ success: true, data: { revoked: true } });
  } catch (err) { handle(err, res, next); }
});

/** DELETE /api/v1/team/member/:userId — remove a member (owner/admin). */
router.delete('/member/:userId', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const team = await TeamService.removeMember(req.user!.id, String(req.params.userId));
    res.json({ success: true, data: { seatsUsed: team.members.length, seats: team.seats } });
  } catch (err) { handle(err, res, next); }
});

/** POST /api/v1/team/leave — leave the team (non-owners). */
router.post('/leave', authenticate, async (req: AuthRequest, res, next) => {
  try {
    await TeamService.leave(req.user!.id);
    res.json({ success: true, data: { left: true } });
  } catch (err) { handle(err, res, next); }
});

/** DELETE /api/v1/team — delete the team (owner only). */
router.delete('/', authenticate, async (req: AuthRequest, res, next) => {
  try {
    await TeamService.deleteTeam(req.user!.id);
    res.json({ success: true, data: { deleted: true } });
  } catch (err) { handle(err, res, next); }
});

export default router;
