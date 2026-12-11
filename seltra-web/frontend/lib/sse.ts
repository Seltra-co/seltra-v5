/** Parse complete server-sent-event frames out of a text buffer; returns the unparsed rest. */
export function parseSseFrames(buffer: string, onFrame: (event: string, data: string) => void): string {
  const frames = buffer.split(/\r?\n\r?\n/)
  const rest = frames.pop() ?? ''
  for (const frame of frames) {
    let event = 'message'
    const data: string[] = []
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith(':')) continue
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (data.length) onFrame(event, data.join('\n'))
  }
  return rest
}
