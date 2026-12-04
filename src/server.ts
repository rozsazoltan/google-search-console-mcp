import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { completeOAuth, reauthenticate, startOAuth } from "./auth.js";
import { z } from "zod";
import { text } from "./result.js";
import { registerAuthTools, registerPropertyTools } from "./tools/properties.js";
import { registerAnalyticsTools } from "./tools/analytics.js";
import { registerInspectionTools } from "./tools/inspection.js";
import { registerSitemapTools } from "./tools/sitemaps.js";

// One factory, used by both transports: stdio builds it once, HTTP builds one per
// request so no tool state can leak between callers.
export function createServer(): McpServer {
  const server = new McpServer({ name: "gsc-server", version: "0.1.0" });

  registerAuthTools(server);
  registerPropertyTools(server);
  registerAnalyticsTools(server);
  registerInspectionTools(server);
  registerSitemapTools(server);

  server.registerTool(
    "start_oauth",
    {
      title: "Start OAuth",
      description:
        "Start an interactive OAuth flow for headless environments (GSC_OAUTH_MODE=headless). Returns an auth_url the user must open in their own browser, then call complete_oauth with the pasted code or redirect URL.",
      inputSchema: {},
    },
    async () => text(await startOAuth()),
  );

  server.registerTool(
    "complete_oauth",
    {
      title: "Complete OAuth",
      description:
        "Complete the headless OAuth flow by exchanging an authorization code for tokens. Call start_oauth first.",
      inputSchema: {
        authorization_code: z
          .string()
          .describe("The authorization code, or the full redirect URL that contains it"),
      },
    },
    async ({ authorization_code }) => text(await completeOAuth(authorization_code)),
  );

  server.registerTool(
    "reauthenticate",
    {
      title: "Reauthenticate",
      description:
        "Perform a logout and new login sequence. Deletes the current OAuth token file and triggers a new authentication flow: browser window in local mode, start_oauth/complete_oauth in headless mode.",
      inputSchema: {},
    },
    async () => text(await reauthenticate()),
  );

  return server;
}
