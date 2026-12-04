# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-30

### Added

- TypeScript MCP server (official MCP SDK) distributed through npm and run with
  `npx`, replacing the Python implementation
- OAuth with a loopback browser flow, and `GSC_OAUTH_MODE=headless` with
  `start_oauth` / `complete_oauth` (PKCE S256, pasted redirect URL)
- Service account auth via `GSC_CREDENTIALS_PATH`, plus raw JSON through
  `GSC_CREDENTIALS` and `GSC_OAUTH_CLIENT_SECRETS`
- 22 tools: properties, search analytics, pagination and filters, period
  comparison, per-page queries, URL inspection (single, batch, indexing audit),
  sitemaps, reauthentication
- `GSC_DATA_STATE` and `GSC_ALLOW_DESTRUCTIVE` guards
- Streamable HTTP transport (`MCP_TRANSPORT=http`, stateless, `POST /mcp`) with
  an optional bearer token and a hard refusal to bind non-loopback without one

### Changed

- License is AGPL-3.0-or-later
- Token storage moved to the platform config directory (`GSC_CONFIG_DIR` to
  override)
