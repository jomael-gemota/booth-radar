import { Router, Request, Response } from 'express';
import { files } from '../relay.js';

// Public: mounted before the routers that require sign-in, so CSV links open for anyone
export const shotsRouter = Router();

// ── GET /api/shots/:token ──────────────────────────────────────────────────
// A screenshot by its public link token, shown in the browser
shotsRouter.get('/shots/:token', async (req: Request, res: Response) => {
  const token = req.params.token;
  const file = /^[A-Za-z0-9_-]{32}$/.test(token)
    ? await files().findOne({ publicToken: token }, { projection: { name: 1, mime: 1, data: 1 } })
    : null;
  if (!file) {
    res.status(404).json({ error: 'not found' });
    return;
  }

  const asciiName = file.name.replace(/[^\w.\- ]/g, '_');
  res.setHeader('Content-Type', file.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
  );
  res.send(Buffer.from(file.data.buffer));
});
