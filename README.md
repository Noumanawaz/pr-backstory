# PR Backstory

**Know why the code was written before you change it.**

A GitHub Action that comments on each pull request with the reasons behind the lines it touches. It finds the earlier pull requests that wrote those lines and quotes what their authors and reviewers said.

This is part of what it finds for [excalidraw/excalidraw#13148](https://redirect.github.com/excalidraw/excalidraw/pull/13148), which reworks the lasso tool:

> ### Why this code is the way it is
>
> **[#12050 perf(editor): stop inverting the interactive canvas via CSS filter in dark mode](https://redirect.github.com/excalidraw/excalidraw/pull/12050)**
> Merged Sep 2026 by dwelle · wrote 9 lines you're changing in `packages/excalidraw/lasso/index.ts`
>
> > Users on Firefox/Zen reported the editor being laggy in dark mode only (light mode and Chrome fine).
>
> Closed [#2346 Significant frame rate drops in dark mode](https://redirect.github.com/excalidraw/excalidraw/issues/2346)

[Try it on any public pull request](https://knowwhyy.com/pr-backstory?utm_source=pr-backstory&utm_medium=readme), without installing anything.

## Install

Save this as `.github/workflows/pr-backstory.yml`:

```yaml
name: PR Backstory
on: pull_request
permissions:
  contents: read
  issues: read
  pull-requests: write
concurrency:
  group: pr-backstory-${{ github.event.number }}
  cancel-in-progress: true # a newer push replaces an unfinished run
jobs:
  backstory:
    runs-on: ubuntu-latest
    steps:
      - uses: Noumanawaz/pr-backstory@v1
```

There's no account, key or configuration.

## What it shows

- The merged pull requests that last wrote the lines you're changing, and the paragraph that best explains each one
- A review comment on the same file, when it gives a reason
- The issues those pull requests closed
- A warning when the code came from a **revert**
- Links to Jira, Slack, Notion, Confluence, Linear or Google Docs where the discussion carried on

It posts one comment and keeps it up to date. If the history explains nothing, it posts nothing.

## Safe to add

- **Nothing leaves GitHub.** The Action only talks to GitHub's API, with the token GitHub gives the workflow. There is no telemetry.
- **No AI.** Every quote is text a person wrote, with a link to it.
- **It never runs the pull request's code.** It doesn't check out the repository.
- **It never blocks a merge.** If something goes wrong, it logs a warning and the job passes.
- **It's quiet.** Quoted names don't notify anyone, and links don't add "mentioned this" events to old pull requests.
- **No dependencies.** The whole Action is a few short files in [`src`](src).

## Options

| Input | Default | |
|---|---|---|
| `max-prs` | `4` | How many earlier pull requests to quote (1 to 10) |
| `comment` | `true` | `false` writes to the job summary only |
| `footer` | `true` | `false` hides the line saying where the comment came from |
| `token` | the workflow's token | Only needed for unusual setups |

## Limits

- It works best where pull requests have descriptions. Commits pushed straight to the main branch have no pull request to quote.
- Pull requests from forks get a read-only token, so the backstory goes to the job summary instead of a comment.
- It reads the 20 most-changed files, and skips lockfiles, generated files and new files.
- Dependabot, Renovate, release and merge pull requests are skipped.

## Run it locally

Print the comment for any pull request you can read. This never posts anything:

```sh
npx github:Noumanawaz/pr-backstory excalidraw/excalidraw#13148
```

It uses your `gh` login, or `GH_TOKEN`.

## Who makes this

[KnowWhyy](https://knowwhyy.com?utm_source=pr-backstory&utm_medium=readme) answers "why" questions across GitHub, Slack, Jira, Notion, Confluence and Google Drive, with a link to each source. PR Backstory is the part that needs only GitHub, and it's free under the MIT license.

Found a pull request where it quotes the wrong thing? [Open an issue](https://github.com/Noumanawaz/pr-backstory/issues) with the link.
