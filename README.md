# Google Search Console MCP

MCP server that connects Google Search Console to AI assistants: query SEO data,
inspect URLs, audit indexing and manage sitemaps through natural language.

Runs on Node 22.18 or newer. No Python, no build step for users — `npx` fetches
it.

## Install

```json
{
  "mcpServers": {
    "google-search-console-mcp": {
      "command": "npx",
      "args": ["-y", "@rozsazoltan/google-search-console-mcp@latest"]
    }
  }
}
```

Or run it directly:

```bash
npx -y @rozsazoltan/google-search-console-mcp@latest
```

## Authentication

Two modes, tried in order.

**OAuth (default)** — create an OAuth client (type: Desktop app) in the Google
Cloud Console, download `client_secrets.json`, and point the server at it:

```bash
GSC_OAUTH_CLIENT_SECRETS_FILE=/absolute/path/client_secrets.json npx -y @rozsazoltan/google-search-console-mcp@latest
```

On first use a browser window opens. The token is stored in the user config
directory (`%LOCALAPPDATA%\mcp-gsc` on Windows, `~/Library/Application Support/mcp-gsc`
on macOS, `~/.config/mcp-gsc` on Linux) and refreshes automatically.

**Headless** — for hosts without a browser, or a container:

```bash
GSC_OAUTH_MODE=headless GSC_OAUTH_CLIENT_SECRETS_FILE=/abs/client_secrets.json npx -y @rozsazoltan/google-search-console-mcp@latest
```

Call `start_oauth` to get an authorization URL, open it anywhere, then call
`complete_oauth` with the code (or the whole redirect URL) copied from the
browser. Google no longer supports the OOB copy/paste redirect, so the browser
lands on a `localhost` page that fails to load while the code stays in the
address bar.

**Service account** — set `GSC_CREDENTIALS_PATH` to the key file, or inline it
with `GSC_CREDENTIALS` (raw JSON, recommended for hosts that substitute file
contents):

```json
"env": {
  "GSC_CREDENTIALS": "{file:~/Documents/service-account.json}"
}
```

## Remote / HTTP

By default the server talks stdio. To host it, switch to Streamable HTTP:

```bash
MCP_TRANSPORT=http MCP_HOST=127.0.0.1 MCP_PORT=3001 npx -y @rozsazoltan/google-search-console-mcp@latest
```

The endpoint is `http://127.0.0.1:3001/mcp`. Each request is independent
(stateless), so no session ID is required.

Binding anything other than loopback requires `MCP_AUTH_TOKEN`; the server
refuses to start otherwise, because the port carries your Search Console data:

```bash
MCP_TRANSPORT=http MCP_HOST=0.0.0.0 MCP_PORT=3001 MCP_AUTH_TOKEN=$(openssl rand -hex 32) \
  npx -y @rozsazoltan/google-search-console-mcp@latest
```

Clients then send `Authorization: Bearer <token>`. `MCP_TRANSPORT=sse` is
accepted as a legacy alias and serves Streamable HTTP, since SSE itself is
deprecated in the MCP spec.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `MCP_TRANSPORT` | `stdio` | `http` serves Streamable HTTP at `/mcp` |
| `MCP_HOST` | `127.0.0.1` | Bind address for `MCP_TRANSPORT=http` |
| `MCP_PORT` | `3001` | Port for `MCP_TRANSPORT=http` |
| `MCP_AUTH_TOKEN` | — | Bearer token; required for non-loopback binds |
| `GSC_OAUTH_CLIENT_SECRETS_FILE` | `client_secrets.json` next to the script | OAuth client secrets path |
| `GSC_OAUTH_CLIENT_SECRETS` | — | OAuth client secrets as raw JSON |
| `GSC_OAUTH_MODE` | `local` | `headless` = no browser; use `start_oauth` / `complete_oauth` |
| `GSC_CREDENTIALS_PATH` | — | Service account key path |
| `GSC_CREDENTIALS` | — | Service account key as raw JSON; wins over the path |
| `GSC_SKIP_OAUTH` | `false` | Skip OAuth and use the service account only |
| `GSC_DATA_STATE` | `all` | `all` matches the GSC dashboard; `final` is confirmed data only (2–3 day lag) |
| `GSC_ALLOW_DESTRUCTIVE` | `false` | Enable `add_site`, `delete_site`, `delete_sitemap` |
| `GSC_CONFIG_DIR` | platform config dir | Override where `token.json` is stored |

## Tools

| Tool | What it does |
|---|---|
| `get_capabilities` | List tools and auth status (start here) |
| `list_properties` | All properties with permission levels |
| `get_site_details` | Verification and ownership details |
| `get_search_analytics` | Top queries/pages with clicks, impressions, CTR, position |
| `get_performance_overview` | Totals plus a daily trend |
| `get_advanced_search_analytics` | Filters, sorting and pagination up to 25 000 rows |
| `get_search_by_page_query` | Queries driving traffic to one page |
| `compare_search_periods` | Two periods side by side, with deltas |
| `inspect_url_enhanced` | Index status, canonical, rich results |
| `batch_url_inspection` | Up to 10 URLs at once |
| `check_indexing_issues` | Indexing problems grouped by category |
| `get_sitemaps`, `list_sitemaps_enhanced` | Sitemaps with status, errors and warnings |
| `get_sitemap_details` | One sitemap in detail |
| `submit_sitemap` | Submit or resubmit a sitemap |
| `delete_sitemap`, `manage_sitemaps` | Delete (destructive) or dispatch by action |
| `add_site`, `delete_site` | Property management (destructive) |
| `reauthenticate`, `start_oauth`, `complete_oauth` | Authentication flows |

## Development

```bash
pnpm install
pnpm build
pnpm test
```

## Release

Actions → *Release* → *Run workflow*, then pick `patch`, `minor` or `major`. The
run bumps the version, runs the checks, pushes the commit and the tag to
`master`, and dispatches a second run that uploads the package to npm as a
staged release. Approve it at
[npm staged packages](https://www.npmjs.com/settings/rozsazoltan/staged-packages);
until you do, the version stays unpublished.

`current` stages the version already committed on `master`, which is the retry
path when the stage run failed after the tag was pushed.

Authentication uses npm trusted publishing (OIDC), so the repository holds no
npm token. The very first version has to be published by hand, because npm only
lets you trust this repository once the package exists; after that the workflow
does the rest. The version arithmetic and the preflight guards live in
`scripts/release.mjs`.

## Acknowledgements

This project builds on [mcp-gsc](https://github.com/AminForou/mcp-gsc) by Amin
Foroutan, distributed under the MIT license. Thanks to its author and
contributors, and to the Model Context Protocol and Search Console communities.
