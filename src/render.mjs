import { inert } from "./text.mjs"

export const MARKER = "<!-- pr-backstory -->"

/** redirect.github.com links work the same but don't add a "mentioned this" event to old pull requests. */
const quiet = (url) => url.replace(/^https:\/\/github\.com\//, "https://redirect.github.com/")
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`
const month = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })
const code = (path) => `\`${path.replace(/`/g, "")}\``

function fileList(files) {
  const shown = files.slice(0, 2).map(code).join(", ")
  return files.length > 2 ? `${shown} and ${files.length - 2} more` : shown
}

function story(s) {
  const lines = [`**[#${s.number} ${inert(s.title)}](${quiet(s.url)})**`]
  const by = s.author ? ` by ${inert(s.author)}` : ""
  lines.push(`Merged ${month(s.mergedAt)}${by} · wrote ${plural(s.lines, "line")} ${s.changedLines ? "you're changing" : "next to your change"} in ${fileList(s.files)}`)
  if (s.revert) lines.push("", "⚠️ These lines come from a **revert**. Check what went wrong last time before changing them again.")
  if (s.excerpt) lines.push("", `> ${inert(s.excerpt)}`)
  if (s.review) lines.push("", `In review, ${inert(s.review.author)} [wrote](${quiet(s.review.url)}): “${inert(s.review.text)}”`)
  if (s.issues.length) lines.push("", `Closed ${s.issues.slice(0, 2).map((i) => `[#${i.number} ${inert(i.title)}](${quiet(i.url)})`).join(", ")}`)
  return lines.join("\n")
}

/** The comment body, or null when the history has nothing useful to say. A quiet bot beats a noisy one. */
export function renderComment(backstory, { footer = true } = {}) {
  if (!backstory.stories.length) return null
  const out = [MARKER, "### Why this code is the way it is", "", `Earlier pull requests that wrote the code you're changing, in their authors' own words.`, ""]
  out.push(backstory.stories.map(story).join("\n\n---\n\n"))
  if (backstory.others.length) {
    const shown = backstory.others.slice(0, 6).map((o) => `[#${o.number}](${quiet(o.url)})`).join(", ")
    const more = backstory.others.length > 6 ? ` and ${backstory.others.length - 6} more` : ""
    out.push("", `<sub>Also touched by ${shown}${more}.</sub>`)
  }
  if (backstory.trail.length) {
    const links = backstory.trail.slice(0, 5).map((t) => `[${inert(t.label)}](${t.url.replace(/[()]/g, encodeURIComponent)})`)
    out.push("", `**The discussion continued outside GitHub:** ${links.join(", ")}`)
  }
  if (footer) {
    out.push("", `<sub>[PR Backstory](https://github.com/Noumanawaz/pr-backstory) is free and open source, from [KnowWhyy](https://knowwhyy.com/pr-backstory?utm_source=pr-backstory&utm_medium=comment), which answers “why” across GitHub, Slack, Jira, Notion, Confluence and Google Drive.</sub>`)
  }
  return out.join("\n")
}
