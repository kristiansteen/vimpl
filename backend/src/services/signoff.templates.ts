// Sign-off emails (B12): the request to the approver (and its reminder), and the
// decision back to the flow owner. Sent via Ailean in the sender's name; replies
// go to the person who acted.
import { aileanShell, button, esc, para, quote } from './email.layout';

const SENDER_ADDRESS = 'ailean@onboard.vimpl.com';

export interface SignoffEmail { from: string; replyTo: string; subject: string; html: string; text: string }

export interface SignoffRequestInput {
  lang: 'en' | 'da';
  variant?: 'as-is' | 'to-be';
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
  variant?: 'as-is' | 'to-be';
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

type V = 'as-is' | 'to-be';
const LABEL: Record<V, string> = { 'as-is': 'AS-IS', 'to-be': 'TO-BE' };

const REQ = {
  en: {
    subject: (o: string, p: string, v: string, x: V) => `${o} asks you to sign off the ${LABEL[x]}: ${p} v${v}`,
    reminderSubject: (o: string, p: string, v: string, x: V) => `Reminder: sign off the ${LABEL[x]} of ${p} v${v} for ${o}`,
    greeting: 'Hi,',
    intro: (o: string, p: string, v: string, x: V) => x === 'to-be'
      ? `${o} has designed the future process (TO-BE) for "${p}" and asks you, as process owner, to sign it off as version ${v}.`
      : `${o} has described the current process (AS-IS) "${p}" and asks you, as process owner, to sign it off as version ${v}.`,
    reminderIntro: (o: string, p: string, x: V) => `${o} is still waiting for your sign-off of the ${LABEL[x]} of "${p}".`,
    how: 'Open it to see the steps, roles and diagram. Approve it, or send it back with what needs to change. You need to be logged in with this email address.',
    cta: 'Review and sign off',
    footer: (o: string) => `You get this email because ${o} named you as process owner. Questions? Reply to this email.`,
  },
  da: {
    subject: (o: string, p: string, v: string, x: V) => `${o} beder dig godkende ${LABEL[x]}: ${p} v${v}`,
    reminderSubject: (o: string, p: string, v: string, x: V) => `Påmindelse: godkend ${LABEL[x]} af ${p} v${v} for ${o}`,
    greeting: 'Hej,',
    intro: (o: string, p: string, v: string, x: V) => x === 'to-be'
      ? `${o} har designet den fremtidige proces (TO-BE) for "${p}" og beder dig som procesejer godkende den som version ${v}.`
      : `${o} har beskrevet den nuværende proces (AS-IS) "${p}" og beder dig som procesejer godkende den som version ${v}.`,
    reminderIntro: (o: string, p: string, x: V) => `${o} venter stadig på din godkendelse af ${LABEL[x]} for "${p}".`,
    how: 'Åbn den for at se trin, roller og diagram. Godkend den, eller send den tilbage med det, der skal rettes. Du skal være logget ind med denne mailadresse.',
    cta: 'Gennemgå og godkend',
    footer: (o: string) => `Du får denne mail, fordi ${o} har angivet dig som procesejer. Spørgsmål? Svar på denne mail.`,
  },
};

export function signoffRequestEmail(i: SignoffRequestInput): SignoffEmail {
  const c = REQ[i.lang] ?? REQ.en;
  const owner = senderName(i.ownerName, i.ownerEmail);
  const reminder = i.kind === 'reminder';
  const x: V = i.variant === 'to-be' ? 'to-be' : 'as-is';
  const subject = reminder ? c.reminderSubject(owner, i.processName, i.version, x) : c.subject(owner, i.processName, i.version, x);
  const intro = reminder ? c.reminderIntro(owner, i.processName, x) : c.intro(owner, i.processName, i.version, x);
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
    approvedSubject: (a: string, p: string, v: string, x: V) => `${a} approved the ${LABEL[x]} of ${p} v${v}`,
    rejectedSubject: (a: string, p: string, x: V) => `${a} sent the ${LABEL[x]} of ${p} back with changes`,
    approved: (a: string, p: string, v: string, x: V) => `${a} has approved the ${LABEL[x]} of "${p}" as version ${v}. The approval is recorded in the flow's history and in the SOP.`,
    rejected: (a: string, p: string, x: V) => `${a} did not approve the ${LABEL[x]} of "${p}" and asks for these changes:`,
    next: 'Make the changes in Ailean and submit it again.',
    cta: 'Open Ailean',
    footer: 'You get this email because you asked for this sign-off.',
  },
  da: {
    approvedSubject: (a: string, p: string, v: string, x: V) => `${a} har godkendt ${LABEL[x]} af ${p} v${v}`,
    rejectedSubject: (a: string, p: string, x: V) => `${a} har sendt ${LABEL[x]} af ${p} tilbage med rettelser`,
    approved: (a: string, p: string, v: string, x: V) => `${a} har godkendt ${LABEL[x]} af "${p}" som version ${v}. Godkendelsen er gemt i flowets historik og i SOP'en.`,
    rejected: (a: string, p: string, x: V) => `${a} har ikke godkendt ${LABEL[x]} af "${p}" og beder om disse rettelser:`,
    next: 'Ret processen i Ailean, og send den til godkendelse igen.',
    cta: 'Åbn Ailean',
    footer: 'Du får denne mail, fordi du har bedt om denne godkendelse.',
  },
};

export function signoffDecisionEmail(i: SignoffDecisionInput): SignoffEmail {
  const c = DEC[i.lang] ?? DEC.en;
  const approver = senderName(i.approverName, i.approverEmail);
  const ok = i.decision === 'approved';
  const x: V = i.variant === 'to-be' ? 'to-be' : 'as-is';
  const subject = ok ? c.approvedSubject(approver, i.processName, i.version, x) : c.rejectedSubject(approver, i.processName, x);
  const intro = ok ? c.approved(approver, i.processName, i.version, x) : c.rejected(approver, i.processName, x);
  const html = aileanShell([
    para(intro),
    i.comment ? quote(i.comment) : '',
    ok ? '' : para(c.next),
    button(c.cta, i.link),
  ].filter(Boolean).join('\n  '), esc(c.footer));
  const text = [intro, '', ...(i.comment ? [`"${i.comment}"`, ''] : []), ...(ok ? [] : [c.next, '']), `${c.cta}: ${i.link}`, '', '--', c.footer].join('\n');
  return { from: `${approver} via Ailean <${SENDER_ADDRESS}>`, replyTo: i.approverEmail, subject, html, text };
}

