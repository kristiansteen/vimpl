import { signoffRequestEmail, signoffDecisionEmail } from '../signoff.templates';

const req = { lang: 'en' as const, kind: 'request' as const, ownerName: 'Kristian', ownerEmail: 'k@ailean.dk', processName: 'Invoice <approval>', version: '1.0', note: 'Please check step 3', link: 'https://app/?signoff=T' };

describe('signoffRequestEmail', () => {
  it('asks the approver to sign off, in the owner\'s name, with replies to the owner', () => {
    const e = signoffRequestEmail(req);
    expect(e.from).toBe('Kristian via Ailean <ailean@onboard.vimpl.com>');
    expect(e.replyTo).toBe('k@ailean.dk');
    expect(e.subject).toBe('Kristian asks you to sign off: Invoice <approval> v1.0');
    expect(e.html).toContain('https://app/?signoff=T');
    expect(e.html).toContain('Invoice &lt;approval&gt;');
    expect(e.html).toContain('Please check step 3');
    expect(e.text).toContain('https://app/?signoff=T');
  });
  it('has a reminder subject', () => {
    expect(signoffRequestEmail({ ...req, kind: 'reminder' }).subject).toBe('Reminder: sign off Invoice <approval> v1.0 for Kristian');
  });
  it('is in Danish when the flow is', () => {
    const e = signoffRequestEmail({ ...req, lang: 'da' });
    expect(e.subject).toBe('Kristian beder dig godkende: Invoice <approval> v1.0');
    expect(e.html).toContain('Gennemgå og godkend');
  });
});

describe('signoffDecisionEmail', () => {
  const d = { lang: 'en' as const, approverName: 'Mette', approverEmail: 'm@firma.dk', processName: 'P', version: '1.0', decision: 'approved' as const, comment: '', link: 'https://app/' };
  it('tells the owner it was approved, with replies to the approver', () => {
    const e = signoffDecisionEmail(d);
    expect(e.subject).toBe('Mette approved P v1.0');
    expect(e.replyTo).toBe('m@firma.dk');
  });
  it('quotes the reason when rejected', () => {
    const e = signoffDecisionEmail({ ...d, decision: 'rejected', comment: 'Step 3 is wrong' });
    expect(e.subject).toBe('Mette sent P back with changes');
    expect(e.html).toContain('Step 3 is wrong');
  });
  it('Danish', () => {
    expect(signoffDecisionEmail({ ...d, lang: 'da' }).subject).toBe('Mette har godkendt P v1.0');
    expect(signoffDecisionEmail({ ...d, lang: 'da', decision: 'rejected', comment: 'x' }).subject).toBe('Mette har sendt P tilbage med rettelser');
  });
});
