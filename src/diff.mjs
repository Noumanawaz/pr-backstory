/** Files whose history never explains a decision. */
const SKIP = [
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.lock|Gemfile\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|flake\.lock|packages\.lock\.json)$/i,
  /(^|\/)(node_modules|vendor|third_party|dist|build|__snapshots__|\.yarn)\//i,
  /\.(snap|min\.js|min\.css|map|svg|png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|lock)$/i,
  /(^|\/)(CHANGELOG|CHANGES|HISTORY)(\.[a-z]+)?$/i,
  /\.(pb\.go|g\.dart|generated\.[a-z]+)$/i,
]

export const isSkippedPath = (path) => SKIP.some((re) => re.test(path))

/**
 * Old-side line numbers a patch touches.
 * `changed`: lines the pull request removes or rewrites.
 * `near`: for pure insertions, the existing line just before the new code, which is the best clue to its history.
 */
export function touchedLines(patch) {
  const changed = new Set()
  const near = new Set()
  let old = 0
  let inHunk = false
  let removedInRun = false
  let added = false
  const endRun = () => {
    if (added && !removedInRun && old > 1) near.add(old - 1)
    removedInRun = false
    added = false
  }
  for (const line of (patch ?? "").split("\n")) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line)
    if (hunk) {
      if (inHunk) endRun()
      inHunk = true
      // "-5,0" means "after line 5", so the next old line is 6.
      old = Number(hunk[1]) + (hunk[2] === "0" ? 1 : 0)
      continue
    }
    if (!inHunk) continue
    if (line.startsWith("-")) {
      changed.add(old++)
      removedInRun = true
    } else if (line.startsWith("+")) {
      added = true
    } else if (line.startsWith(" ") || line === "") {
      endRun()
      if (line !== "") old++
    }
  }
  if (inHunk) endRun()
  return { changed, near }
}
