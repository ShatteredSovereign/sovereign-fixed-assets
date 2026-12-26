/**
 * Hardened filesystem helpers: path-traversal containment (FM-008), cross-platform
 * symlink rejection (FM-031), atomic temp-file + fsync + rename (FM-006),
 * and prototype-pollution-safe JSON parsing (FM-014).
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fail } from './errors.ts';

const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_MODE_PRIVATE = 0o600;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Resolve target inside baseDir and verify realpath containment (FM-008). */
export function resolveContainedPath(baseDir: string, relativeTarget: string): string {
  if (isAbsolute(relativeTarget) || relativeTarget.includes('\0')) {
    fail('PATH_TRAVERSAL', `Disallowed path: "${relativeTarget}"`);
  }
  mkdirSync(baseDir, { recursive: true });
  const realBase = realpathSync(baseDir);
  const candidate = resolve(realBase, relativeTarget);
  const prefix = realBase.endsWith(sep) ? realBase : realBase + sep;
  if (candidate !== realBase && !candidate.startsWith(prefix)) {
    fail('PATH_TRAVERSAL', `Path escapes data directory: "${relativeTarget}"`);
  }
  return candidate;
}

/** Reject symlinks cross-platform using lstat + O_NOFOLLOW + fstat (FM-031). */
export function readRegularFileSafe(filePath: string, maxBytes = DEFAULT_MAX_FILE_BYTES): string {
  const lst = lstatSync(filePath);
  if (lst.isSymbolicLink() || !lst.isFile()) {
    fail('SYMLINK_REJECTED', `Refusing to read non-regular file or symlink: "${filePath}"`);
  }
  const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(filePath, fsConstants.O_RDONLY | noFollow);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) fail('SYMLINK_REJECTED', `Target is not a regular file: "${filePath}"`);
    if (st.size > maxBytes) {
      fail('STORAGE_CORRUPT', `File exceeds size limit (${maxBytes} bytes): "${filePath}"`);
    }
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

/** Atomically write UTF-8 text via temp file + fsync + rename (FM-006). */
export function writeFileAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(dir, `.tmp-${process.pid}-${randomUUID()}`);
  const fd = openSync(tmpPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, FILE_MODE_PRIVATE);
  try {
    writeSync(fd, content, 0, 'utf8');
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    safeUnlink(tmpPath);
    throw err;
  }
  closeSync(fd);
  renameSync(tmpPath, filePath);
}

function safeUnlink(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // intentional-fallback: best-effort cleanup of temp file after write failure
  }
}

/** Compute SHA-256 hex digest of UTF-8 content (FM-025). */
export function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/** Parse JSON while rejecting prototype-pollution keys (FM-014). */
function reviveSafeJsonKey(key: string, value: unknown): unknown {
  if (FORBIDDEN_KEYS.has(key)) fail('STORAGE_CORRUPT', `Forbidden JSON key detected: "${key}"`);
  return value;
}

/** Parse JSON while rejecting prototype-pollution keys (FM-014). */
export function parseSafeJson(raw: string): unknown {
  try {
    return JSON.parse(raw, reviveSafeJsonKey);
  } catch (err) {
    if (err instanceof Error && err.name === 'FixedAssetError') throw err;
    const msg = err instanceof Error ? err.message : String(err);
    fail('STORAGE_CORRUPT', `Malformed JSON payload: ${msg}`);
  }
}
