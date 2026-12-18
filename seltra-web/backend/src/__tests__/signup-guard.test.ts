import { checkRealName, inboxIdentity, isDisposableEmail, phoneIdentity } from '../auth/signup-guard'

describe('signup guard', () => {
  it('rejects placeholder and mashed names', () => {
    for (const name of ['John Doe', 'john  doe', 'Test User', 'asdf asdf', 'Qwerty Banks', 'aaa bbb', 'Kofi', 'K A', 'Abc 123', 'Kofi Kofi', 'Admin Mensah', 'xkcd pqrst']) {
      expect(checkRealName(name).ok).toBe(false)
    }
  })

  it('accepts real names, including hyphens, apostrophes and accents', () => {
    for (const name of ['Ama Serwaa', 'Kwame Nkrumah Asante', "Nana Yaa Owusu-Ansah", "Sean O'Brien", 'José Álvarez', 'Chidi Okafor']) {
      expect(checkRealName(name)).toEqual({ ok: true })
    }
  })

  it('blocks throwaway inbox providers and their subdomains, not normal ones', () => {
    expect(isDisposableEmail('x@mailinator.com')).toBe(true)
    expect(isDisposableEmail('x@sub.yopmail.com')).toBe(true)
    expect(isDisposableEmail('X@Temp-Mail.org')).toBe(true)
    expect(isDisposableEmail('ama@gmail.com')).toBe(false)
    expect(isDisposableEmail('ama@mycompany.com.gh')).toBe(false)
  })

  it('treats Gmail dots and +tags as one inbox', () => {
    expect(inboxIdentity('A.m.a+shop1@Gmail.com')).toBe('ama@gmail.com')
    expect(inboxIdentity('ama@googlemail.com')).toBe('ama@gmail.com')
    expect(inboxIdentity('ama+x@outlook.com')).toBe('ama@outlook.com')
    expect(inboxIdentity('a.b@company.com')).toBe('a.b@company.com')
  })

  it('treats the same phone line as one however it is written', () => {
    expect(phoneIdentity('+233 24 123 4567')).toBe(phoneIdentity('0241234567'))
    expect(phoneIdentity('123')).toBe('')
  })
})
