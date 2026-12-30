#!/usr/bin/env node
import { execFileSync } from "node:child_process"

import { getBackstory } from "./backstory.mjs"
import { createClient } from "./github.mjs"
import { renderComment } from "./render.mjs"
import { parseTarget } from "./target.mjs"

function token() {
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
  } catch {
    return null
  }
}

const json = process.argv.includes("--json")
const target = parseTarget(process.argv.slice(2).filter((a) => !a.startsWith("--")).join(" "))
if (!target) {
  console.error("Usage: pr-backstory <pull request URL | owner/repo#123> [--json]\nPrints what PR Backstory would post. Only reads; never comments.")
  process.exit(2)
}
const auth = token()
if (!auth) {
  console.error("Sign in with `gh auth login`, or set GH_TOKEN. GitHub's blame API needs a token, even for public repositories.")
  process.exit(2)
}
try {
  const backstory = await getBackstory(createClient({ token: auth }), target)
  console.log(json ? JSON.stringify(backstory, null, 2) : (renderComment(backstory) ?? "No earlier pull request explains this code, so nothing would be posted."))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
