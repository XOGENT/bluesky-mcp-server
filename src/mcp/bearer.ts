import { timingSafeEqual } from "node:crypto";

/**
 * Constant-time check of an incoming `Authorization` header against
 * MCP_BEARER_TOKEN. Accepts the raw header value (or undefined/null when
 * absent) so it can be driven from a plain Node request.
 */
export function checkBearer(authorization: string | null | undefined): boolean {
  const expected = process.env.MCP_BEARER_TOKEN;
  if (!expected) return false;
  if (!authorization) return false;

  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  const provided = Buffer.from(match[1]!);
  const expectedBuf = Buffer.from(expected);
  if (provided.length !== expectedBuf.length) return false;
  return timingSafeEqual(provided, expectedBuf);
}
