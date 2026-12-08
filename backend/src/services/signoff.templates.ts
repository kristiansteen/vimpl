// Sign-off emails (B12): the request to the approver (and its reminder), and the
// decision back to the flow owner. Sent via Ailean in the sender's name; replies
// go to the person who acted.
import { aileanShell, button, esc, para, quote } from './email.layout';

const SENDER_ADDRESS = 'ailean@onboard.vimpl.com';

export interface SignoffEmail { from: string; replyTo: string; subject: string; html: string; text: string }

export interface SignoffRequestInput {
  lang: 'en' | 'da';
  kind: 'request' | 'reminder';
  ownerName: string;
  ownerEmail: string;
  processName: string;
  version: string;
  note: string;
  link: string;
}

export interface SignoffDecisionInput {
  lang: 'en' | 'da';
  approverName: string;
  approverEmail: string;
  processName: string;
  version: string;
  decision: 'approved' | 'rejected';
  comment: string;
  link: string;
}

function senderName(name: string, email: string): string {
  const clean = (name || '').replace(/["<>\\]/g, '').replace(/\s+/g, ' ').trim();
  return clean || email;
}

const REQ = {
  en: {
    subject: (o: string, p: string, v: string) => `${o} asks you to sign off: ${p} v${v}`,
    reminderSubject: (o: string, p: string, v: string) => `Reminder: sign off ${p} v${v} for ${o}`,
    greeting: 'Hi,',
    intro: (o: string, p: string, v: string) => `${o} has described the current process "${p}" and asks you to sign it off as version ${v}.`,
    reminderIntro: (o: string, p: string) => `${o} is still waiting for your sign-off of "${p}".`,
    how: 'Open it to see the steps, roles and diagram. Approve it, or send it back with what needs to change. You need to be logged in with this email address.',
    cta: 'Review and sign off',
    footer: (o: string) => `You get this email because ${o} named you as approver. Questions? Reply to this email.`,
  },
  da: {
    subject: (o: string, p: string, v: string) => `${o} beder dig godkende: ${p} v${v}`,
    reminderSubject: (o: string, p: string, v: string) => `Påmindelse: godkend ${p} v${v} for ${o}`,
    greeting: 'Hej,',
    intro: (o: string, p: string, v: string) => `${o} har beskrevet den nuværende proces "${p}" og beder dig godkende den som version ${v}.`,
    reminderIntro: (o: string, p: string) => `${o} venter stadig på din godkendelse af "${p}".`,
    how: 'Åbn den for at se trin, roller og diagram. Godkend den, eller send den tilbage med det, der skal rettes. Du skal være logget ind med denne mailadresse.',
    cta: 'Gennemgå og godkend',
    footer: (o: string) => `Du får denne mail, fordi ${o} har valgt dig som godkender. Spørgsmål? Svar på denne mail.`,
  },
};

export function signoffRequestEmail(i: SignoffRequestInput): SignoffEmail {
  const c = REQ[i.lang] ?? REQ.en;
  const owner = senderName(i.ownerName, i.ownerEmail);
  const reminder = i.kind === 'reminder';
  const subject = reminder ? c.reminderSubject(owner, i.processName, i.version) : c.subject(owner, i.processName, i.version);
  const intro = reminder ? c.reminderIntro(owner, i.processName) : c.intro(owner, i.processName, i.version);
  const html = aileanShell([
    para(c.greeting),
    para(intro),
    i.note ? quote(i.note) : '',
    para(c.how),
    button(c.cta, i.link),
  ].filter(Boolean).join('\n  '), esc(c.footer(owner)));
  const text = [
    c.greeting, '', intro, '',
    ...(i.note ? [`"${i.note}"`, ''] : []),
    c.how, '', `${c.cta}: ${i.link}`, '', '--', c.footer(owner),
  ].join('\n');
  return { from: `${owner} via Ailean <${SENDER_ADDRESS}>`, replyTo: i.ownerEmail, subject, html, text };
}

const DEC = {
  en: {
    approvedSubject: (a: string, p: string, v: string) => `${a} approved ${p} v${v}`,
    rejectedSubject: (a: string, p: string) => `${a} sent ${p} back with changes`,
    approved: (a: string, p: string, v: string) => `${a} has approved "${p}" as version ${v}. The approval is recorded in the flow's history and in the SOP.`,
    rejected: (a: string, p: string) => `${a} did not approve "${p}" and asks for these changes:`,
    next: 'Make the changes in Ailean and submit it again.',
    cta: 'Open Ailean',
    footer: 'You get this email because you asked for this sign-off.',
  },
  da: {
    approvedSubject: (a: string, p: string, v: string) => `${a} har godkendt ${p} v${v}`,
    rejectedSubject: (a: string, p: string) => `${a} har sendt ${p} tilbage med rettelser`,
    approved: (a: string, p: string, v: string) => `${a} har godkendt "${p}" som version ${v}. Godkendelsen er gemt i flowets historik og i SOP'en.`,
    rejected: (a: string, p: string) => `${a} har ikke godkendt "${p}" og beder om disse rettelser:`,
    next: 'Ret processen i Ailean, og send den til godkendelse igen.',
    cta: 'Åbn Ailean',
    footer: 'Du får denne mail, fordi du har bedt om denne godkendelse.',
  },
};

export function signoffDecisionEmail(i: SignoffDecisionInput): SignoffEmail {
  const c = DEC[i.lang] ?? DEC.en;
  const approver = senderName(i.approverName, i.approverEmail);
  const ok = i.decision === 'approved';
  const subject = ok ? c.approvedSubject(approver, i.processName, i.version) : c.rejectedSubject(approver, i.processName);
  const intro = ok ? c.approved(approver, i.processName, i.version) : c.rejected(approver, i.processName);
  const html = aileanShell([
    para(intro),
    i.comment ? quote(i.comment) : '',
    ok ? '' : para(c.next),
    button(c.cta, i.link),
  ].filter(Boolean).join('\n  '), esc(c.footer));
  const text = [intro, '', ...(i.comment ? [`"${i.comment}"`, ''] : []), ...(ok ? [] : [c.next, '']), `${c.cta}: ${i.link}`, '', '--', c.footer].join('\n');
  return { from: `${approver} via Ailean <${SENDER_ADDRESS}>`, replyTo: i.approverEmail, subject, html, text };
}

