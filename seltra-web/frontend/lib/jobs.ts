//seltra-web/frontend/lib/jobs.ts

export type JobStatus = 'open' | 'closed'

export interface AssessmentPart {
  title: string
  summary: string
  requirements: string[]
  weTest: string[]
}

export interface RoleAssessment {
  headline: string
  timeframe: string
  instructions: string
  rules: string[]
  parts: AssessmentPart[]
  resources: { label: string; href: string; note: string }[]
  deliverables: string[]
  rubric: { label: string; weight: number; note: string }[]
  submitTo: string
}

export interface StackGroup {
  label: string
  items: string[]
}

export interface HiringStep {
  title: string
  detail: string
}

export interface Job {
  slug: string
  team: string
  department: string
  title: string
  location: string
  type: string
  compensation: string
  summary: string
  mission: string
  responsibilities: string[]
  youAre: string[]
  niceToHave: string[]
  stage: string
  /** Optional long-form sections used by the richer role layout. */
  tldr?: string[]
  whyNow?: string[]
  problems?: string[]
  deepExperience?: string[]
  stack?: StackGroup[]
  process?: HiringStep[]
  reportsTo?: string
  status: JobStatus
  closedNote?: string
  assessment?: RoleAssessment
}

export const JOBS: Job[] = [
  {
    slug: 'founding-gtm-operations-partner',
    team: 'Founding team',
    department: 'Operations',
    title: 'Founding GTM & Operations Partner',
    location: 'Accra, Ghana - Remote-friendly',
    type: 'Full-time or part-time',
    compensation: 'Cash + meaningful equity',
    summary:
      'Help us onboard our first merchants, shape go-to-market, and build the operational backbone of an AI-native commerce stack.',
    mission:
      'Own everything that turns Seltra from a product into a movement: getting the first 100 merchants live, shaping our positioning in the African commerce ecosystem, and building the playbooks our future team will run on.',
    responsibilities: [
      'Merchant pipeline, end to end — from outreach and demos to onboarding and activation.',
      'Merchant insight — run weekly merchant interviews and turn what you hear into product, marketing, and pricing decisions.',
      'Go-to-market motion — design and operate the early sales motion across inbound, partnerships, and community.',
      'Internal operations — stand up CRM, support, analytics, and fulfilment workflows the team can run on.',
      'Representation — represent Seltra at events, in communities, and with early partners and investors.',
      'Strategy & storytelling — work directly with the founders on company strategy and how Seltra tells its story.',
    ],
    youAre: [
      'A builder who has shipped real things — businesses, communities, campaigns, or products.',
      'Comfortable speaking with shop owners, traders, and founders every single day.',
      'Structured, fast, and unfazed by ambiguity.',
      'Excited by AI and how it changes the shape of small-business operations.',
    ],
    niceToHave: [
      'Experience in commerce, payments, fintech, or SaaS.',
      'Has started or operated a business of your own.',
      'Strong writing and on-camera comfort.',
    ],
    stage:
      'Interim engagement, transitioning toward a full-time founding role on performance. Reports to the CEO.',
    status: 'closed',
    closedNote:
      'This role has been filled. Thank you to everyone who applied — the response was well beyond what we expected for a two-person team in Accra. We are no longer accepting applications for this position, but we are always meeting talent for what comes next.',
  },
  {
    slug: 'founding-software-engineer',
    team: 'Founding team',
    department: 'Engineering',
    title: 'Founding Software Engineer',
    location: 'Remote - global',
    type: 'Full-time',
    compensation: 'Cash + founding-engineer equity, cap-table position from day one',
    reportsTo: 'CTO',
    summary:
      'Own the systems that turn a merchant\'s description of their business into a live, dependable online store - and keep it improving through conversation.',
    tldr: [
      'Seltra turns a merchant\'s description of their business into a real, live online store - storefront, catalogue, checkout, orders and payments - and then keeps improving it through conversation.',
      'We are looking for a founding engineer to make that dependable at scale: reliable builds, fast and secure previews, and a smooth path from first draft to a published store.',
      'You will be one of very few engineers. Many of the hardest decisions are still open, and what you decide will still be running when thousands of merchants depend on it.',
    ],
    mission:
      'A merchant types one paragraph. Minutes later they have a working, branded store they can sell from. Everything between those two moments is a distributed system with AI in the middle of it. Making that system dependable, observable and fast is the job.',
    whyNow: [
      'Seltra is moving from templates to a fully AI-native platform, and the foundations are shipping now. The reliability, performance and cost work around them is what we are building next.',
      'We have launch markets and a merchant pipeline already waiting. The constraint on growth is how reliably an idea becomes a live store - and that is an engineering problem you would own.',
      'You join before the architecture hardens. You will set conventions, write the first runbooks and decide what "production-ready" means for an AI-built application.',
    ],
    problems: [
      'Reliability - make long-running, AI-driven builds predictable, resumable and easy to reason about when things fail halfway.',
      'Isolation and security - keep every merchant\'s work safe and separate, and treat generated code with the care it deserves.',
      'Speed - make previews and edits feel instant, on the mobile networks our merchants\' customers actually use.',
      'Publishing - take a finished store to a live address with a clear answer to "is this live right now?".',
      'Cost and fairness - measure usage accurately so merchants are billed correctly, even when requests are retried.',
      'Quality - decide what has to be true before Seltra tells a merchant "your store is ready", and build that check into the product.',
    ],
    responsibilities: [
      'Design and ship the infrastructure that sits between an agent\'s decision and a merchant\'s live store - reliably, observably, and cheaply.',
      'Write production TypeScript across backend services, an execution layer and a modern web product surface.',
      'Instrument everything: structured logs, run traces and the metrics that tell us, in minutes, why a build stalled and what it cost.',
      'Debug across the whole system, from the browser to backend services and AI providers, and fix the root cause rather than the symptom.',
      'Review, mentor and eventually hire: you will help define the engineering bar for the next five engineers we bring on.',
      'Work directly with the founders and with merchants when a store does not behave the way it should.',
    ],
    youAre: [
      'A strong TypeScript engineer who has built and operated backend systems with real users - not only UIs. Node, a relational database (we use Postgres) and queues or streams should feel familiar.',
      'Comfortable reasoning about distributed-systems basics: idempotency, ordering, retries, backpressure, exactly-once-effects built from at-least-once delivery.',
      'Someone who has debugged a hard production incident end to end and can explain the root cause, the fix and what changed afterwards.',
      'Pragmatic about security: you think about tenant isolation, signed credentials and untrusted code before you are asked.',
      'Fluent with Next.js and React, enough to ship product surface when the system needs a window into it.',
      'Excited by LLM-powered systems - and sceptical enough to ask how you would know one is working.',
      'Structured, fast and unfazed by ambiguity. You are happy being one of the first engineers and writing the runbook yourself.',
    ],
    deepExperience: [
      'Isolation and multi-tenant security: containers, edge runtimes, sandboxing.',
      'Streaming and realtime systems: WebSockets, server-sent events, event-driven design.',
      'Developer-platform or build-system work: bundlers, dev servers, preview environments, CI.',
      'Payments and money-moving systems, ideally on African rails (mobile money, cards).',
      'AI infrastructure: tool-calling agents, context management, evaluation, cost accounting.',
    ],
    niceToHave: [
      'Experience building or operating an AI app builder, coding agent or other generative-software product.',
      'Familiarity with edge and cloud platforms and container-based infrastructure.',
      'Experience shipping in emerging markets: low-bandwidth, mobile-first, mobile-money-first.',
      'Open-source contributions, or something of your own that you built, launched and kept running.',
    ],
    stack: [
      { label: 'Languages', items: ['TypeScript', 'SQL'] },
      { label: 'Product', items: ['React', 'Next.js'] },
      { label: 'Backend', items: ['Node.js', 'Relational databases'] },
      { label: 'AI', items: ['LLM-powered agents'] },
      { label: 'Infrastructure', items: ['Cloud and edge platforms'] },
    ],
    process: [
      { title: 'Apply', detail: 'A short form. We read every application ourselves.' },
      { title: 'Technical assessment', detail: 'A take-home built from real Seltra problems. You get the brief the moment you apply. Plan on about 6-8 hours, spread over up to 7 days.' },
      { title: 'Walkthrough with the CTO', detail: 'You present your solution and we dig into the trade-offs - what you would change, what you would measure, where it breaks.' },
      { title: 'Founder conversation', detail: 'A conversation with both founders about scope, equity, how we work and what you want to own.' },
      { title: 'Offer', detail: 'We aim to give you an answer within a week of the final conversation.' },
    ],
    stage:
      'Seltra is an early-stage company and the founding team is small. You will have outsized ownership and very little process. The engagement starts as an interim arrangement and moves to a full-time founding role on mutual fit.',
    status: 'open',
    assessment: {
      headline: 'Founding Software Engineer - Technical Assessment',
      timeframe:
        'Plan on 6-8 focused hours. You have 7 days from the moment you apply. We value judgment and clarity over speed or polish.',
      instructions:
        'This is built from three problems we have actually had to solve while building Seltra v5, simplified so you can do them in a weekend without our codebase. We are not looking for the most features. We are looking for correct behaviour under failure, tests that would catch a regression, and writing that shows how you think. Do the parts in order; each one is scored separately.',
      rules: [
        'TypeScript on Node 20+ for Parts 1 and 2. No runtime dependencies are required; use what you would use at work and tell us why.',
        'Public repository, or private with read access granted to the reviewer account named in your confirmation email. Commit as you go - we read the history.',
        'You may use AI tools. We build one, so we expect it. Disclose which and how in your README; you will be asked to explain and modify any line in the follow-up call.',
        'Do not ask us to clarify a requirement - state your assumption in the README and move on. Ambiguity is part of the exercise.',
        'Please do not spend more than 8 hours. A well-argued smaller solution beats a sprawling one.',
      ],
      parts: [
        {
          title: 'Part 1 - A run-state reducer for an unreliable event stream',
          summary:
            'Every Seltra build emits events: run.created, plan.proposed, step.started, file.written, build.verify.passed and so on. They reach our backend at-least-once and out of order, and several consumers (UI, billing, database) must derive the same run state from them. Implement that derivation.',
          requirements: [
            'Download the fixture below (102 events across 5 runs). Each event is { id, runId, seq, type, at, data }. seq is assigned per run at the source. Delivery is at-least-once: duplicates share an id and seq, and events can arrive in any order.',
            'Implement createReducer() with apply(event) and snapshot(runId). State comes from the contiguous prefix of seq 1..N only; later events are buffered until the gap fills. snapshot() must report status, attempt, completed steps, contiguousThrough and the list of missing seq numbers.',
            'Status is one of: awaiting_plan, awaiting_approval, building, verifying, repairing, completed, completed_unverified, failed, stalled. A run.completed that was not preceded by a passing build.verify.passed in the current attempt must yield completed_unverified, not completed.',
            'run.failed with retryable=true followed by run.resumed starts a new attempt from the given step. Completed steps from the earlier attempt before fromStep are retained; the rest are discarded.',
            'apply() must be idempotent and order-independent: any permutation, with any duplication, of the same event set must produce an identical snapshot. Add a persistence seam so the state can be stored and resumed from a cursor without replaying history.',
          ],
          weTest: [
            'A property test: shuffle and duplicate the fixture 1,000 times, assert one snapshot.',
            'The run_d case (a seq that never arrives) and the run_d completion with no verification.',
            'A hidden second fixture with edge cases (resume from the first step, duplicate with a differing payload, seq 0, negative seq).',
          ],
        },
        {
          title: 'Part 2 - A tenant-safe preview proxy',
          summary:
            'Each merchant workspace runs a generated app in an isolated sandbox. A gateway fronts them and serves previews to a browser iframe using a short-lived signed token. Build the gateway core and prove it holds under attack.',
          requirements: [
            'Implement an HTTP + WebSocket proxy in Node (node:http, no framework required) that routes /preview/:appId/* to a backend resolved from a registry you define (an in-memory map is fine).',
            'Authenticate with an HMAC-SHA256 signed token carrying { workspaceId, appId, exp }. Reject expired, malformed, wrongly-signed and wrong-app tokens. Use constant-time comparison. Support secret rotation with two active keys.',
            'Prevent cross-tenant access, path traversal, absolute-URL and Host-header smuggling, and request-smuggling via conflicting Content-Length / Transfer-Encoding. Strip any hop-by-hop and any inbound X-Forwarded-* headers you do not set yourself.',
            'Rewrite Location headers and root-relative URLs in redirects so the app keeps working under its /preview/:appId prefix. HMR over WebSocket must keep working through the proxy.',
            'Add a test suite that attacks the proxy. We read your tests before your code.',
          ],
          weTest: [
            'Token for app-1 used against app-2; token for workspace A against workspace B.',
            'Encoded and double-encoded traversal, absolute-form request targets, duplicated Host.',
            'WebSocket upgrade without a valid token, and token expiry mid-connection.',
            'Behaviour when the upstream sandbox is cold, refuses connections or hangs.',
          ],
        },
        {
          title: 'Part 3 - Design note: durable workspaces and exactly-once billing',
          summary:
            'Sandboxes are ephemeral and can be evicted at any time. A merchant must never lose work or be charged twice. Write a design note of at most three pages.',
          requirements: [
            'Describe how a workspace is snapshotted to durable storage and restored into a fresh sandbox with zero model calls. State what is in the snapshot, what is not, and how you detect a snapshot that is stale or corrupt.',
            'Describe how model usage is metered per workspace and charged against a credit balance when requests can be retried, run concurrently and fail partway. Include the schema you would use for the ledger and the exact idempotency key.',
            'Walk through three failure scenarios: sandbox evicted mid-step, backend restarts between "usage recorded" and "balance debited", and two concurrent builds on one workspace racing to spend the last credits.',
            'End with the three things you would measure first in production and the alert thresholds you would set.',
          ],
          weTest: [
            'Whether the design remains correct under every failure you list - and the ones you did not.',
            'Whether you chose the simplest mechanism that works and said what you gave up.',
            'Whether we could implement it from the note without talking to you.',
          ],
        },
      ],
      resources: [
        {
          label: 'run-events.jsonl',
          href: '/assessment/run-events.jsonl',
          note: 'Fixture for Part 1 - 102 events, 5 runs, with duplicates, reordering and one missing seq.',
        },
      ],
      deliverables: [
        'A repository link containing Parts 1 and 2 with a README covering setup, assumptions, AI-tool disclosure and what you would do with another day.',
        'Your Part 3 design note as a link (Markdown or PDF).',
        'A walkthrough recording of up to 10 minutes, or a written equivalent. Show us the parts you are least sure about.',
      ],
      rubric: [
        { label: 'Correctness under failure', weight: 30, note: 'Idempotency, ordering, gaps, attacks. Does it still hold when the input is hostile?' },
        { label: 'Tests', weight: 20, note: 'Would they catch the regression you are most afraid of?' },
        { label: 'Design reasoning', weight: 20, note: 'Trade-offs named, simplest mechanism chosen, limits stated.' },
        { label: 'Code quality', weight: 15, note: 'Readable, small, typed, no cleverness we would have to debug at 2am.' },
        { label: 'Communication', weight: 15, note: 'README, commit history, design note and walkthrough.' },
      ],
      submitTo: 'seltra.commerce@gmail.com',
    },
  },
  {
    slug: 'product-security-engineer',
    team: 'Security',
    department: 'Engineering',
    title: 'Product Security Engineer - Application Security',
    location: 'Remote - global',
    type: 'Contract',
    compensation: 'Discussed at interview',
    reportsTo: 'CTO',
    summary:
      'Help us build security into Seltra from the start, so merchants and their customers can trust every store, checkout and payment on the platform.',
    tldr: [
      'Seltra is an AI-native commerce platform. Merchants describe their business and Seltra builds, runs and improves a real online store for them - with payments, orders and customer data from day one.',
      'We are looking for a Product Security Engineer to help make Seltra secure by default as we grow: in how we design features, how we write and ship code, and how we respond when something goes wrong.',
      'Success in this role means a stronger security posture without slowing the team down. You make the secure path the easy path.',
    ],
    mission:
      'Merchants trust Seltra with their business, and their customers trust it with their money and their data. Your job is to keep that trust well placed, today and as the platform scales.',
    responsibilities: [
      'Threat-model Seltra\'s product and platform, and keep that model current as new features ship.',
      'Test the platform the way a real attacker would, and turn what you find into clear, prioritised fixes.',
      'Run secure design and code reviews with engineers, focusing on practical remediation paths rather than theoretical risk.',
      'Write clear, risk-rated security reports that engineers can act on and leadership can understand.',
      'Verify fixes, retest, and sign off on what has been resolved and what remains open.',
      'Shape our security policies and processes - access control, data handling, incident response and vulnerability disclosure - sized for a fast-growing company.',
      'Help respond to security incidents: triage, investigate and coordinate remediation with calm, clear judgment.',
      'Build scalable guardrails - tooling, automation and secure defaults - that let engineers move fast safely.',
    ],
    youAre: [
      'Experienced in product security, application security or penetration testing, with real findings you can talk about in general terms.',
      'Deeply familiar with web application security: authentication, sessions, access control, APIs, input handling and secrets management.',
      'Comfortable working with established testing methodologies such as the OWASP Testing Guide.',
      'Able to tell the difference between theoretical risk and material business risk, and to prioritise accordingly.',
      'A clear writer who can explain a vulnerability to an engineer and its impact to a non-technical founder.',
      'Calm under pressure, discreet with sensitive information, and trustworthy by default.',
    ],
    niceToHave: [
      'Experience securing payments, checkout or e-commerce systems.',
      'Experience with cloud-native or multi-tenant SaaS platforms.',
      'Experience running or contributing to bug bounty or responsible disclosure programmes.',
      'Recognised certifications such as OSCP, OSWE or equivalent practical experience.',
      'Interest in the security of AI-powered products.',
    ],
    process: [
      { title: 'Apply', detail: 'A short form. We read every application ourselves.' },
      { title: 'Introductory conversation', detail: 'A short call to get to know you, your experience and what you want to own.' },
      { title: 'Technical interview with the CTO', detail: 'A conversation about security work you have done, how you approach a new system and how you prioritise what you find.' },
      { title: 'Founder conversation', detail: 'A conversation with both founders about scope, terms and how we work.' },
      { title: 'Offer', detail: 'We aim to give you an answer within a week of the final conversation.' },
    ],
    stage:
      'There is no take-home assessment for this role - apply, and if there is a fit we will invite you to interview. Seltra is an early-stage company: you will have outsized ownership and the chance to build our security function from the ground up.',
    status: 'open',
  },
]

export function getJob(slug: string) {
  return JOBS.find((job) => job.slug === slug)
}