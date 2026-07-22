import os from "node:os";
import path from "node:path";

function optionalEnv(name: string): string | undefined {
  const v = process.env[name];
  return v && v.length > 0 ? v : undefined;
}

/** TCP port the HTTP server binds to. */
export const PORT = Number.parseInt(process.env.PORT ?? "8888", 10) || 8888;

/**
 * Public base URL at which this server is reachable, used to build the
 * presigned upload URLs handed back to MCP clients by `prepare_upload`.
 *
 * Defaults to localhost on the configured port, which is correct when the
 * container publishes `8888:8888`. Override with PUBLIC_URL when the server is
 * reached through a different host, port, or reverse proxy.
 */
export const PUBLIC_URL = (optionalEnv("PUBLIC_URL") ?? `http://localhost:${PORT}`).replace(
  /\/+$/,
  "",
);

/**
 * Directory where in-flight image uploads are staged between `prepare_upload`
 * and `create_post`. Entries are ephemeral (they live ~5 minutes and are
 * deleted once a post is published), so the default lives under the OS temp dir
 * and no Docker volume is required. Override with UPLOAD_DIR to use a mount.
 */
export const UPLOAD_DIR =
  optionalEnv("UPLOAD_DIR") ?? path.join(os.tmpdir(), "bluesky-mcp-uploads");
