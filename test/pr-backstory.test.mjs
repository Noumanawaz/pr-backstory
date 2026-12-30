import assert from "node:assert/strict"
import { test } from "node:test"

import { getBackstory } from "../src/backstory.mjs"
import { isSkippedPath, touchedLines } from "../src/diff.mjs"
import { MARKER, renderComment } from "../src/render.mjs"
import { bestExcerpt, inert, isNoiseTitle, isReviewReply, outsideTrail } from "../src/text.mjs"

const sorted = (set) => [...set].sort((a, b) => a - b)

test("finds removed lines, and the line before a pure insertion", () => {
  const patch = "@@ -10,5 +10,6 @@ fn\n a\n-b\n+B\n c\n+new\n d\n e\n@@ -40,2 +41,1 @@\n-x\n y"
  const { changed, near } = touchedLines(patch)
  assert.deepEqual(sorted(changed), [11, 40])
  assert.deepEqual(sorted(near), [12])
})

test("handles insertions at the start of a file, zero-length hunks and the no-newline marker", () => {
  assert.deepEqual(sorted(touchedLines("@@ -1,2 +1,3 @@\n+first\n a\n b").near), [])
  assert.deepEqual(sorted(touchedLines("@@ -5,0 +6,2 @@\n+x\n+y").near), [5])
  const end = touchedLines("@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+c")
  assert.deepEqual(sorted(end.changed), [2])
  assert.deepEqual(sorted(end.near), [])
  assert.deepEqual(touchedLines(undefined), { changed: new Set(), near: new Set() })
})

test("skips lockfiles, generated files and vendored code", () => {
  for (const path of ["package-lock.json", "a/b/yarn.lock", "vendor/x.go", "ui/dist/app.js", "a.min.js", "CHANGELOG.md", "x/__snapshots__/a.snap"]) assert.ok(isSkippedPath(path), path)
  for (const path of ["src/lock.ts", "lib/distance.ts", "docs/history-of-x.md", "builder/main.go"]) assert.ok(!isSkippedPath(path), path)
})

test("quotes the paragraph that gives a reason, not the template around it", () => {
  const body = `<!-- Please read the contributing guide -->
## Summary

Adds a helper to the export dialog for the new button we want.

We clamp padding to the fitted size because a padding of 0 cut half-strokes at the edge and broke library thumbnails.

- [x] I have run the tests because they are needed
## Summary by CodeRabbit
This broke because the bot says so and it prevents crashes caused by regressions.`
  assert.match(bestExcerpt(body), /^We clamp padding to the fitted size because/)
  assert.equal(bestExcerpt("Fixes #12"), null)
  assert.equal(bestExcerpt("Stacked on #12998: this PR's base is that branch, so the diff shows this change only."), null)
  assert.equal(bestExcerpt(null), null)
  assert.equal(
    bestExcerpt("1. Compiles the parser with the cc crate and no dependencies\n2. Drops the old parser because it leaked a handle per request\n3. Adds a flag for the new binding everywhere"),
    "Drops the old parser because it leaked a handle per request",
    "one numbered item, not the whole list run together"
  )
})

test("prefers a reason over a test report, a template prompt or a reply", () => {
  const report = "The regression tests fail on the original code because of the crash. The suite passed with 415 passed and no failures."
  assert.match(bestExcerpt(`${report}\n\nWe keep the gesture idle timer since Safari ends pinches late.`), /^We keep the gesture/)
  assert.equal(bestExcerpt("Please include a summary of the changes and the related issue, since it is needed."), null)
  for (const reply of ["Good catch, fixed in 3a17e82a4. It crashed.", "Fixed in `ade77e12`, because the panel broke", "`review-outcome: fixed` in x", "Moved it, addressed in 24d8549 because it leaked"]) assert.ok(isReviewReply(reply), reply)
  for (const reason of ["This breaks callers that capture a SendYielder", "Donefiles are read twice because of the cache"]) assert.ok(!isReviewReply(reason), reason)
})

