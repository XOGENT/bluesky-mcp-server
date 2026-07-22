import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { UPLOAD_DIR } from "./config";

const NOT_FOUND = "ENOENT";

export interface StagedUploadMetadata {
  contentType: string;
  filename: string;
  [k: string]: unknown;
}

let dirReady: Promise<void> | null = null;
function ensureDir(): Promise<void> {
  if (!dirReady) {
    dirReady = mkdir(UPLOAD_DIR, { recursive: true }).then(() => undefined);
  }
  return dirReady;
}

/**
 * Resolve the on-disk paths for a staged upload. `uploadId` is a
 * server-generated UUID, but we run it through `path.basename` anyway so a
 * crafted id can never escape UPLOAD_DIR.
 */
function pathsFor(uploadId: string): { data: string; meta: string } {
  const safe = path.basename(uploadId);
  return {
    data: path.join(UPLOAD_DIR, `${safe}.bin`),
    meta: path.join(UPLOAD_DIR, `${safe}.json`),
  };
}

function isNotFound(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === NOT_FOUND;
}

export async function writeStagedUpload(
  uploadId: string,
  bytes: Uint8Array,
  metadata: StagedUploadMetadata,
): Promise<void> {
  await ensureDir();
  const { data, meta } = pathsFor(uploadId);
  await writeFile(data, bytes);
  await writeFile(meta, JSON.stringify(metadata), "utf8");
}

export interface StagedUpload {
  bytes: Uint8Array;
  metadata: StagedUploadMetadata;
}

export async function readStagedUpload(uploadId: string): Promise<StagedUpload | null> {
  const { data, meta } = pathsFor(uploadId);
  try {
    const [bytes, metaRaw] = await Promise.all([readFile(data), readFile(meta, "utf8")]);
    return {
      bytes: new Uint8Array(bytes),
      metadata: JSON.parse(metaRaw) as StagedUploadMetadata,
    };
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

export async function getStagedUploadMetadata(
  uploadId: string,
): Promise<StagedUploadMetadata | null> {
  const { meta } = pathsFor(uploadId);
  try {
    return JSON.parse(await readFile(meta, "utf8")) as StagedUploadMetadata;
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

export async function deleteStagedUpload(uploadId: string): Promise<void> {
  const { data, meta } = pathsFor(uploadId);
  // allSettled: a missing file (already cleaned up) must not throw.
  await Promise.allSettled([unlink(data), unlink(meta)]);
}
