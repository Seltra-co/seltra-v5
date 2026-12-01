/** One place for the legal entity details shown on public pages. */
export const COMPANY_NAME = 'Seltra Company Limited'
export const COMPANY_ADDRESS = '17 Antoine Street, Animal Research, Yellow House, Adenta, Accra, Ghana'
export const CONTACT_EMAIL = 'seltra.commerce@gmail.com'
export const COPYRIGHT_LINE = `© Copyright 2026 ${COMPANY_NAME}. All rights reserved.`
export const LEGAL_UPDATED = '1 December 2026'

export function mailto(subject: string): string {
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`
}
