/** Reads "owner/repo#123", "owner/repo 123" or a github.com pull request URL. Returns null for anything else. */
export function parseTarget(text) {
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([\w.-]{1,100}?)(?:\/pull\/|#|\s+)(\d{1,9})(?:[/?#].*)?$/i.exec(text.trim())
  return m && !/^\.{1,2}$/.test(m[2]) ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null
}
