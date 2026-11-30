import { timingSafeEqual } from "node:crypto";
import { createServer as createHttpServer, type IncomingMessage, type Server } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "./server.js";

const MAX_BODY_BYTES = 4 * 1024 * 1024;

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// The SDK accepts a pre-parsed body, but node:http hands us a stream. Cap it so a
// stray upload cannot eat memory in a long-running hosted server.
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function reject(res: import("node:http").ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
}

export interface HttpOptions {
  host: string;
  port: number;
  /** When set, every request must send `Authorization: Bearer <token>`. */
  token: string | null;
}

/**
 * Stateless Streamable HTTP endpoint at `/mcp`. Each request gets its own
 * server and transport, so no session state is kept between calls.
 */
export async function startHttpServer({ host, port, token }: HttpOptions): Promise<Server> {
  const http = createHttpServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`).pathname;
      if (path !== "/mcp" && path !== "/") {
        reject(res, 404, "Not found. The MCP endpoint is /mcp.");
        return;
      }

      if (token) {
        const header = req.headers.authorization ?? "";
        if (!header.startsWith("Bearer ") || !equal(header.slice(7), token)) {
          reject(res, 401, "Unauthorized");
          return;
        }
      }

      if (req.method !== "POST") {
        res.writeHead(405, { allow: "POST" });
        res.end();
        return;
      }

      const raw = await readBody(req);
      let body: unknown;
      try {
        body = raw ? JSON.parse(raw) : undefined;
      } catch {
        reject(res, 400, "Invalid JSON body");
        return;
      }

      // Stateless on purpose: a fresh server per request means no session table,
      // no sticky routing and nothing to leak between clients.
      const server = createServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      if (!res.headersSent) reject(res, 500, (error as Error).message);
      else res.end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(port, host, resolve);
  });
  return http;
}
