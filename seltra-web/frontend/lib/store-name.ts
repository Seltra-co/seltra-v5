/** What the planning answers say the store is called: the signed-up name, a typed one, or nothing (Seltra chooses). */
export function chosenStoreNameFrom(answers: Record<string, string>, registered: string): string {
  const pick = answers.store_name ?? ''
  const typed = (answers.store_name_custom ?? '').trim().slice(0, 60)
  if (/^no\b/i.test(pick)) return typed
  if (/^yes\b/i.test(pick) || !pick) return registered || typed
  return typed || registered
}

/** The web address a name makes: lower case, letters and digits, dashes between words. */
export function slugifyStoreName(name: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}
