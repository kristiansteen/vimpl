// Sign-off and version history of a flow's AS-IS (B12). Rules: services/signoff.policy.ts.
//
// Owner:     POST /flows/:flowId            submit the current AS-IS to an approver
//            GET  /flows/:flowId            history (no snapshots)
//            GET  /versions/:id             one version with its snapshot
//            POST /versions/:id/withdraw    withdraw a pending request
//            POST /versions/:id/remind      send the request email again
// Approver:  GET  /review/:token            the frozen AS-IS to review
//            POST /review/:token/decide     approve, or reject with a comment
// Every route requires login. The approver must be logged in with the email
// the request was sent to, and can never be the person who submitted it.

import { Router, Response } from 'express';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import prisma from '../config/database';
import logger from '../utils/logger';
import {
  newSignoffToken, snapshotChecksum, validateSnapshot, validateSubmit, nextVersion,
  canDecide, validateDecision, ownerVersionView, approverView, canRemindSignoff, parseVariant,
} from '../services/signoff.policy';
import { signoffRequestEmail, signoffDecisionEmail } from '../services/signoff.templates';
import { AILEAN_APP_URL } from '../services/onboarding.templates';
import { sendEmail } from '../services/email.service';

const router = Router();
router.use(authenticate);

const APP = AILEAN_APP_URL.replace(/\/+$/, '');
const lang = (v: unknown): 'en' | 'da' => (v === 'da' ? 'da' : 'en');

async function me(req: AuthRequest) {
  return prisma.user.findUnique({ where: { id: req.user!.userId }, select: { id: true, name: true, email: true } });
}

async function ownedFlow(req: AuthRequest, res: Response, flowId: string) {
  const flow = await prisma.flow.findUnique({ where: { id: flowId }, select: { id: true, userId: true, name: true } });
  if (!flow || flow.userId !== req.user!.userId) {
    res.status(404).json({ error: 'Not Found' });
    return null;
  }
  return flow;
}

async function ownedVersion(req: AuthRequest, res: Response) {
  const v = await prisma.flowVersion.findUnique({ where: { id: req.params.id } });
  if (!v || v.ownerId !== req.user!.userId) {
    res.status(404).json({ error: 'Not Found' });
    return null;
  }
  return v;
}

type Version = NonNullable<Awaited<ReturnType<typeof prisma.flowVersion.findUnique>>>;

async function sendRequest(v: Version, kind: 'request' | 'reminder') {
  const owner = await prisma.user.findUnique({ where: { id: v.ownerId }, select: { name: true, email: true } });
  const e = signoffRequestEmail({
    lang: lang(v.language), kind, variant: v.variant === 'to-be' ? 'to-be' : 'as-is',
    ownerName: owner?.name || '', ownerEmail: owner?.email || '',
    processName: v.processName, version: v.version, note: v.note,
    link: `${APP}/?signoff=${encodeURIComponent(v.token)}`,
  });
  return sendEmail(v.approverEmail, e.subject, e.html, { from: e.from, replyTo: e.replyTo, text: e.text });
}

// ── Owner ─────────────────────────────────────────────────────────────

router.post('/flows/:flowId', async (req: AuthRequest, res: Response) => {
  try {
    const flow = await ownedFlow(req, res, req.params.flowId);
    if (!flow) return;
    const user = await me(req);
    if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }

    const input = validateSubmit(req.body, user.email);
    if (!input.ok) { res.status(400).json({ error: input.error }); return; }
    const snap = validateSnapshot(req.body?.snapshot);
    if (!snap.ok) { res.status(400).json({ error: snap.error }); return; }
    const variant = parseVariant(req.body?.variant);
    if (!variant) { res.status(400).json({ error: 'variant must be as-is or to-be' }); return; }

    const existing = await prisma.flowVersion.findMany({ where: { flowId: flow.id, variant }, select: { status: true, variant: true } });
    const processName = (typeof snap.value.processName === 'string' && snap.value.processName.trim()) || flow.name;

    // One open request per flow and variant: a new one replaces the pending one.
    const created = await prisma.$transaction(async tx => {
      await tx.flowVersion.updateMany({ where: { flowId: flow.id, variant, status: 'pending' }, data: { status: 'withdrawn' } });
      return tx.flowVersion.create({
        data: {
          flowId: flow.id, ownerId: user.id, variant, version: nextVersion(existing, variant), processName: processName.slice(0, 200),
          snapshot: snap.value as any, checksum: snapshotChecksum(snap.value), note: input.value.note,
          language: lang(req.body?.lang), approverEmail: input.value.approverEmail, token: newSignoffToken(),
          submittedById: user.id,
        },
      });
    });

    const sent = await sendRequest(created, 'request');
    res.status(201).json({ version: ownerVersionView(created, new Date()), emailSent: sent });
  } catch (error) {
    logger.error('Submit sign-off error:', error);
    res.status(500).json({ error: 'Failed to submit for sign-off' });
  }
});

