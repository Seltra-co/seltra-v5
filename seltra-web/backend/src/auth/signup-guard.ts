// Checks that keep the free plan honest at signup: a real-looking name, a mailbox that is not a throwaway, one
// mailbox per person (Gmail dots and +tags are the same inbox), and one phone number per account.

const PLACEHOLDER_NAMES = new Set([
  'john doe', 'jane doe', 'john smith', 'jane smith', 'test user', 'test test', 'user user', 'first last', 'first name',
  'full name', 'your name', 'my name', 'name name', 'abc abc', 'asdf asdf', 'qwerty qwerty', 'foo bar', 'lorem ipsum',
  'mickey mouse', 'donald duck', 'fake name', 'no name', 'anonymous user', 'admin admin',
])
const PLACEHOLDER_WORDS = new Set(['test', 'testing', 'asdf', 'asdfgh', 'qwerty', 'qwe', 'abc', 'xyz', 'admin', 'user', 'name', 'fake', 'none', 'null', 'undefined', 'anonymous', 'nobody', 'sample', 'demo', 'aaa', 'xxx'])

export type NameCheck = { ok: true } | { ok: false; message: string }

/** A signup name has to look like a person's: two or more parts, letters only, not a placeholder or keyboard mash. */
export function checkRealName(raw: string): NameCheck {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ')
  const bad = (message = 'Enter your real first and last name.'): NameCheck => ({ ok: false, message })
  if (name.length < 3 || name.length > 80) return bad()
  if (/[0-9@_#$%^&*=+<>{}\[\]\\|/~`]/.test(name)) return bad('Names can only contain letters, spaces, hyphens and apostrophes.')
  const parts = name.split(' ')
  if (parts.length < 2 || parts.some((part) => part.replace(/[^\p{L}]/gu, '').length < 2)) return bad()
  const lower = name.toLowerCase()
  if (PLACEHOLDER_NAMES.has(lower) || parts.some((part) => PLACEHOLDER_WORDS.has(part.toLowerCase()))) return bad('Use the name you actually go by, not a placeholder.')
  for (const part of parts) {
    const letters = part.toLowerCase().replace(/[^\p{L}]/gu, '')
    if (/^(.)\1{2,}$/u.test(letters)) return bad()
    if (letters.length >= 5 && !/[aeiouyàáâãäèéêëìíîïòóôõöùúûü]/i.test(letters)) return bad()
  }
  if (new Set(parts.map((part) => part.toLowerCase())).size === 1) return bad()
  return { ok: true }
}

// Throwaway inbox providers. Kept short on purpose: it names the common ones, and the signup code check does the rest.
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'sharklasers.com', 'grr.la', 'guerrillamailblock.com',
  '10minutemail.com', '10minutemail.net', 'temp-mail.org', 'tempmail.com', 'tempmail.net', 'tempmailo.com', 'temp-mail.io', 'tempail.com',
  'throwawaymail.com', 'trashmail.com', 'trashmail.net', 'yopmail.com', 'yopmail.net', 'yopmail.fr', 'getnada.com', 'nada.email',
  'maildrop.cc', 'dispostable.com', 'fakeinbox.com', 'mailnesia.com', 'mintemail.com', 'mohmal.com', 'moakt.com', 'emailondeck.com',
  'spamgourmet.com', 'mytemp.email', 'burnermail.io', 'discard.email', 'discardmail.com', 'mailcatch.com', 'mailtemp.net',
  'inboxkitten.com', 'tmail.ws', 'tmpmail.org', 'tmpmail.net', 'email-fake.com', 'fakemail.net', 'fakemailgenerator.com',
  'emltmp.com', 'internxt.com', 'luxusmail.org', 'harakirimail.com', 'mailforspam.com', 'spambox.us', 'spam4.me', 'trbvm.com',
  '1secmail.com', '1secmail.net', '1secmail.org', 'esiix.com', 'wwjmp.com', 'xojxe.com', 'yoggm.com', 'vjuum.com', 'laafd.com',
  'gmailnator.com', 'tempinbox.com', 'owlymail.com', 'crazymailing.com', 'byom.de', 'cuvox.de', 'mail.tm', 'inboxbear.com',
])

export function isDisposableEmail(email: string): boolean {
  const domain = String(email).trim().toLowerCase().split('@')[1] ?? ''
  if (!domain) return false
  if (DISPOSABLE_DOMAINS.has(domain)) return true
  return [...DISPOSABLE_DOMAINS].some((blocked) => domain.endsWith(`.${blocked}`))
}

export const PLUS_ADDRESSING = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'yahoo.com', 'fastmail.com'])

/** The inbox an address really delivers to: Gmail ignores dots and everything after +, the others ignore +tags. */
export function inboxIdentity(email: string): string {
  const [localRaw = '', domainRaw = ''] = String(email).trim().toLowerCase().split('@')
  const domain = domainRaw === 'googlemail.com' ? 'gmail.com' : domainRaw
  let local = localRaw
  if (PLUS_ADDRESSING.has(domain)) local = local.split('+')[0]
  if (domain === 'gmail.com') local = local.replace(/\./g, '')
  return `${local}@${domain}`
}

/** Phone numbers compare by their last nine digits, so +233 24 123 4567 and 0241234567 are the same line. */
export function phoneIdentity(phone: string): string {
  const digits = String(phone).replace(/\D/g, '')
  return digits.length >= 9 ? digits.slice(-9) : ''
}