test("cuts long quotes at a sentence or word", () => {
  const long = `This keeps the lock because two workers raced. ${"Another sentence follows here with words. ".repeat(20)}`
  assert.ok(bestExcerpt(long).length <= 320)
  assert.match(bestExcerpt(long), /\.$/)
})

test("quoted text can't notify people, link issues or render markup", () => {
  const out = inert("ping @octocat about #42 <img src=x onerror=1> [x](javascript:1) GH-9 github.com/a/b/issues/3 **b** `c`")
  assert.doesNotMatch(out, /@octocat|#42|<img|[^\\]\]\(javascript|GH-9|github\.com\/|\*\*b|`/)
})

test("recognizes titles that never explain anything", () => {
  for (const t of ["chore: bump eslint from 8 to 9", "Bump lodash", "style: run prettier", "v1.2.3", "chore(deps): update dependency x", "chore: merge main into v5", "Release 7.6.0-rc.1"]) assert.ok(isNoiseTitle(t), t)
  for (const t of ["fix: stop the queue jamming", "Reformatting dates in exports", "feat: release locks early"]) assert.ok(!isNoiseTitle(t), t)
})

test("finds where the discussion left GitHub", () => {
  const trail = outsideTrail("See https://acme.atlassian.net/browse/PAY-12 and https://acme.slack.com/archives/C1/p2. UTF-8 is not a ticket. <!-- https://acme.atlassian.net/browse/NO-1 -->")
  assert.deepEqual(trail.map((t) => t.label), ["PAY-12", "a Slack thread"])
})

/** A fake GitHub holding one pull request (#9) that rewrites line 2 of a.js, last written by #5. */
function fakeClient({ body = "We retry twice because the upstream drops the first connection after a deploy.", title = "Retry uploads", pulls } = {}) {
  const pull = { number: 5, title, url: "https://github.com/o/r/pull/5", body, merged: true, mergedAt: "2026-01-02T00:00:00Z", author: { login: "ann" }, baseRepository: { nameWithOwner: "o/r" }, closingIssuesReferences: { nodes: [null, { number: 3, title: "Uploads fail", url: "https://github.com/o/r/issues/3", repository: { nameWithOwner: "o/r" } }, { number: 8, title: "secret", url: "https://github.com/o/private/issues/8", repository: { nameWithOwner: "o/private" } }] }, reviewThreads: { nodes: [{ path: "a.js", comments: { nodes: [{ body: "This needs to stay at two because three doubled the load on the database.", url: "https://github.com/o/r/pull/5#r1", author: { login: "bob", __typename: "User" } }] } }] } }
  const calls = []
  return {
    calls,
    async rest(method, path) {
      calls.push(`${method} ${path}`)
      if (path.includes("/files")) return [{ filename: "a.js", status: "modified", patch: "@@ -1,3 +1,3 @@\n a\n-b\n+B\n c" }, { filename: "new.js", status: "added", patch: "@@ -0,0 +1 @@\n+x" }]
      if (path.includes("/compare/")) return { merge_base_commit: { sha: "base" } }
      return { title: "Change b", html_url: "https://github.com/o/r/pull/9", base: { sha: "b", repo: { full_name: "o/r", private: false } }, head: { sha: "h" } }
    },
    async graphql(query, variables) {
      if (query.includes("blame")) {
        assert.equal(variables.oid, "base")
        return { repository: { object: { f0: { ranges: [{ startingLine: 1, endingLine: 1, commit: { oid: "c1" } }, { startingLine: 2, endingLine: 2, commit: { oid: "c2" } }] } } } }
      }
      return { repository: { c0: { associatedPullRequests: { nodes: pulls ?? [pull] } } } }
    },
  }
}

test("builds the backstory from the pull request that wrote the changed line", async () => {
  const backstory = await getBackstory(fakeClient(), { owner: "o", repo: "r", number: 9 })
  assert.equal(backstory.stories.length, 1)
  const [s] = backstory.stories
  assert.equal(s.number, 5)
  assert.equal(s.lines, 1)
  assert.deepEqual(s.issues.map((i) => i.number), [3], "issues in other repositories are left out")
  const comment = renderComment(backstory)
  assert.ok(comment.startsWith(MARKER))
  assert.match(comment, /We retry twice because/)
  assert.match(comment, /In review, bob/)
  assert.doesNotMatch(comment, /private/)
  assert.doesNotMatch(comment, /https:\/\/github\.com\/o\/r/, "links must not create events on old pull requests")
  assert.doesNotMatch(renderComment(backstory, { footer: false }), /knowwhyy/i)
})

test("a public-only server never reads a private pull request", async () => {
  const client = fakeClient()
  const rest = client.rest
  client.rest = async (...args) => {
    const json = await rest(...args)
    if (json.base) json.base.repo.private = true
    return json
  }
  await assert.rejects(getBackstory(client, { owner: "o", repo: "r", number: 9, publicOnly: true }), { status: 404 })
  assert.equal(client.calls.length, 1, "nothing is read after the visibility check")
})

test("quotes a description shared by stacked pull requests once", async () => {
  const client = fakeClient()
  const graphql = client.graphql
  client.graphql = async (query, variables) => {
    const data = await graphql(query, variables)
    if (query.includes("blame")) data.repository.object.f0.ranges.push({ startingLine: 2, endingLine: 2, commit: { oid: "c3" } })
    else data.repository.c1 = { associatedPullRequests: { nodes: [{ ...data.repository.c0.associatedPullRequests.nodes[0], number: 6, url: "https://github.com/o/r/pull/6" }] } }
    return data
  }
  const backstory = await getBackstory(client, { owner: "o", repo: "r", number: 9 })
  assert.equal(backstory.stories.length, 1)
  assert.equal(backstory.others.length, 1)
})

test("warns when the code came from a revert", async () => {
  const comment = renderComment(await getBackstory(fakeClient({ title: 'Revert "Retry three times"', body: "" }), { owner: "o", repo: "r", number: 9 }))
  assert.match(comment, /come from a \*\*revert\*\*/)
})

test("stays silent when history explains nothing", async () => {
  for (const pulls of [[], [{ number: 9, merged: true, mergedAt: "2026-01-01", baseRepository: { nameWithOwner: "o/r" } }]]) {
    assert.equal(renderComment(await getBackstory(fakeClient({ pulls }), { owner: "o", repo: "r", number: 9 })), null)
  }
})

test("retries reads once, and never repeats a write", async () => {
  const { createClient } = await import("../src/github.mjs")
  let calls = 0
  const flaky = async () => {
    if (++calls === 1) throw new TypeError("fetch failed")
    return new Response('{"ok":true}')
  }
  assert.deepEqual(await createClient({ token: "t", fetchImpl: flaky }).rest("GET", "/x"), { ok: true })
  assert.equal(calls, 2)
  calls = 0
  await assert.rejects(createClient({ token: "t", fetchImpl: flaky }).rest("POST", "/x", {}))
  assert.equal(calls, 1)
})

test("reads every way people write a pull request", async () => {
  const { parseTarget } = await import("../src/target.mjs")
  const want = { owner: "a-b", repo: "c.d", number: 12 }
  for (const text of ["a-b/c.d#12", "a-b/c.d 12", "https://github.com/a-b/c.d/pull/12", "https://github.com/a-b/c.d/pull/12/files#diff-1", "github.com/a-b/c.d/pull/12"]) assert.deepEqual(parseTarget(text), want, text)
  for (const text of ["", "a-b/c.d", "https://evil.test/a/b/pull/1", "a/b/pull/x", "https://github.com/a/../pull/1"]) assert.equal(parseTarget(text), null, text)
})
