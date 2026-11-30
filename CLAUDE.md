# CLAUDE.md

Context for AI coding assistants (Claude, Cursor, Copilot, etc.) working in this repo.

## What this is

MCP server that connects Google Search Console to AI assistants.
TypeScript, official MCP SDK (`@modelcontextprotocol/sdk`), official Google
client (`@googleapis/searchconsole`). Distributed through npm, run with `npx`.

- `src/index.ts` — entry point; picks stdio or HTTP from `MCP_TRANSPORT`
- `src/http.ts` — stateless Streamable HTTP endpoint (one server per request)
- `src/server.ts` — registers every tool
- `src/config.ts` — environment parsing and paths
- `src/auth.ts` — service account, browser OAuth, headless OAuth, token store
- `src/errors.ts` — HTTP error to message mapping
- `src/tools/*.ts` — one file per area: properties, analytics, inspection, sitemaps

## Running locally

```bash
pnpm install
pnpm build
node dist/index.js
```

## Auth

Two modes, tried in order:

1. **OAuth (default):** `client_secrets.json` (desktop OAuth client) next to the
   source, or `GSC_OAUTH_CLIENT_SECRETS_FILE`. Local mode opens a browser with a
   loopback listener; `GSC_OAUTH_MODE=headless` exposes `start_oauth` /
   `complete_oauth` with PKCE S256 and a pasted redirect URL. Token stored in the
   platform config dir as `token.json`, refreshed automatically.
2. **Service account:** `GSC_CREDENTIALS_PATH`, or `GSC_CREDENTIALS` with raw JSON
   (wins over the path).

Set `GSC_SKIP_OAUTH=true` to force service account mode.

## Key environment variables

| Variable | Default | Description |
|---|---|---|
| `GSC_OAUTH_MODE` | `local` | `headless` = no browser; use `start_oauth` / `complete_oauth` |
| `GSC_DATA_STATE` | `all` | `all` = matches GSC dashboard; `final` = confirmed data only (2–3 day lag) |
| `GSC_ALLOW_DESTRUCTIVE` | `false` | Set `true` to enable `add_site`, `delete_site`, `delete_sitemap` |
| `GSC_CREDENTIALS_PATH` | — | Service account key file |
| `GSC_CREDENTIALS` | — | Raw service account JSON key; takes precedence over the path |
| `GSC_OAUTH_CLIENT_SECRETS_FILE` | `client_secrets.json` | Path to OAuth client secrets |
| `GSC_OAUTH_CLIENT_SECRETS` | — | OAuth client secrets as raw JSON |
| `GSC_SKIP_OAUTH` | `false` | Skip OAuth and use the service account only |
| `GSC_CONFIG_DIR` | platform config dir | Where `token.json` lives |
| `MCP_TRANSPORT` | `stdio` | `http` serves Streamable HTTP at `POST /mcp`, stateless |
| `MCP_HOST` | `127.0.0.1` | Bind address; non-loopback requires `MCP_AUTH_TOKEN` |
| `MCP_PORT` | `3001` | HTTP port |
| `MCP_AUTH_TOKEN` | — | Bearer token checked on every HTTP request |

## Adding a new tool

1. Add `server.registerTool(name, { title, description, inputSchema }, handler)`
   in the matching `src/tools/*.ts` file
2. Use `await getGscService()` for auth — it handles OAuth and service accounts
3. Call the API directly (`await service.searchanalytics.query(...)`); the client
   is async, so no thread offloading is needed
4. Return `text(JSON.stringify(result))` so the model gets structured data
5. On failure return a plain string via `text(...)`, and use `siteNotFoundError` /
   `toApiError` from `src/errors.ts` for 404s and HTTP status mapping

```ts
server.registerTool(
  "my_new_tool",
  {
    title: "My tool",
    description: "One-line description shown to the AI as the tool's purpose.",
    inputSchema: { site_url: z.string().describe("Exact GSC property URL") },
  },
  async ({ site_url }) => {
    try {
      const service = await getGscService();
      const { data } = await service.sites.get({ siteUrl: site_url });
      return text(JSON.stringify(data));
    } catch (error) {
      if (toApiError(error).status === 404) return text(siteNotFoundError(site_url));
      return text(`Error: ${(error as Error).message}`);
    }
  },
);
```

## Running tests

```bash
pnpm test
```

Tests run against the compiled `dist/` output with `node --test`. No credentials
needed — they cover pure helpers (code extraction, error mapping, result shaping).

## Release

Trigger `.github/workflows/release.yml` from the Actions tab and pick `patch`,
`minor` or `major`. It hands the work to two commands in `scripts/release.mjs`:
`prepare` (guards, bump, GITHUB_OUTPUT) and `stage` (tag checks). The version
bump also updates both plugin manifests. The package ships `dist/` only; `bin`
points at `dist/index.js`.

Releases go through `npm stage publish`, so the version waits for approval on
npmjs.com. npm authentication is OIDC trusted publishing — do not add an
`NPM_TOKEN` secret. The first version is published by hand: npm only offers the
trusted-publisher setting for a package that already exists.
