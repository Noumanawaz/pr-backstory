import { appendFileSync, readFileSync } from "node:fs"

import { getBackstory } from "./backstory.mjs"
import { createClient } from "./github.mjs"
import { MARKER, renderComment } from "./render.mjs"
import { isNoiseTitle } from "./text.mjs"

const input = (name, fallback = "") => (process.env[`INPUT_${name.toUpperCase()}`] ?? "").trim() || fallback
const oneLine = (value) => String(value).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")
const notice = (message) => console.log(`::notice title=PR Backstory::${oneLine(message)}`)
const warning = (message) => console.log(`::warning title=PR Backstory::${oneLine(message)}`)

async function findOwnComment(client, repoPath, number) {
  for (let page = 1; page <= 10; page++) {
    const batch = await client.rest("GET", `${repoPath}/issues/${number}/comments?per_page=100&page=${page}`)
    // Only a bot's comment: a person quoting the marker must never have their comment overwritten.
    const own = batch.find((c) => c.user?.type === "Bot" && c.body?.startsWith(MARKER))
    if (own) return own
    if (batch.length < 100) return null
  }
  return null
}

export async function run() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"))
  const pr = event.pull_request
  if (!pr) return notice("Nothing to do: this event has no pull request. Run PR Backstory on pull_request.")
  if (/^(dependabot|renovate)\b/i.test(pr.user?.login ?? "")) return notice("Skipped: dependency updates have no backstory.")
  if (isNoiseTitle(pr.title)) return notice("Skipped: this looks like a release, merge or formatting pull request.")

  const [owner, repo] = process.env.GITHUB_REPOSITORY.split("/")
  const repoPath = `/repos/${owner}/${repo}`
  const client = createClient({ token: input("token"), apiUrl: process.env.GITHUB_API_URL, graphqlUrl: process.env.GITHUB_GRAPHQL_URL })
  const maxPrs = Math.min(Math.max(Number.parseInt(input("max-prs", "4"), 10) || 4, 1), 10)
  const body = renderComment(await getBackstory(client, { owner, repo, number: pr.number, maxPrs }), { footer: input("footer", "true") !== "false" })

  if (body && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${body}\n`)
  if (input("comment", "true") === "false") return
  try {
    const existing = await findOwnComment(client, repoPath, pr.number)
    if (!body) {
      if (existing) await client.rest("DELETE", `${repoPath}/issues/comments/${existing.id}`)
      return notice("No earlier pull request explains this code, so nothing was posted.")
    }
    if (existing) {
      if (existing.body !== body) await client.rest("PATCH", `${repoPath}/issues/comments/${existing.id}`, { body })
    } else await client.rest("POST", `${repoPath}/issues/${pr.number}/comments`, { body })
  } catch (error) {
    if (error.status !== 403) throw error
    notice("This run can't comment (pull requests from forks get a read-only token). The backstory is in the job summary instead.")
  }
}

// Extra context must never block a merge, so problems are reported as warnings and the job still passes.
run().catch((error) => warning(`Couldn't build the backstory: ${error.message}`))
