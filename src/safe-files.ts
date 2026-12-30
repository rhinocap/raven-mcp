// What the local tools may open, and how long caller-supplied patterns may run.
//
// The project folder is the server's working directory. "/" and the home folder
// do not count (desktop apps start MCP servers there, which would allow every
// file). RAVEN_ALLOWED_DIRS adds folders, separated like PATH.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep, win32 } from "node:path";
import { runInNewContext } from "node:vm";

export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const PATTERN_TIMEOUT_MS = 250;

function realOrNull(path: string): string | null {
  try { return realpathSync(path); } catch (_error) { return null; }
}

function allowedRoots(): string[] {
  var roots: string[] = [];
  var cwd = realOrNull(process.cwd());
  if (cwd && cwd !== parse(cwd).root && cwd !== realOrNull(homedir())) roots.push(cwd);
  for (var entry of (process.env.RAVEN_ALLOWED_DIRS || "").split(delimiter)) {
    if (!entry) continue;
    var real = realOrNull(entry.startsWith("~/") ? join(homedir(), entry.slice(2)) : entry);
    if (real) roots.push(real);
  }
  return roots;
}

function refused(input: string): Error {
  var roots = allowedRoots();
  return new Error(input + " is outside the project folder (" + (roots.join(", ") || "none: the server started in \"/\" or the home folder") +
    "). To allow it, add its folder to RAVEN_ALLOWED_DIRS in the Raven MCP server's env and restart the server.");
}

/**
 * The link-resolved form of a path inside an allowed folder; throws otherwise.
 * The target itself may not exist yet.
 */
export function allowedPath(input: string): string {
  // A drive or UNC path means nothing on this system.
  if (process.platform !== "win32" && !isAbsolute(input) && win32.isAbsolute(input)) throw refused(input);
  var existing = resolve(input);
  var missing: string[] = [];
  var real: string | null;
  while ((real = realOrNull(existing)) === null) {
    var link = false;
    try { link = lstatSync(existing).isSymbolicLink(); } catch (_error) { /* does not exist */ }
    // A dangling link would be followed by a later write.
    if (link || dirname(existing) === existing) throw refused(input);
    missing.unshift(basename(existing));
    existing = dirname(existing);
  }
  var target = join(real, ...missing);
  var inside = allowedRoots().some(function (root) {
    var rel = relative(root, target);
    return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
  });
  if (!inside) throw refused(input);
  return target;
}

/** allowedPath, and if something is there it must be a regular file within the limit. */
export function allowedFile(input: string, maxBytes: number): string {
  var target = allowedPath(input);
  var stat;
  try { stat = statSync(target); } catch (_error) { return target; }
  checkFile(input, stat, maxBytes);
  return target;
}

function checkFile(input: string, stat: { isFile(): boolean; size: number }, maxBytes: number): void {
  if (!stat.isFile()) throw new Error(input + " is not a regular file");
  if (stat.size > maxBytes) throw new Error(input + " is larger than " + maxBytes / (1024 * 1024) + " MB");
}

export function readAllowedFile(input: string, maxBytes: number): Buffer {
  var fd = openSync(allowedPath(input), constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    var stat = fstatSync(fd);
    checkFile(input, stat, maxBytes);
    // Bounded read: a file that grows after the stat cannot pass the limit.
    var buffer = Buffer.alloc(stat.size);
    var length = 0;
    var count = 0;
    while (length < buffer.length && (count = readSync(fd, buffer, length, buffer.length - length, null)) > 0) length += count;
    return buffer.subarray(0, length);
  } finally {
    closeSync(fd);
  }
}

/** Runs synchronous matching and stops it, backtracking included, after the limit. */
export function runWithTimeout<T>(what: string, fn: () => T): T {
  try {
    return runInNewContext("fn()", { fn: fn }, { timeout: PATTERN_TIMEOUT_MS }) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
    throw new Error(what + " took more than " + PATTERN_TIMEOUT_MS + " ms and was stopped. Use a simpler pattern.");
  }
}
