/** Some models close their reasoning with </think> without ever opening it: treat what came before as the thought. */
export function closeOrphanThinks(raw: string): string {
  let out = ''
  let rest = raw
  for (;;) {
    const close = rest.match(/<\/think\s*>/i)
    if (!close || close.index === undefined) return out + rest
    const open = rest.search(/<think\s*>/i)
    const end = close.index + close[0].length
    if (open >= 0 && open < close.index) out += rest.slice(0, end)
    else out += `<think>${rest.slice(0, close.index)}</think>`
    rest = rest.slice(end)
  }
}
