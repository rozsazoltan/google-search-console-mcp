# Google Search Console MCP

Connect AI clients to Google Search Console. Query search performance, inspect
URLs, check indexing issues, and manage sitemaps with natural language.

Requires Node.js 22.18 or newer. The server uses stdio by default and needs no
local build.

> [!NOTE]
> The npm package is not published yet. `npx` client configurations below will
> work after the first release. To use the server before then, build it locally
> and point your client at `node /absolute/path/to/google-search-console-mcp/dist/index.js`.

## Get started

### OpenCode

Add the server to your global `~/.config/opencode/opencode.json` or a project
`opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "google-search-console": {
        "type": "local",
        "command": ["npx", "-y", "@rozsazoltan/google-search-console-mcp@latest"]
      }
    }
  }
}
```

OpenCode starts the local server over stdio. To provide OAuth client secrets,
add an `environment` object to the server entry:

```json
{
  "environment": {
    "GSC_OAUTH_CLIENT_SECRETS_FILE": "{env:GSC_OAUTH_CLIENT_SECRETS_FILE}"
  }
}
```

OpenCode reads configuration changes automatically. See the [OpenCode MCP
guide](https://opencode.ai/docs/mcp-servers) and [configuration
guide](https://opencode.ai/docs/config/).

### Codex

Add the server from the command line:

```bash
codex mcp add google-search-console -- npx -y @rozsazoltan/google-search-console-mcp@latest
```

Or add it to `~/.codex/config.toml`:

```toml
[mcp_servers.google-search-console]
command = "npx"
args = ["-y", "@rozsazoltan/google-search-console-mcp@latest"]
```

Set environment variables in the server entry when needed:

```toml
[mcp_servers.google-search-console.env]
GSC_OAUTH_CLIENT_SECRETS_FILE = "/absolute/path/client_secrets.json"
```

Codex CLI, its IDE extension, and the ChatGPT desktop app share this
configuration. See the [Codex MCP guide](https://developers.openai.com/codex/mcp/).

### Claude Code

Add the stdio server:

```bash
claude mcp add --transport stdio google-search-console -- npx -y @rozsazoltan/google-search-console-mcp@latest
```

Add environment variables before `--`:

```bash
claude mcp add --transport stdio --env GSC_OAUTH_CLIENT_SECRETS_FILE=/absolute/path/client_secrets.json google-search-console -- npx -y @rozsazoltan/google-search-console-mcp@latest
```

Use `--scope project` to share a server configuration with the project. See the
[Claude Code MCP guide](https://code.claude.com/docs/en/mcp).

### Claude Desktop

In Claude Desktop, add a local server in **Settings → Developer → Edit Config**.
Use this configuration:

```json
{
  "mcpServers": {
    "google-search-console": {
      "command": "npx",
      "args": ["-y", "@rozsazoltan/google-search-console-mcp@latest"]
    }
  }
}
```

See the [Claude Desktop MCP guide](https://modelcontextprotocol.io/docs/develop/connect-local-servers).

### Other clients

#### Cursor

Create `.cursor/mcp.json` in your project, or `~/.cursor/mcp.json` for all
projects:

```json
{
  "mcpServers": {
    "google-search-console": {
      "command": "npx",
      "args": ["-y", "@rozsazoltan/google-search-console-mcp@latest"]
    }
  }
}
```

See the [Cursor MCP guide](https://cursor.com/docs/context/mcp).

#### VS Code

Create `.vscode/mcp.json` in your workspace:

```json
{
  "servers": {
    "google-search-console": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@rozsazoltan/google-search-console-mcp@latest"]
    }
  }
}
```

See the [VS Code MCP guide](https://code.visualstudio.com/docs/agents/reference/mcp-configuration).

## Authentication

The server tries OAuth first.

### OAuth

Create a **Desktop app** OAuth client in Google Cloud Console, download
`client_secrets.json`, and set `GSC_OAUTH_CLIENT_SECRETS_FILE` in the client
configuration’s environment. For example, OpenCode can read the path from your
shell environment:

```json
{
  "environment": {
    "GSC_OAUTH_CLIENT_SECRETS_FILE": "{env:GSC_OAUTH_CLIENT_SECRETS_FILE}"
  }
}
```

On first use, a browser opens for authorization. The refresh token is stored in
the user configuration directory: `%LOCALAPPDATA%\mcp-gsc` on Windows,
`~/Library/Application Support/mcp-gsc` on macOS, or `~/.config/mcp-gsc` on
Linux.

### Headless OAuth

For hosts without a browser, set `GSC_OAUTH_MODE=headless`. Call `start_oauth`
for an authorization URL, then call `complete_oauth` with the code or full
redirect URL copied from the browser. Google’s localhost redirect page may fail
to load; the code remains in the address bar.

### Service account

Set `GSC_CREDENTIALS_PATH` to a service-account key file, or set
`GSC_CREDENTIALS` to its raw JSON. `GSC_CREDENTIALS` takes precedence over the
path. Keep credentials private; do not commit them to project configuration.

## Remote / HTTP

The default transport is stdio. To run a Streamable HTTP server:

```bash
MCP_TRANSPORT=http MCP_HOST=127.0.0.1 MCP_PORT=3001 node dist/index.js
```

The endpoint is `http://127.0.0.1:3001/mcp`. Requests are stateless. Binding
outside loopback requires `MCP_AUTH_TOKEN`; startup fails without it:

```bash
MCP_TRANSPORT=http MCP_HOST=0.0.0.0 MCP_PORT=3001 MCP_AUTH_TOKEN=$(openssl rand -hex 32) node dist/index.js
```

Clients must send `Authorization: Bearer <token>`. `MCP_TRANSPORT=sse` is a
legacy alias for Streamable HTTP.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `MCP_TRANSPORT` | `stdio` | Set to `http` for Streamable HTTP at `/mcp` |
| `MCP_HOST` | `127.0.0.1` | HTTP bind address |
| `MCP_PORT` | `3001` | HTTP port |
| `MCP_AUTH_TOKEN` | — | Bearer token; required for non-loopback HTTP binds |
| `GSC_OAUTH_CLIENT_SECRETS_FILE` | `client_secrets.json` next to the script | OAuth client secrets file |
| `GSC_OAUTH_CLIENT_SECRETS` | — | OAuth client secrets as raw JSON |
| `GSC_OAUTH_MODE` | `local` | Set to `headless` to use `start_oauth` / `complete_oauth` |
| `GSC_CREDENTIALS_PATH` | — | Service-account key file |
| `GSC_CREDENTIALS` | — | Service-account key as raw JSON; takes precedence over path |
| `GSC_SKIP_OAUTH` | `false` | Use service-account authentication only |
| `GSC_DATA_STATE` | `all` | `all` matches dashboard; `final` returns confirmed data only (2–3 day lag) |
| `GSC_ALLOW_DESTRUCTIVE` | `false` | Enable `add_site`, `delete_site`, and `delete_sitemap` |
| `GSC_CONFIG_DIR` | Platform config directory | Override token storage location |

## Tools

| Tool | Description |
|---|---|
| `get_capabilities` | List available tools and authentication status |
| `list_properties` | List properties and permission levels |
| `get_site_details` | Get property verification and ownership details |
| `get_search_analytics` | Get top queries/pages with clicks, impressions, CTR, and position |
| `get_performance_overview` | Get totals and daily trends |
| `get_advanced_search_analytics` | Query with filters, sorting, and pagination (up to 25,000 rows) |
| `get_search_by_page_query` | Find queries driving traffic to a page |
| `compare_search_periods` | Compare two periods and their deltas |
| `inspect_url_enhanced` | Check index status, canonical, and rich results |
| `batch_url_inspection` | Inspect up to 10 URLs |
| `check_indexing_issues` | Group indexing problems by category |
| `get_sitemaps`, `list_sitemaps_enhanced` | List sitemaps with status, errors, and warnings |
| `get_sitemap_details` | Get details for one sitemap |
| `submit_sitemap` | Submit or resubmit a sitemap |
| `delete_sitemap`, `manage_sitemaps` | Delete a sitemap or manage it by action |
| `add_site`, `delete_site` | Add or delete a property |
| `reauthenticate`, `start_oauth`, `complete_oauth` | Manage authentication flows |

Destructive actions require `GSC_ALLOW_DESTRUCTIVE=true`.

## Development

```bash
pnpm install
pnpm build
pnpm test
```

## Release

Run **Actions → Release → Run workflow**, then choose `patch`, `minor`, or
`major`. The workflow bumps the version, runs checks, pushes a commit and tag to
`master`, then stages the package on npm. Approve it in [npm staged
packages](https://www.npmjs.com/settings/rozsazoltan/staged-packages). Until
approval, the version is unpublished.

Choose `current` to stage the version already committed to `master` after a
failed staging run. Publishing uses npm trusted publishing (OIDC), not an npm
token. The first release must be published manually because npm requires the
package to exist before trusted publishing can be configured.

## Acknowledgements

This project builds on [mcp-gsc](https://github.com/AminForou/mcp-gsc) by Amin
Foroutan, distributed under the MIT license. Thanks to its author and
contributors, and to the Model Context Protocol and Search Console communities.
