export function isVisibleCoreFailureLine(line) {
  return /^\s*Tool ['"][^'"]+['"] failed:/i.test(line)
}
