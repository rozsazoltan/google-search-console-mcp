import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startHttpServer } from "../dist/http.js";

async function listen(token = null) {
  const http = await startHttpServer({ host: "127.0.0.1", port: 0, token });
  const { port } = http.address();
  return { http, port };
}

async function call(port, headers = {}) {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

test("streamable http lists tools and answers a tool call", async () => {
  const { http, port } = await listen();
  try {
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`));
    const client = new Client({ name: "http-test", version: "0" });
    await client.connect(transport);

    const { tools } = await client.listTools();
    assert.equal(tools.length, 22);
    assert.ok(tools.some((tool) => tool.name === "get_search_analytics"));

    const result = await client.callTool({ name: "get_capabilities", arguments: {} });
    assert.match(result.content[0].text, /Search Console/);
    await client.close();
  } finally {
    http.close();
  }
});

test("bearer token is required when configured", async () => {
  const { http, port } = await listen("s3cret");
  try {
    const unauthorized = await call(port);
    assert.equal(unauthorized.status, 401);

    const wrong = await call(port, { authorization: "Bearer nope" });
    assert.equal(wrong.status, 401);

    const ok = await call(port, { authorization: "Bearer s3cret" });
    assert.equal(ok.status, 200);
  } finally {
    http.close();
  }
});

test("unknown path returns 404", async () => {
  const { http, port } = await listen();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/nope`, { method: "POST" });
    assert.equal(res.status, 404);
  } finally {
    http.close();
  }
});
