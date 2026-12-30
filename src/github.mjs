export class GitHubError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** A minimal GitHub client: REST and GraphQL with one token, nothing else. */
export function createClient({ token, apiUrl = "https://api.github.com", graphqlUrl = "https://api.github.com/graphql", fetchImpl = fetch, timeoutMs = 20_000 }) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "pr-backstory",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
  /** Reads are retried once: GitHub's blame API drops the odd connection. Writes never are, so nothing is posted twice. */
  async function read(url, init) {
    try {
      return await request(url, init)
    } catch (error) {
      if (error instanceof GitHubError && error.status < 500) throw error
      await new Promise((resolve) => setTimeout(resolve, 750))
      return request(url, init)
    }
  }
  async function request(url, init = {}) {
    const response = await fetchImpl(url, { ...init, headers: { ...headers, ...(init.body ? { "Content-Type": "application/json" } : {}) }, signal: AbortSignal.timeout(timeoutMs) })
    const text = await response.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      // Error pages aren't always JSON.
    }
    if (!response.ok) throw new GitHubError(response.status, `GitHub ${response.status}: ${json?.message ?? "request failed"}`)
    return json
  }
  return {
    rest: (method, path, body) => (method === "GET" ? read : request)(`${apiUrl}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }),
    async graphql(query, variables) {
      const json = await read(graphqlUrl, { method: "POST", body: JSON.stringify({ query, variables }) })
      // Partial data is normal: one file or linked issue the token can't read shouldn't hide the rest.
      if (!json?.data) throw new GitHubError(200, `GitHub GraphQL: ${json?.errors?.[0]?.message ?? "no data"}`)
      return json.data
    },
  }
}
