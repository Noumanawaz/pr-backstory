import { isSkippedPath, touchedLines } from "./diff.mjs"
import { GitHubError } from "./github.mjs"
import { bestExcerpt, isNoiseTitle, isReviewReply, outsideTrail, reasonCount } from "./text.mjs"

const MAX_FILES = 20
const MAX_COMMITS = 24
const BLAME_BATCH = 4
const COMMIT_BATCH = 8

const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))
const enc = encodeURIComponent

async function changedFiles(client, repoPath, number) {
  const files = []
  // GitHub lists at most 3,000 files; the first 300 are plenty to find the 20 that matter.
  for (let page = 1; page <= 3; page++) {
    const batch = await client.rest("GET", `${repoPath}/pulls/${number}/files?per_page=100&page=${page}`)
    files.push(...batch)
    if (batch.length < 100) break
  }
  return files
    .filter((f) => f.patch && f.status !== "added" && !isSkippedPath(f.filename))
    .map((f) => ({ path: f.filename, oldPath: f.previous_filename ?? f.filename, ...touchedLines(f.patch) }))
    .filter((f) => f.changed.size + f.near.size > 0)
    .sort((a, b) => b.changed.size * 2 + b.near.size - (a.changed.size * 2 + a.near.size))
    .slice(0, MAX_FILES)
}

/** Which commits last wrote the touched lines: oid -> { lines, changed, files }. */
async function blameCommits(client, owner, name, oid, files) {
  const commits = new Map()
  const read = async (batch) => {
    const params = batch.map((_, i) => `$p${i}:String!`).join(",")
    const fields = batch.map((_, i) => `f${i}:blame(path:$p${i}){ranges{startingLine endingLine commit{oid}}}`).join(" ")
    const data = await client.graphql(
      `query($owner:String!,$name:String!,$oid:GitObjectID!,${params}){repository(owner:$owner,name:$name){object(oid:$oid){... on Commit{${fields}}}}}`,
      { owner, name, oid, ...Object.fromEntries(batch.map((f, i) => [`p${i}`, f.oldPath])) }
    )
    return batch.map((file, i) => ({ file, ranges: data.repository?.object?.[`f${i}`]?.ranges ?? [] }))
  }
  // At most five requests at once, and results are merged in file order so output is stable.
  for (const batch of await Promise.all(chunk(files, BLAME_BATCH).map(read))) {
    for (const { file, ranges } of batch) {
      for (const range of ranges) {
        for (let line = range.startingLine; line <= range.endingLine; line++) {
          const changed = file.changed.has(line)
          if (!changed && !file.near.has(line)) continue
          const entry = commits.get(range.commit.oid) ?? { oid: range.commit.oid, changed: 0, near: 0, files: new Map() }
          entry[changed ? "changed" : "near"]++
          entry.files.set(file.path, (entry.files.get(file.path) ?? 0) + 1)
          commits.set(range.commit.oid, entry)
        }
      }
    }
  }
  return [...commits.values()].sort((a, b) => b.changed * 2 + b.near - (a.changed * 2 + a.near)).slice(0, MAX_COMMITS)
}

const COMMIT_FIELDS = `... on Commit{oid associatedPullRequests(first:5){nodes{number title url body merged mergedAt author{login}
  baseRepository{nameWithOwner}
  closingIssuesReferences(first:3){nodes{number title url repository{nameWithOwner}}}
  reviewThreads(first:30){nodes{path comments(first:3){nodes{body url author{login __typename}}}}}}}}`

async function pullRequestsFor(client, owner, name, commits) {
  const byOid = new Map()
  const read = async (batch) => {
    const params = batch.map((_, i) => `$c${i}:GitObjectID!`).join(",")
    const fields = batch.map((_, i) => `c${i}:object(oid:$c${i}){${COMMIT_FIELDS}}`).join(" ")
    const data = await client.graphql(`query($owner:String!,$name:String!,${params}){repository(owner:$owner,name:$name){${fields}}}`, {
      owner,
      name,
      ...Object.fromEntries(batch.map((c, i) => [`c${i}`, c.oid])),
    })
    batch.forEach((c, i) => byOid.set(c.oid, data.repository?.[`c${i}`]?.associatedPullRequests?.nodes ?? []))
  }
  await Promise.all(chunk(commits, COMMIT_BATCH).map(read))
  return byOid
}

