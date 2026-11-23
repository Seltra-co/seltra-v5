const priorityEvents = new Set([
  'run.failed',
  'run.stopped',
  'preview.failed',
])

export function isPriorityRunEvent(type) {
  return priorityEvents.has(type)
}
