import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { PORT, PUBLIC_URL } from "./config";
import { checkBearer } from "./mcp/bearer";
import { buildServer } from "./mcp/server";
import { verifyUploadToken } from "./mcp/upload-tokens";
import { writeStagedUpload } from "./uploads";

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const UPLOAD_PATH_RE = /^\/mcp\/upload\/([^/]+)$/;

function collectBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendText(res: http.ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

/**
 * POST /mcp — bearer-gated JSON-RPC endpoint.
 *
 * A fresh MCP Server + transport is created per request (stateless mode:
 * `sessionIdGenerator: undefined`, `enableJsonResponse: true`). The transport
 * writes the response directly to `res`. The body is pre-parsed and passed in
 * so the transport does not try to re-read the consumed stream.
 *
 * Note: the transport requires the client's `Accept` header to list BOTH
 * `application/json` and `text/event-stream`, or it answers 406.
 */
async function handleMcp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!checkBearer(req.headers.authorization)) {
    sendText(res, 401, "Unauthorized");
    return;
  }
  if (req.method !== "POST") {
    sendText(res, 405, "Method not allowed");
    return;
  }

  let body: unknown;
  try {
    body = JSON.parse((await collectBody(req)).toString("utf8"));
  } catch {
    sendJson(res, 400, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
    return;
  }

  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

/**
 * PUT /mcp/upload/:token — raw bytes for the image-attachment flow.
 *
 * Auth is the signed capability embedded in the URL (no bearer). Mirrors the
 * validation the old Netlify function performed: content-type match, non-empty
 * body, and a declared size ceiling.
 */
async function handleUpload(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  token: string,
): Promise<void> {
  if (req.method !== "PUT") {
    sendText(res, 405, "Method not allowed");
    return;
  }

  const verification = verifyUploadToken(token);
  if (!verification.ok) {
    const status = verification.reason === "expired" ? 410 : 401;
    sendJson(res, status, { error: verification.reason });
    return;
  }

  const { payload } = verification;

  const contentType = req.headers["content-type"] ?? "";
  if (contentType !== payload.contentType) {
    sendJson(res, 400, {
      error: "content_type_mismatch",
      expected: payload.contentType,
      got: contentType,
    });
    return;
  }

  const buf = await collectBody(req);
  if (buf.byteLength === 0) {
    sendJson(res, 400, { error: "empty_body" });
    return;
  }
  if (buf.byteLength > payload.size) {
    sendJson(res, 413, { error: "size_mismatch", declared: payload.size, actual: buf.byteLength });
    return;
  }

  try {
    await writeStagedUpload(payload.uploadId, new Uint8Array(buf), {
      contentType: payload.contentType,
      filename: payload.filename,
    });
    sendJson(res, 200, { uploadHandle: payload.uploadId });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[mcp-upload] error: ${message}`);
    sendJson(res, 500, { error: message });
  }
}

async function serveIndex(res: http.ServerResponse): Promise<void> {
  try {
    const html = await readFile(path.join(PUBLIC_DIR, "index.html"));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  } catch {
    sendText(res, 200, "Bluesky MCP server. POST /mcp with a bearer token.");
  }
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;

  const route = (async () => {
    if (pathname === "/mcp") return handleMcp(req, res);

    const uploadMatch = pathname.match(UPLOAD_PATH_RE);
    if (uploadMatch) return handleUpload(req, res, decodeURIComponent(uploadMatch[1]!));

    if (pathname === "/healthz") return sendText(res, 200, "ok");

    if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      return serveIndex(res);
    }

    return sendText(res, 404, "Not found");
  })();

  route.catch((err) => {
    console.error(`[server] unhandled error on ${req.method} ${pathname}:`, err);
    if (!res.headersSent) sendText(res, 500, "Internal server error");
    else res.end();
  });
});

server.listen(PORT, () => {
  console.log(`Bluesky MCP server listening on ${PUBLIC_URL} (port ${PORT})`);
  console.log(`  MCP endpoint:  POST ${PUBLIC_URL}/mcp`);
  console.log(`  Health check:  GET  ${PUBLIC_URL}/healthz`);
});

function shutdown(signal: string): void {
  console.log(`\nReceived ${signal}, shutting down.`);
  server.close(() => process.exit(0));
  // Don't hang forever if a connection is stuck.
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