/** The most explanatory human review comment on one of the touched files. */
function reviewQuote(threads, files) {
  let best = null
  for (const thread of threads ?? []) {
    if (!files.has(thread?.path)) continue
    for (const c of thread.comments?.nodes ?? []) {
      if (!c?.body || !c.author || c.author.__typename === "Bot" || /\[bot\]$/i.test(c.author.login)) continue
      if (/```suggestion/.test(c.body) || isReviewReply(c.body)) continue
      const reasons = reasonCount(c.body)
      const text = reasons ? bestExcerpt(c.body, 220) : null
      if (text && !isReviewReply(text) && (!best || reasons > best.reasons)) best = { text, author: c.author.login, url: c.url, reasons }
    }
  }
  return best && { text: best.text, author: best.author, url: best.url }
}

/**
 * The backstory of the code a pull request changes: which earlier pull requests wrote those lines and what they said.
 * Uses only what GitHub already holds. Nothing is sent anywhere else and no model is involved.
 */
export async function getBackstory(client, { owner, repo, number, maxPrs = 4, publicOnly = false }) {
  const repoPath = `/repos/${enc(owner)}/${enc(repo)}`
  const pr = await client.rest("GET", `${repoPath}/pulls/${number}`)
  const fullName = pr.base.repo.full_name
  // For servers whose token can also read private repositories: look exactly like a missing one.
  if (publicOnly && pr.base.repo.private !== false) throw new GitHubError(404, "Not Found")
  const files = await changedFiles(client, repoPath, number)
  const result = { repo: fullName, number, title: pr.title, url: pr.html_url, isPrivate: Boolean(pr.base.repo.private), files: files.length, stories: [], others: [], trail: [] }
  if (!files.length) return result

  // Patches are made against the merge base, so blame must be read there for the line numbers to match.
  const compare = await client.rest("GET", `${repoPath}/compare/${pr.base.sha}...${pr.head.sha}?per_page=1`)
  const commits = await blameCommits(client, owner, repo, compare.merge_base_commit.sha, files)
  const nodes = await pullRequestsFor(client, owner, repo, commits)

  const pulls = new Map()
  for (const commit of commits) {
    const source = nodes
      .get(commit.oid)
      .filter((p) => p?.merged && p.number !== number && p.baseRepository?.nameWithOwner?.toLowerCase() === fullName.toLowerCase())
      .sort((a, b) => a.mergedAt.localeCompare(b.mergedAt))[0]
    if (!source) continue
    const entry = pulls.get(source.number) ?? { source, changed: 0, near: 0, files: new Map() }
    entry.changed += commit.changed
    entry.near += commit.near
    for (const [path, n] of commit.files) entry.files.set(path, (entry.files.get(path) ?? 0) + n)
    pulls.set(source.number, entry)
  }

  const candidates = [...pulls.values()].map(({ source, changed, near, files: touched }) => {
    const excerpt = bestExcerpt(source.body)
    const revert = /^revert\b/i.test(source.title)
    const issues = (source.closingIssuesReferences?.nodes ?? [])
      .filter((i) => i && i.repository.nameWithOwner.toLowerCase() === fullName.toLowerCase())
      .map(({ number: n, title, url }) => ({ number: n, title, url }))
    const review = reviewQuote(source.reviewThreads?.nodes, touched)
    const noise = (isNoiseTitle(source.title) && !revert) || /^(dependabot|renovate)\b/i.test(source.author?.login ?? "")
    const context = (excerpt ? 2 + Math.min(reasonCount(excerpt), 3) : 0) + issues.length * 2 + (review ? 3 : 0) + (revert ? 6 : 0)
    return {
      number: source.number,
      title: source.title,
      url: source.url,
      author: source.author?.login ?? null,
      mergedAt: source.mergedAt,
      lines: changed + near,
      changedLines: changed,
      files: [...touched].sort((a, b) => b[1] - a[1]).map(([path]) => path),
      excerpt,
      issues,
      review,
      revert,
      trail: outsideTrail(source.body),
      explains: context > 0 && !noise,
      score: Math.min(changed * 2 + near, 20) / 2 + context,
    }
  })
  candidates.sort((a, b) => b.score - a.score || b.number - a.number)
  // Stacked pull requests often share one description: quote it once.
  const quoted = new Set()
  const repeats = (c) => {
    const key = c.excerpt?.slice(0, 60)
    if (!key || !quoted.has(key)) return void (key && quoted.add(key))
    return true
  }
  result.stories = candidates.filter((c) => c.explains && !repeats(c)).slice(0, maxPrs)
  const shown = new Set(result.stories.map((s) => s.number))
  result.others = candidates.filter((c) => !shown.has(c.number)).map(({ number: n, title, url }) => ({ number: n, title, url }))
  const trail = new Map()
  for (const story of result.stories) for (const t of story.trail) trail.set(t.url, { ...t, from: story.number })
  result.trail = [...trail.values()]
  return result
}
