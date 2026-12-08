// Access rules of the sign-off endpoints, with the database and email mocked.
import express from 'express';
import type { AddressInfo } from 'net';

const users: Record<string, { id: string; name: string; email: string }> = {
  owner: { id: 'owner', name: 'Owner', email: 'owner@firma.dk' },
  mette: { id: 'mette', name: 'Mette', email: 'mette@firma.dk' },
  other: { id: 'other', name: 'Other', email: 'other@firma.dk' },
};
let versions: any[] = [];
const sent: { to: string; subject: string }[] = [];

jest.mock('../../middleware/auth.middleware', () => ({
  authenticate: (req: any, res: any, next: any) => {
    const u = users[req.headers['x-user'] as string];
    if (!u) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { userId: u.id, email: u.email };
    next();
  },
}));
jest.mock('../../services/email.service', () => ({
  sendEmail: jest.fn(async (to: string, subject: string) => { sent.push({ to, subject }); return true; }),
}));
jest.mock('../../utils/logger', () => ({ __esModule: true, default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('../../config/database', () => {
  const match = (row: any, where: any) => Object.entries(where || {}).every(([k, v]) => row[k] === v);
  const fv = {
    findMany: jest.fn(async ({ where }: any) => versions.filter(v => match(v, where))),
    findUnique: jest.fn(async ({ where }: any) => versions.find(v => match(v, where)) || null),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `v${versions.length + 1}`, status: 'pending', submittedAt: new Date(), lastSentAt: new Date(), decidedById: null, decidedByName: null, decidedByEmail: null, decidedAt: null, decisionComment: '', ...data };
      versions.push(row); return row;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const rows = versions.filter(v => match(v, where)); rows.forEach(r => Object.assign(r, data)); return { count: rows.length };
    }),
    update: jest.fn(async ({ where, data }: any) => { const r = versions.find(v => v.id === where.id); Object.assign(r, data); return r; }),
  };
  const db: any = {
    flow: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'f1' ? { id: 'f1', userId: 'owner', name: 'Invoice approval' } : null)) },
    user: { findUnique: jest.fn(async ({ where }: any) => Object.values(users).find(u => u.id === where.id) || null) },
    flowVersion: fv,
  };
  db.$transaction = async (fn: any) => fn(db);
  return { __esModule: true, default: db };
});

import router from '../signoff.routes';

let base = '';
let server: any;
beforeAll(done => {
  const app = express(); app.use(express.json()); app.use('/s', router);
  server = app.listen(0, () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/s`; done(); });
});
afterAll(done => { server.close(done); });
beforeEach(() => { versions = []; sent.length = 0; });

const call = async (who: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
};
const snapshot = { processName: 'Invoice approval', description: { steps: [{ name: 'Check PO' }] } };
const submit = (who = 'owner', approverEmail = 'mette@firma.dk', variant?: string) => call(who, 'POST', '/flows/f1', { approverEmail, snapshot, lang: 'en', variant });

describe('sign-off routes', () => {
  it('owner submits; approver gets an email; the response has no link token', async () => {
    const r = await submit();
    expect(r.status).toBe(201);
    expect(r.body.version.version).toBe('1.0');
    expect(JSON.stringify(r.body)).not.toContain(versions[0].token);
    expect(sent).toEqual([{ to: 'mette@firma.dk', subject: 'Owner asks you to sign off the AS-IS: Invoice approval v1.0' }]);
    expect(versions[0].checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it('someone else cannot submit or read the history of the flow', async () => {
    expect((await submit('other')).status).toBe(404);
    expect((await call('other', 'GET', '/flows/f1')).status).toBe(404);
  });

  it('the owner cannot name themself as approver', async () => {
    const r = await submit('owner', 'Owner@Firma.dk');
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('self_approval');
  });

  it('a new request withdraws the pending one', async () => {
    await submit(); await submit();
    expect(versions.map(v => v.status)).toEqual(['withdrawn', 'pending']);
  });

  it('only the named approver can open and decide; the decision is written once', async () => {
    await submit();
    const t = versions[0].token;
    expect((await call('other', 'GET', `/review/${t}`)).body.error).toBe('wrong_account');
    expect((await call('owner', 'GET', `/review/${t}`)).body.error).toBe('self_approval');
    const open = await call('mette', 'GET', `/review/${t}`);
    expect(open.status).toBe(200);
    expect(open.body.snapshot).toEqual(snapshot);

    expect((await call('other', 'POST', `/review/${t}/decide`, { decision: 'approve' })).status).toBe(403);
    const ok = await call('mette', 'POST', `/review/${t}/decide`, { decision: 'approve' });
    expect(ok.status).toBe(200);
    expect(versions[0]).toMatchObject({ status: 'approved', decidedByEmail: 'mette@firma.dk', decidedByName: 'Mette' });
    expect(sent.at(-1)).toEqual({ to: 'owner@firma.dk', subject: 'Mette approved the AS-IS of Invoice approval v1.0' });

    const again = await call('mette', 'POST', `/review/${t}/decide`, { decision: 'reject', comment: 'no' });
    expect(again.status).toBe(409);
    expect(versions[0].status).toBe('approved');
  });

  it('the next request after an approval is version 2.0', async () => {
    await submit();
    await call('mette', 'POST', `/review/${versions[0].token}/decide`, { decision: 'approve' });
    const r = await submit();
    expect(r.body.version.version).toBe('2.0');
  });

  it('AS-IS and TO-BE have their own pending request and version numbers', async () => {
    await submit();
    await call('mette', 'POST', `/review/${versions[0].token}/decide`, { decision: 'approve' });
    const toBe = await submit('owner', 'mette@firma.dk', 'to-be');
    expect(toBe.body.version).toMatchObject({ variant: 'to-be', version: '1.0' });
    const asIs = await submit();
    expect(asIs.body.version).toMatchObject({ variant: 'as-is', version: '2.0' });
    expect(versions.map(v => `${v.variant}:${v.status}`)).toEqual(['as-is:approved', 'to-be:pending', 'as-is:pending']);
    expect(sent[sent.length - 2].subject).toBe('Owner asks you to sign off the TO-BE: Invoice approval v1.0');
  });

  it('refuses an unknown variant', async () => {
    expect((await submit('owner', 'mette@firma.dk', 'blueprint')).status).toBe(400);
  });

  it('a rejection needs a comment', async () => {
    await submit();
    const t = versions[0].token;
    expect((await call('mette', 'POST', `/review/${t}/decide`, { decision: 'reject' })).status).toBe(400);
    expect((await call('mette', 'POST', `/review/${t}/decide`, { decision: 'reject', comment: 'Step 3 is wrong' })).status).toBe(200);
    expect(versions[0].decisionComment).toBe('Step 3 is wrong');
  });

  it('a withdrawn request cannot be approved', async () => {
    await submit();
    expect((await call('owner', 'POST', `/versions/${versions[0].id}/withdraw`)).status).toBe(200);
    expect((await call('mette', 'POST', `/review/${versions[0].token}/decide`, { decision: 'approve' })).status).toBe(409);
  });

  it('the owner can open a version with its snapshot; others cannot', async () => {
    await submit();
    expect((await call('owner', 'GET', `/versions/${versions[0].id}`)).body.snapshot).toEqual(snapshot);
    expect((await call('mette', 'GET', `/versions/${versions[0].id}`)).status).toBe(404);
  });
});
