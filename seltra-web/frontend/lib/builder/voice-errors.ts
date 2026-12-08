/** Plain-language reason a voice recording stopped, from a browser speech error code or a server message. */
export function voiceErrorMessage(code?: string): string | null {
  switch (code) {
    case 'aborted':
      return null // The user cancelled.
    case 'no-speech':
      return 'We did not hear anything. Check your microphone and try again.'
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Allow microphone access in your browser to use voice input, then try again.'
    case 'audio-capture':
      return 'No microphone was found. Connect one, or type your message.'
    case 'network':
      return 'The connection dropped while transcribing. What you already said is kept; try again.'
    default:
      // The recorder and server send full sentences; pass those through.
      return code && code.includes(' ') ? code : 'Voice input stopped. Try again, or type your message.'
  }
}
