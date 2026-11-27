import { notFound } from 'next/navigation'
import { AgentStoryClient } from './AgentStoryClient'

/** Dev-only story: the agent stream rendered from a realistic message, running and finished. */
export default function AgentStreamStoryPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <AgentStoryClient />
}
