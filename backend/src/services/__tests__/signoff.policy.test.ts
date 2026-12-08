import {
  snapshotChecksum, validateSnapshot, validateSubmit, nextVersion, canDecide, parseVariant,
  validateDecision, ownerVersionView, approverView, canRemindSignoff, MAX_SNAPSHOT_BYTES,
} from '../signoff.policy';

const snap = { processName: 'Invoice approval', description: { steps: [{ name: 'Check PO', performer: 'AP' }] }, parsed: { activities: [] }, xml: '<x/>', raci: {} };
const HOUR = 60 * 60 * 1000;

describe('snapshotChecksum', () => {
  it('is the same whatever the key order', () => {
    expect(snapshotChecksum({ a: 1, b: { c: 2, d: 3 } })).toBe(snapshotChecksum({ b: { d: 3, c: 2 }, a: 1 }));
  });
  it('changes when the content changes', () => {
    expect(snapshotChecksum({ a: 1 })).not.toBe(snapshotChecksum({ a: 2 }));
  });
  it('is a sha-256 hex string', () => {
    expect(snapshotChecksum(snap)).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('validateSnapshot', () => {
  it('accepts a flow with steps', () => {
    expect(validateSnapshot(snap).ok).toBe(true);
  });
  it('needs at least one step or a diagram', () => {
    expect(validateSnapshot({ processName: 'P' }).ok).toBe(false);
    expect(validateSnapshot(null).ok).toBe(false);
    expect(validateSnapshot({ processName: 'P', xml: '<x/>' }).ok).toBe(true);
  });
  it('refuses snapshots that are too large', () => {
    const big = { ...snap, xml: 'x'.repeat(MAX_SNAPSHOT_BYTES + 1) };
    expect(validateSnapshot(big).ok).toBe(false);
  });
});

describe('validateSubmit', () => {
  it('needs one valid approver email, lower-cased', () => {
    expect(validateSubmit({ approverEmail: ' Mette@Firma.DK ' }, 'owner@firma.dk')).toEqual({ ok: true, value: { approverEmail: 'mette@firma.dk', note: '' } });
    expect(validateSubmit({ approverEmail: 'nope' }, 'owner@firma.dk').ok).toBe(false);
    expect(validateSubmit({ approverEmail: 'a@b.dk, c@d.dk' }, 'owner@firma.dk').ok).toBe(false);
  });
  it('refuses the submitter as approver (segregation of duties)', () => {
    const r = validateSubmit({ approverEmail: 'Owner@Firma.dk' }, 'owner@firma.dk');
    expect(r).toEqual({ ok: false, error: 'self_approval' });
  });
  it('keeps a short note', () => {
    expect(validateSubmit({ approverEmail: 'a@b.dk', note: ' please check ' }, 'o@b.dk')).toEqual({ ok: true, value: { approverEmail: 'a@b.dk', note: 'please check' } });
  });
});

describe('parseVariant', () => {
  it('is as-is or to-be, as-is by default', () => {
    expect(parseVariant('to-be')).toBe('to-be');
    expect(parseVariant('as-is')).toBe('as-is');
    expect(parseVariant(undefined)).toBe('as-is');
    expect(parseVariant('blueprint')).toBe(null);
  });
});

describe('nextVersion', () => {
  it('counts AS-IS and TO-BE separately', () => {
    const rows = [{ status: 'approved', variant: 'as-is' }, { status: 'approved', variant: 'as-is' }, { status: 'approved', variant: 'to-be' }];
    expect(nextVersion(rows, 'as-is')).toBe('3.0');
    expect(nextVersion(rows, 'to-be')).toBe('2.0');
  });
  it('starts at 1.0 and counts approved versions only', () => {
    expect(nextVersion([])).toBe('1.0');
    expect(nextVersion([{ status: 'rejected' }, { status: 'withdrawn' }])).toBe('1.0');
    expect(nextVersion([{ status: 'approved' }, { status: 'rejected' }])).toBe('2.0');
    expect(nextVersion([{ status: 'approved' }, { status: 'approved' }])).toBe('3.0');
  });
});

describe('canDecide', () => {
  const v = { status: 'pending', approverEmail: 'mette@firma.dk', submittedById: 'u-owner' };
  it('lets the named approver decide a pending request', () => {
    expect(canDecide(v, { userId: 'u-mette', email: 'Mette@Firma.dk' })).toEqual({ ok: true });
  });
  it('refuses another account', () => {
    expect(canDecide(v, { userId: 'u-x', email: 'x@firma.dk' })).toEqual({ ok: false, error: 'wrong_account' });
  });
  it('refuses the submitter even if the email was changed to theirs', () => {
    expect(canDecide({ ...v, approverEmail: 'owner@firma.dk' }, { userId: 'u-owner', email: 'owner@firma.dk' })).toEqual({ ok: false, error: 'self_approval' });
  });
  it('refuses a request that is no longer pending', () => {
    for (const status of ['approved', 'rejected', 'withdrawn']) {
      expect(canDecide({ ...v, status }, { userId: 'u-mette', email: 'mette@firma.dk' })).toEqual({ ok: false, error: 'not_pending' });
    }
  });
});

describe('validateDecision', () => {
  it('approves with an optional comment', () => {
    expect(validateDecision({ decision: 'approve' })).toEqual({ ok: true, value: { decision: 'approved', comment: '' } });
  });
  it('needs a comment to reject', () => {
    expect(validateDecision({ decision: 'reject' }).ok).toBe(false);
    expect(validateDecision({ decision: 'reject', comment: ' Step 3 is wrong ' })).toEqual({ ok: true, value: { decision: 'rejected', comment: 'Step 3 is wrong' } });
  });
  it('refuses anything else', () => {
    expect(validateDecision({ decision: 'maybe' }).ok).toBe(false);
    expect(validateDecision(null).ok).toBe(false);
  });
});

describe('views', () => {
  const row = {
    id: 'v1', flowId: 'f1', variant: 'to-be', version: '1.0', status: 'pending', processName: 'P', snapshot: snap, checksum: 'abc',
    note: 'n', approverEmail: 'a@b.dk', token: 'SECRET', submittedById: 'u1', submittedAt: new Date(0), lastSentAt: new Date(0),
    decidedByName: null, decidedByEmail: null, decidedAt: null, decisionComment: '', language: 'en',
  };
  it('owner view never contains the approval link token or the snapshot', () => {
    const v = ownerVersionView(row, new Date(0));
    expect(JSON.stringify(v)).not.toContain('SECRET');
    expect(v).not.toHaveProperty('snapshot');
  });
  it('both views say which variant it is', () => {
    expect(ownerVersionView(row, new Date(0)).variant).toBe('to-be');
    expect(approverView(row, { name: 'O', email: 'o@b.dk' }).variant).toBe('to-be');
  });
  it('approver view has the snapshot but not the token', () => {
    const v = approverView(row, { name: 'Owner', email: 'o@b.dk' });
    expect(v.snapshot).toEqual(snap);
    expect(JSON.stringify(v)).not.toContain('SECRET');
    expect(v.submittedBy).toEqual({ name: 'Owner', email: 'o@b.dk' });
  });
});

describe('canRemindSignoff', () => {
  it('allows a reminder an hour after the last email, only while pending', () => {
    const now = new Date(10 * HOUR);
    expect(canRemindSignoff({ status: 'pending', lastSentAt: new Date(9 * HOUR) }, now)).toBe(true);
    expect(canRemindSignoff({ status: 'pending', lastSentAt: new Date(9.5 * HOUR) }, now)).toBe(false);
    expect(canRemindSignoff({ status: 'approved', lastSentAt: new Date(0) }, now)).toBe(false);
  });
});
