#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { startHttpServer } from "./http.js";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

async function main(): Promise<void> {
  const transport = (process.env.MCP_TRANSPORT ?? "stdio").trim().toLowerCase();
  if (transport === "stdio") {
    const server = createServer();
    await server.connect(new StdioServerTransport());
    console.error("Google Search Console MCP server running on stdio");
    return;
  }

  if (transport !== "http" && transport !== "streamable" && transport !== "sse") {
    throw new Error(`Unknown MCP_TRANSPORT '${transport}'. Use 'stdio' (default) or 'http'.`);
  }
  if (transport === "sse") {
    console.error("MCP_TRANSPORT=sse is deprecated; serving Streamable HTTP at /mcp instead.");
  }

  const host = process.env.MCP_HOST ?? "127.0.0.1";
  const port = Number(process.env.MCP_PORT ?? "3001");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("MCP_PORT must be an integer between 0 and 65535");
  }

  const token = process.env.MCP_AUTH_TOKEN?.trim() || null;
  if (!LOOPBACK.has(host) && !token) {
    throw new Error(
      `Refusing to bind ${host} without authentication: anyone who reaches the port gets your Search Console data. Set MCP_AUTH_TOKEN, or bind 127.0.0.1 and use a tunnel that adds auth.`,
    );
  }

  await startHttpServer({ host, port, token });
  console.error(
    `Google Search Console MCP server running on http://${host}:${port}/mcp${token ? " (bearer token required)" : ""}`,
  );
}

main().catch((error: unknown) => {
  console.error("Fatal error starting gsc-mcp:", error);
  process.exit(1);
});
