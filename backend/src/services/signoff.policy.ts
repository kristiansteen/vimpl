// Rules for signing off a flow's AS-IS (B12). Pure functions, no database access.
//
// The owner submits a frozen copy (snapshot) of the AS-IS to a named approver.
// The approver must be a different person (segregation of duties) and must be
// logged in with the email the request was sent to. Each decision is recorded
// once, with a server timestamp and a checksum of the snapshot.

import crypto from 'crypto';
import { parseEmails, validateNote } from './invite.policy';

export const MAX_SNAPSHOT_BYTES = 1_500_000;
export const MAX_COMMENT = 1000;
const REMIND_AFTER_MS = 60 * 60 * 1000;

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
export type SignoffStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export type Variant = 'as-is' | 'to-be';

/** AS-IS (today's process) or TO-BE (the improved one); each has its own sign-off and version numbers. */
export function parseVariant(v: unknown): Variant | null {
  if (v === undefined || v === null || v === '' || v === 'as-is') return 'as-is';
  return v === 'to-be' ? 'to-be' : null;
}

export function newSignoffToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** JSON with keys sorted at every level, so the checksum does not depend on key order. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter(k => o[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function snapshotChecksum(snapshot: unknown): string {
  return crypto.createHash('sha256').update(canonical(snapshot)).digest('hex');
}

export function validateSnapshot(snapshot: unknown): Result<Record<string, unknown>> {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return { ok: false, error: 'snapshot is required' };
  const s = snapshot as Record<string, any>;
  const steps = Array.isArray(s.description?.steps) ? s.description.steps.length : 0;
  const hasDiagram = typeof s.xml === 'string' && s.xml.length > 0;
  if (!steps && !hasDiagram) return { ok: false, error: 'the process has no steps or diagram yet' };
  if (Buffer.byteLength(JSON.stringify(s)) > MAX_SNAPSHOT_BYTES) return { ok: false, error: 'the process is too large to sign off' };
  return { ok: true, value: s };
}

export function validateSubmit(body: unknown, submitterEmail: string): Result<{ approverEmail: string; note: string }> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const { valid, invalid } = parseEmails(typeof b.approverEmail === 'string' ? b.approverEmail : '');
  if (valid.length !== 1 || invalid.length) return { ok: false, error: 'one valid approver email is required' };
  const approverEmail = valid[0];
  if (approverEmail === submitterEmail.trim().toLowerCase()) return { ok: false, error: 'self_approval' };
  const note = validateNote(b.note);
  if (!note.ok) return note;
  return { ok: true, value: { approverEmail, note: note.value } };
}

/** 1.0 for the first approval, then 2.0, 3.0 … per variant. Rejected or withdrawn requests do not use up a number. */
export function nextVersion(rows: { status: string; variant?: string }[], variant: Variant = 'as-is'): string {
  return `${rows.filter(r => r.status === 'approved' && (r.variant || 'as-is') === variant).length + 1}.0`;
}

export function canDecide(
  v: { status: string; approverEmail: string; submittedById: string },
  user: { userId: string; email: string },
): { ok: true } | { ok: false; error: 'not_pending' | 'wrong_account' | 'self_approval' } {
  if (v.status !== 'pending') return { ok: false, error: 'not_pending' };
  if (user.userId === v.submittedById) return { ok: false, error: 'self_approval' };
  if (user.email.trim().toLowerCase() !== v.approverEmail.toLowerCase()) return { ok: false, error: 'wrong_account' };
  return { ok: true };
}

export function validateDecision(body: unknown): Result<{ decision: 'approved' | 'rejected'; comment: string }> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const decision = b.decision === 'approve' ? 'approved' : b.decision === 'reject' ? 'rejected' : null;
  if (!decision) return { ok: false, error: 'decision must be approve or reject' };
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  if (comment.length > MAX_COMMENT) return { ok: false, error: `comment is too long (max ${MAX_COMMENT} characters)` };
  if (decision === 'rejected' && !comment) return { ok: false, error: 'say what needs to change' };
  return { ok: true, value: { decision, comment } };
}

export function canRemindSignoff(v: { status: string; lastSentAt: Date }, now: Date): boolean {
  return v.status === 'pending' && now.getTime() - new Date(v.lastSentAt).getTime() >= REMIND_AFTER_MS;
}

interface VersionRow {
  id: string; flowId: string; variant?: string; version: string; status: string; processName: string; snapshot: unknown;
  checksum: string; note: string; approverEmail: string; submittedAt: Date; lastSentAt: Date;
  decidedByName: string | null; decidedByEmail: string | null; decidedAt: Date | null; decisionComment: string;
}

/** What the flow owner sees in the history list. Never the approval link token. */
export function ownerVersionView(v: VersionRow, now: Date) {
  return {
    id: v.id, flowId: v.flowId, variant: (v.variant || 'as-is') as Variant, version: v.version,
    status: v.status as SignoffStatus, processName: v.processName, checksum: v.checksum, note: v.note, approverEmail: v.approverEmail,
    submittedAt: v.submittedAt, lastSentAt: v.lastSentAt,
    decidedBy: v.decidedByEmail ? { name: v.decidedByName, email: v.decidedByEmail } : null,
    decidedAt: v.decidedAt, decisionComment: v.decisionComment,
    canRemind: canRemindSignoff(v, now),
  };
}

/** What the approver sees: the frozen AS-IS and who asked. */
export function approverView(v: VersionRow, submitter: { name: string | null; email: string }) {
  return {
    id: v.id, variant: (v.variant || 'as-is') as Variant, version: v.version, status: v.status as SignoffStatus,
    processName: v.processName, snapshot: v.snapshot, checksum: v.checksum, note: v.note,
    submittedBy: { name: submitter.name, email: submitter.email }, submittedAt: v.submittedAt,
    decidedAt: v.decidedAt, decisionComment: v.decisionComment,
  };
}
