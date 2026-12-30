import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

const ENTRY = new URL("../src/index.mjs", import.meta.url).pathname
const PULL = { number: 5, title: "Retry uploads", url: "https://github.com/o/r/pull/5", body: "We retry twice because the upstream drops the first connection after a deploy.", merged: true, mergedAt: "2026-01-02T00:00:00Z", author: { login: "ann" }, baseRepository: { nameWithOwner: "o/r" }, closingIssuesReferences: { nodes: [] }, reviewThreads: { nodes: [] } }

/** Runs the real action against a local stand-in for GitHub and returns what it wrote. */
async function runAction({ comments = [], pulls = [PULL], writeStatus = 200, title = "Change b", login = "zoe", env = {} } = {}) {
  const writes = []
  const server = createServer((req, res) => {
    let raw = ""
    req.on("data", (d) => (raw += d)).on("end", () => {
      const body = raw ? JSON.parse(raw) : null
      const reply = (status, json) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(json))
      if (req.url === "/graphql") {
        if (body.query.includes("blame")) return reply(200, { data: { repository: { object: { f0: { ranges: [{ startingLine: 2, endingLine: 2, commit: { oid: "c2" } }] } } } } })
        return reply(200, { data: { repository: { c0: { associatedPullRequests: { nodes: pulls } } } } })
      }
      if (req.method !== "GET") {
        writes.push({ method: req.method, url: req.url, body: body?.body, auth: req.headers.authorization })
        return reply(writeStatus, { message: "Resource not accessible by integration" })
      }
      if (req.url.includes("/files")) return reply(200, [{ filename: "a.js", status: "modified", patch: "@@ -1,3 +1,3 @@\n a\n-b\n+B\n c" }])
      if (req.url.includes("/compare/")) return reply(200, { merge_base_commit: { sha: "base" } })
      if (req.url.includes("/comments")) return reply(200, comments)
      reply(200, { title, html_url: "https://github.com/o/r/pull/9", base: { sha: "b", repo: { full_name: "o/r", private: true } }, head: { sha: "h" } })
    })
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const dir = mkdtempSync(join(tmpdir(), "pr-backstory-"))
  writeFileSync(join(dir, "event.json"), JSON.stringify({ pull_request: { number: 9, title, user: { login } } }))
  writeFileSync(join(dir, "summary.md"), "")
  const child = spawn(process.execPath, [ENTRY], {
    env: { PATH: process.env.PATH, GITHUB_EVENT_PATH: join(dir, "event.json"), GITHUB_STEP_SUMMARY: join(dir, "summary.md"), GITHUB_REPOSITORY: "o/r", GITHUB_API_URL: base, GITHUB_GRAPHQL_URL: `${base}/graphql`, INPUT_TOKEN: "t", ...env },
  })
  let out = ""
  child.stdout.on("data", (d) => (out += d))
  child.stderr.on("data", (d) => (out += d))
  const code = await new Promise((resolve) => child.on("close", resolve))
  server.close()
  return { code, out, writes, summary: readFileSync(join(dir, "summary.md"), "utf8") }
}

const own = { id: 77, user: { type: "Bot" }, body: "<!-- pr-backstory -->\nold" }

test("posts one comment, with the token it was given", async () => {
  const { code, writes, summary } = await runAction()
  assert.equal(code, 0)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].method, "POST")
  assert.equal(writes[0].url, "/repos/o/r/issues/9/comments")
  assert.equal(writes[0].auth, "Bearer t")
  assert.match(writes[0].body, /We retry twice because/)
  assert.match(summary, /We retry twice because/)
})

test("updates its own comment instead of adding another", async () => {
  const { writes } = await runAction({ comments: [{ id: 1, user: { type: "User" }, body: own.body }, own] })
  assert.deepEqual(writes.map((w) => `${w.method} ${w.url}`), ["PATCH /repos/o/r/issues/comments/77"])
})

test("removes its comment when there is nothing left to say", async () => {
  const { writes } = await runAction({ comments: [own], pulls: [] })
  assert.deepEqual(writes.map((w) => `${w.method} ${w.url}`), ["DELETE /repos/o/r/issues/comments/77"])
})

test("a read-only token falls back to the job summary and still passes", async () => {
  const { code, out, summary } = await runAction({ writeStatus: 403 })
  assert.equal(code, 0)
  assert.match(out, /::notice.*job summary/)
  assert.match(summary, /We retry twice because/)
})

test("a GitHub outage never fails the job", async () => {
  const { code, out } = await runAction({ writeStatus: 500 })
  assert.equal(code, 0)
  assert.match(out, /::warning/)
})

test("skips dependency bots and release pull requests, and can stay out of the conversation", async () => {
  assert.equal((await runAction({ login: "dependabot[bot]" })).writes.length, 0)
  assert.equal((await runAction({ title: "Release 1.2.0" })).writes.length, 0)
  const quiet = await runAction({ env: { INPUT_COMMENT: "false" } })
  assert.equal(quiet.writes.length, 0)
  assert.match(quiet.summary, /We retry twice because/)
})