router.get('/flows/:flowId', async (req: AuthRequest, res: Response) => {
  try {
    const flow = await ownedFlow(req, res, req.params.flowId);
    if (!flow) return;
    const rows = await prisma.flowVersion.findMany({
      where: { flowId: flow.id },
      orderBy: { submittedAt: 'desc' },
      select: {
        id: true, flowId: true, variant: true, version: true, status: true, processName: true, checksum: true, note: true,
        approverEmail: true, submittedAt: true, lastSentAt: true, decidedByName: true, decidedByEmail: true,
        decidedAt: true, decisionComment: true, snapshot: false,
      },
    });
    const now = new Date();
    res.json(rows.map(r => ownerVersionView({ ...r, snapshot: undefined }, now)));
  } catch (error) {
    logger.error('List versions error:', error);
    res.status(500).json({ error: 'Failed to load history' });
  }
});

router.get('/versions/:id', async (req: AuthRequest, res: Response) => {
  try {
    const v = await ownedVersion(req, res);
    if (!v) return;
    res.json({ ...ownerVersionView(v, new Date()), snapshot: v.snapshot });
  } catch (error) {
    logger.error('Get version error:', error);
    res.status(500).json({ error: 'Failed to load version' });
  }
});

router.post('/versions/:id/withdraw', async (req: AuthRequest, res: Response) => {
  try {
    const v = await ownedVersion(req, res);
    if (!v) return;
    // Only a pending request can be withdrawn; the condition keeps a decision from being overwritten.
    const r = await prisma.flowVersion.updateMany({ where: { id: v.id, status: 'pending' }, data: { status: 'withdrawn' } });
    if (!r.count) { res.status(409).json({ error: 'not_pending' }); return; }
    res.json({ ok: true });
  } catch (error) {
    logger.error('Withdraw sign-off error:', error);
    res.status(500).json({ error: 'Failed to withdraw' });
  }
});

router.post('/versions/:id/remind', async (req: AuthRequest, res: Response) => {
  try {
    const v = await ownedVersion(req, res);
    if (!v) return;
    if (!canRemindSignoff(v, new Date())) { res.status(409).json({ error: 'too_soon_or_not_pending' }); return; }
    const updated = await prisma.flowVersion.update({ where: { id: v.id }, data: { lastSentAt: new Date() } });
    const sent = await sendRequest(updated, 'reminder');
    res.json({ version: ownerVersionView(updated, new Date()), emailSent: sent });
  } catch (error) {
    logger.error('Remind sign-off error:', error);
    res.status(500).json({ error: 'Failed to send reminder' });
  }
});

// ── Approver ──────────────────────────────────────────────────────────

async function byToken(req: AuthRequest, res: Response) {
  const v = await prisma.flowVersion.findUnique({ where: { token: req.params.token } });
  if (!v) { res.status(404).json({ error: 'Not Found' }); return null; }
  return v;
}

router.get('/review/:token', async (req: AuthRequest, res: Response) => {
  try {
    const v = await byToken(req, res);
    if (!v) return;
    const user = await me(req);
    if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    if (user.id === v.submittedById) { res.status(403).json({ error: 'self_approval' }); return; }
    if (user.email.toLowerCase() !== v.approverEmail.toLowerCase()) {
      res.status(403).json({ error: 'wrong_account', approverEmail: v.approverEmail });
      return;
    }
    const submitter = await prisma.user.findUnique({ where: { id: v.submittedById }, select: { name: true, email: true } });
    res.json(approverView(v, { name: submitter?.name ?? null, email: submitter?.email || '' }));
  } catch (error) {
    logger.error('Open sign-off error:', error);
    res.status(500).json({ error: 'Failed to open sign-off' });
  }
});

router.post('/review/:token/decide', async (req: AuthRequest, res: Response) => {
  try {
    const v = await byToken(req, res);
    if (!v) return;
    const user = await me(req);
    if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const allowed = canDecide(v, { userId: user.id, email: user.email });
    if (!allowed.ok) { res.status(allowed.error === 'not_pending' ? 409 : 403).json({ error: allowed.error }); return; }
    const d = validateDecision(req.body);
    if (!d.ok) { res.status(400).json({ error: d.error }); return; }

    // Written once: the status condition makes a second decision a no-op.
    const now = new Date();
    const r = await prisma.flowVersion.updateMany({
      where: { id: v.id, status: 'pending' },
      data: {
        status: d.value.decision, decidedById: user.id, decidedByName: user.name, decidedByEmail: user.email,
        decidedAt: now, decisionComment: d.value.comment,
      },
    });
    if (!r.count) { res.status(409).json({ error: 'not_pending' }); return; }

    const owner = await prisma.user.findUnique({ where: { id: v.ownerId }, select: { email: true } });
    if (owner?.email) {
      const e = signoffDecisionEmail({
        lang: lang(v.language), variant: v.variant === 'to-be' ? 'to-be' : 'as-is', approverName: user.name || '', approverEmail: user.email,
        processName: v.processName, version: v.version, decision: d.value.decision, comment: d.value.comment, link: `${APP}/`,
      });
      await sendEmail(owner.email, e.subject, e.html, { from: e.from, replyTo: e.replyTo, text: e.text });
    }
    res.json({ status: d.value.decision, decidedAt: now });
  } catch (error) {
    logger.error('Decide sign-off error:', error);
    res.status(500).json({ error: 'Failed to record the decision' });
  }
});

export default router;
