import { Router, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { getUserProfiles, type UserProfile } from '../db.js';
import { activeTurnFor, conversations } from '../relay.js';
import { requireAuth } from '../middleware/requireAuth.js';

export const adminRouter = Router();

adminRouter.use(requireAuth);

// ── Admin-only guard ───────────────────────────────────────────────────────

const ADMIN_EMAIL = 'jomael@outdoorequipped.com';

function requireAdmin(req: Request, res: Response, next: () => void) {
  if (req.user!.email !== ADMIN_EMAIL) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  next();
}

// ── GET /api/admin/users ───────────────────────────────────────────────────
// Returns all user profiles with online/offline presence status.
// Only accessible by the admin account.
adminRouter.get('/admin/users', requireAdmin, async (_req: Request, res: Response) => {
  const profiles = await getUserProfiles()
    .find({})
    .sort({ lastSeenAt: -1 })
    .toArray();

  const ONLINE_THRESHOLD_MS = 1 * 60 * 1000; // 1 minute
  const now = Date.now();

  const users = profiles.map((p) => ({
    id:         p._id,
    name:       p.name       ?? '(unknown)',
    email:      p.email      ?? '(unknown)',
    picture:    p.picture    ?? null,
    nickname:   p.nickname   ?? null,
    jobTitle:   p.jobTitle   ?? null,
    department: p.department ?? null,
    lastSeenAt: p.lastSeenAt ?? null,
    online:     p.lastSeenAt != null && (now - new Date(p.lastSeenAt).getTime()) < ONLINE_THRESHOLD_MS,
  }));

  res.json({ users });
});

// ── GET /api/admin/conversations ───────────────────────────────────────────
// Every user's conversations (without message bodies), newest activity first.
adminRouter.get('/admin/conversations', requireAdmin, async (_req: Request, res: Response) => {
  const docs = await conversations()
    .aggregate<{
      _id: ObjectId;
      userId: string;
      title?: string;
      preview?: string;
      createdAt: Date;
      updatedAt: Date;
      messageCount: number;
    }>([
      { $sort: { updatedAt: -1 } },
      { $limit: 500 },
      {
        $project: {
          userId: 1,
          title: 1,
          preview: 1,
          createdAt: 1,
          updatedAt: 1,
          messageCount: {
            $size: {
              $filter: {
                input: { $ifNull: ['$messages', []] },
                cond: { $in: ['$$this.role', ['user', 'assistant']] },
              },
            },
          },
        },
      },
    ])
    .toArray();

  const userIds = [...new Set(docs.map((c) => c.userId))];
  const profiles = await getUserProfiles().find({ _id: { $in: userIds } }).toArray();
  const owners = new Map(profiles.map((p) => [p._id, p]));

  res.json({
    conversations: docs.map((c) => ({
      id:           c._id.toHexString(),
      title:        c.title   ?? '',
      preview:      c.preview ?? '',
      messageCount: c.messageCount,
      createdAt:    c.createdAt.getTime(),
      updatedAt:    c.updatedAt.getTime(),
      active:       activeTurnFor(c._id.toHexString()) != null,
      owner:        ownerOf(c.userId, owners.get(c.userId)),
    })),
  });
});

// ── GET /api/admin/conversations/:id ───────────────────────────────────────
// One conversation's user prompts and final replies (thinking blocks omitted).
adminRouter.get('/admin/conversations/:id', requireAdmin, async (req: Request, res: Response) => {
  const oid = /^[a-f0-9]{24}$/i.test(req.params.id) ? new ObjectId(req.params.id) : null;
  const convo = oid ? await conversations().findOne({ _id: oid }) : null;
  if (!convo) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  const profile = await getUserProfiles().findOne({ _id: convo.userId });

  res.json({
    id:        convo._id.toHexString(),
    title:     convo.title   ?? '',
    preview:   convo.preview ?? '',
    createdAt: convo.createdAt.getTime(),
    updatedAt: convo.updatedAt.getTime(),
    active:    activeTurnFor(req.params.id) != null,
    owner:     ownerOf(convo.userId, profile ?? undefined),
    messages:  convo.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map(({ role, content, at, attachments, duration, upload, results }) => ({
        role,
        content,
        at:          at ? new Date(at).getTime() : null,
        duration,
        attachments: attachments?.map(({ name, size }) => ({ name, size })),
        upload:      upload ? { name: upload.name, rowCount: upload.rows.length } : undefined,
        results:     results ? { rowCount: results.rowCount, columns: results.columns } : undefined,
      })),
  });
});

function ownerOf(userId: string, p: UserProfile | undefined) {
  return {
    id:       userId,
    name:     p?.name     ?? '(unknown)',
    email:    p?.email    ?? '(unknown)',
    nickname: p?.nickname ?? null,
    picture:  p?.picture  ?? null,
  };
}
