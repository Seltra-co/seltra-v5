//seltra-web/backend/src/careers/careers.service.ts
import { BadRequestException, Injectable } from '@nestjs/common'
import { ResendService } from '../resend/resend.service'

const MAX_RESUME_BYTES = 5 * 1024 * 1024
const RESUME_EXT = /\.(pdf|docx?)$/i
const SLUG = /^[a-z0-9-]{1,80}$/

export interface CareerApplicationInput {
  role_slug?: string
  role_title?: string
  full_name?: string
  email?: string
  phone?: string
  location?: string
  linkedin?: string
  github?: string
  links?: string
  why_seltra?: string
  impressive_work?: string
  production_story?: string
  start_date?: string
  compensation?: string
  before_funding?: string
  equity_ok?: string
  built_with_ai?: string
  heard_from?: string
  resume?: { filename?: string; contentType?: string; base64?: string }
}

export interface CareerAssessmentInput {
  role_slug?: string
  role_title?: string
  email?: string
  name?: string
  repo_url?: string
  design_note_url?: string
  walkthrough_url?: string
  hours_spent?: string
  ai_disclosure?: string
  notes?: string
}

function text(value: unknown, max: number, label: string, required = true) {
  const v = typeof value === 'string' ? value.trim() : ''
  if (!v) {
    if (required) throw new BadRequestException(`${label} is required`)
    return ''
  }
  if (v.length > max) throw new BadRequestException(`${label} is too long`)
  return v
}

function email(value: unknown) {
  const v = text(value, 255, 'Email')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new BadRequestException('Enter a valid email')
  return v
}

function url(value: unknown, label: string, required = true) {
  const v = text(value, 500, label, required)
  if (!v) return ''
  try {
    const parsed = new URL(v)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('protocol')
    return parsed.toString()
  } catch {
    throw new BadRequestException(`${label} must be a valid http(s) link`)
  }
}

function slug(value: unknown) {
  const v = text(value, 80, 'Role')
  if (!SLUG.test(v)) throw new BadRequestException('Unknown role')
  return v
}

@Injectable()
export class CareersService {
  constructor(private readonly resend: ResendService) {}

  async submitApplication(input: CareerApplicationInput) {
    const resume = input.resume
    const filename = (resume?.filename ?? '').replace(/[^\w.\- ]+/g, '_').slice(0, 120)
    if (!resume?.base64 || !RESUME_EXT.test(filename)) throw new BadRequestException('Resume must be a PDF or DOCX file')
    const buffer = Buffer.from(resume.base64, 'base64')
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_RESUME_BYTES) throw new BadRequestException('Resume must be under 5 MB')

    const clean = {
      role_slug: slug(input.role_slug),
      role_title: text(input.role_title, 160, 'Role title'),
      full_name: text(input.full_name, 120, 'Full name'),
      email: email(input.email),
      phone: text(input.phone, 40, 'Phone'),
      location: text(input.location, 120, 'Location'),
      linkedin: url(input.linkedin, 'LinkedIn', false),
      github: url(input.github, 'GitHub'),
      links: text(input.links, 600, 'Other links', false),
      why_seltra: text(input.why_seltra, 3000, 'Why Seltra'),
      impressive_work: text(input.impressive_work, 3000, 'Most impressive work'),
      production_story: text(input.production_story, 3000, 'Production story'),
      start_date: text(input.start_date, 80, 'Start date'),
      compensation: text(input.compensation, 200, 'Compensation expectations'),
      before_funding: text(input.before_funding, 40, 'Before-funding answer'),
      equity_ok: text(input.equity_ok, 40, 'Equity answer'),
      built_with_ai: text(input.built_with_ai, 500, 'AI builder link', false),
      heard_from: text(input.heard_from, 80, 'Source', false),
    }
    await this.resend.sendCareerApplication(clean, { filename, content: buffer })
    return { ok: true }
  }

  async submitAssessment(input: CareerAssessmentInput) {
    const clean = {
      role_slug: slug(input.role_slug),
      role_title: text(input.role_title, 160, 'Role title'),
      email: email(input.email),
      name: text(input.name, 120, 'Name', false),
      repo_url: url(input.repo_url, 'Repository link'),
      design_note_url: url(input.design_note_url, 'Design note link'),
      walkthrough_url: url(input.walkthrough_url, 'Walkthrough link', false),
      hours_spent: text(input.hours_spent, 20, 'Hours spent'),
      ai_disclosure: text(input.ai_disclosure, 2000, 'AI-tool disclosure'),
      notes: text(input.notes, 3000, 'Notes', false),
    }
    await this.resend.sendCareerAssessment(clean)
    return { ok: true }
  }
}
