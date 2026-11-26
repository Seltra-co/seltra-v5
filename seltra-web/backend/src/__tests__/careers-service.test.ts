import { CareersService } from '../careers/careers.service'

const application = {
  role_slug: 'founding-software-engineer',
  role_title: 'Founding Software Engineer',
  full_name: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '+233200000000',
  location: 'Accra, Ghana',
  github: 'https://github.com/ada',
  why_seltra: 'why',
  impressive_work: 'work',
  production_story: 'story',
  start_date: 'Immediately',
  compensation: 'x',
  before_funding: 'Yes',
  equity_ok: 'Yes',
  resume: { filename: 'cv.pdf', base64: Buffer.from('hello').toString('base64') },
}

const assessment = {
  role_slug: 'founding-software-engineer',
  role_title: 'Founding Software Engineer',
  email: 'ada@example.com',
  repo_url: 'https://github.com/ada/assessment',
  design_note_url: 'https://example.com/note.md',
  hours_spent: '7',
  ai_disclosure: 'none',
}

function build() {
  const resend = {
    sendCareerApplication: jest.fn().mockResolvedValue(undefined),
    sendCareerAssessment: jest.fn().mockResolvedValue(undefined),
  }
  return { service: new CareersService(resend as never), resend }
}

describe('CareersService', () => {
  it('accepts a valid application and forwards the resume bytes', async () => {
    const { service, resend } = build()
    await expect(service.submitApplication(application)).resolves.toEqual({ ok: true })
    const [, resume] = resend.sendCareerApplication.mock.calls[0]
    expect(resume.filename).toBe('cv.pdf')
    expect(resume.content.toString()).toBe('hello')
  })

  it.each([
    ['a non-document resume', { resume: { filename: 'cv.exe', base64: 'aGk=' } }],
    ['an oversize resume', { resume: { filename: 'cv.pdf', base64: Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64') } }],
    ['a javascript: link', { github: 'javascript:alert(1)' }],
    ['a path-like role slug', { role_slug: '../etc' }],
    ['an invalid email', { email: 'not-an-email' }],
    ['a missing required answer', { why_seltra: '' }],
  ])('rejects %s without sending mail', async (_label, patch) => {
    const { service, resend } = build()
    await expect(service.submitApplication({ ...application, ...patch })).rejects.toThrow()
    expect(resend.sendCareerApplication).not.toHaveBeenCalled()
  })

  it('accepts a valid assessment and requires the repository link', async () => {
    const { service, resend } = build()
    await expect(service.submitAssessment(assessment)).resolves.toEqual({ ok: true })
    expect(resend.sendCareerAssessment).toHaveBeenCalledTimes(1)
    await expect(service.submitAssessment({ ...assessment, repo_url: '' })).rejects.toThrow()
    expect(resend.sendCareerAssessment).toHaveBeenCalledTimes(1)
  })

  it('does not swallow a delivery failure', async () => {
    const { service, resend } = build()
    resend.sendCareerAssessment.mockRejectedValueOnce(new Error('resend down'))
    await expect(service.submitAssessment(assessment)).rejects.toThrow('resend down')
  })
})
