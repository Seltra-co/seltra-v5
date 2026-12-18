import { otpEmailHtml } from '../resend/otp-email'

const html = otpEmailHtml({ heading: 'Your sign-in code', intro: 'Enter this code in Seltra to finish signing in.', code: '759697', ignoreNote: 'Did not try to sign in? Ignore this email.', preheader: '<div>759697 is your Seltra verification code</div>' })

describe('one-time code email', () => {
  it('states the code once, in plain words an inbox can recognise', () => {
    expect(html).toContain('Your Seltra verification code is:')
    expect(html.match(/759697/g)).toHaveLength(2) // the preheader and the code itself
  })
  it('carries no other long number that could be mistaken for the code', () => {
    const digits = (html.replace(/<style[\s\S]*?<\/style>/g, '').match(/(?<![#\w.-])\d{4,8}(?![\w.%-])/g) ?? []).filter((n) => n !== '759697')
    expect(digits).toEqual([])
  })
  it('escapes what it is given', () => {
    expect(otpEmailHtml({ heading: '<b>x</b>', intro: '', code: '1"2', ignoreNote: '', preheader: '' })).toContain('&lt;b&gt;x&lt;/b&gt;')
  })
})
