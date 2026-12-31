// The only module that reads, writes or probes a path taken from tool input.
//
// Allowed: the server's working directory (not "/" or the home folder, where
// desktop apps start MCP servers) and the folders named in RAVEN_ALLOWED_DIRS,
// absolute or starting with ~/, separated like PATH. Some calls add Raven's own
// folders. Hard links are not detected.
import { closeSync, constants, existsSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep, win32 } from "node:path";
import { runInNewContext } from "node:vm";

export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const PATTERN_TIMEOUT_MS = 250;

// The native call returns the case and Unicode form that are on disk (macOS).
function realOrNull(path: string): string | null {
  try { return realpathSync.native(path); } catch (_error) { return null; }
}

export class PathRefused extends Error {}

// RAVEN_ALLOWED_DIRS, plus the folders after --allowed-dirs on the command line
// (Claude Desktop can only pass a list of folders as arguments).
function configuredDirs(): string[] {
  var flag = process.argv.indexOf("--allowed-dirs");
  var listed: string[] = [];
  for (var i = flag + 1; flag !== -1 && i < process.argv.length && !process.argv[i].startsWith("-"); i += 1) listed.push(process.argv[i]);
  return (process.env.RAVEN_ALLOWED_DIRS || "").split(delimiter).concat(listed)
    // "${...}" is an extension setting that was left empty.
    .filter(function (entry) { return entry !== "" && !entry.startsWith("${"); });
}

export function expandHome(entry: string): string {
  return entry === "~" || entry.startsWith("~/") ? join(homedir(), entry.slice(2)) : entry;
}

/** The folder a setting entry opens, or null when the entry is ignored. */
function settingRoot(entry: string): string | null {
  var expanded = expandHome(entry);
  if (!isAbsolute(expanded)) return null;
  var real = realOrNull(expanded);
  if (!real || real === parse(real).root || real === realOrNull(homedir())) return null;
  try { return statSync(real).isDirectory() ? real : null; } catch (_error) { return null; }
}

function allowedRoots(): string[] {
  var roots: string[] = [];
  var cwd = realOrNull(process.cwd());
  if (cwd && cwd !== parse(cwd).root && cwd !== realOrNull(homedir())) roots.push(cwd);
  for (var entry of configuredDirs()) {
    var root = settingRoot(entry);
    if (root) roots.push(root);
  }
  return roots;
}

function outsideText(input: string): string {
  var roots = allowedRoots();
  return input + " is outside the project folder (" + (roots.join(", ") || "none: the server started in \"/\" or the home folder") + ")";
}

// Advises only a folder that exists and that the setting accepts: the input
// itself when it is a folder, else the folder that holds it.
function advice(input: string): string {
  var full = resolve(expandHome(input));
  var folder = full;
  try { if (!statSync(full).isDirectory()) folder = dirname(full); } catch (_error) { folder = dirname(full); }
  if (realOrNull(folder) === null) return ". It does not exist; use a path inside the project folder, or an existing folder that you have allowed.";
  if (settingRoot(folder) === null) return ". The home folder and / cannot be allowed; use a folder of its own.";
  return ". To allow it, add " + folder + " to RAVEN_ALLOWED_DIRS in the Raven MCP server's env and restart the server, " +
    "or to \"Folders Raven may open\" in the Claude Desktop extension settings.";
}

function refused(input: string): PathRefused {
  var ignored = configuredDirs().filter(function (entry) { return settingRoot(entry) === null; });
  return new PathRefused(outsideText(input) + advice(input) +
    (ignored.length ? " Ignored in RAVEN_ALLOWED_DIRS (it takes existing folders, as absolute paths or ~/, other than / and the home folder): " + ignored.join(", ") + "." : ""));
}

/** Raven's own folders: it writes there, and opens its playgrounds from there. */
export function ownFolders(tasteHome: string): string[] {
  return [join(homedir(), ".raven"), tasteHome].filter(function (dir) {
    var full = resolve(dir);
    return full !== homedir() && full !== parse(full).root;
  });
}

// Link-resolved form of a path whose end may not exist; null for a dangling link.
function realTarget(input: string): string | null {
  var existing = resolve(input);
  var missing: string[] = [];
  var real: string | null;
  while ((real = realOrNull(existing)) === null) {
    var link = false;
    try { link = lstatSync(existing).isSymbolicLink(); } catch (_error) { /* does not exist */ }
    // A dangling link would be followed by a later write.
    if (link || dirname(existing) === existing) return null;
    missing.unshift(basename(existing));
    existing = dirname(existing);
  }
  return join(real, ...missing);
}

/**
 * The link-resolved form of a path inside an allowed folder (or one of `extra`,
 * folders that are Raven's own); throws otherwise. The target may not exist yet.
 */
export function allowedPath(input: string, extra: string[] = []): string {
  // A drive or UNC path means nothing on this system.
  if (process.platform !== "win32" && !isAbsolute(input) && win32.isAbsolute(input)) {
    throw new PathRefused(outsideText(input) + ": it is a Windows path, which is not opened on this system.");
  }
  var target = realTarget(input);
  var roots = allowedRoots().concat(extra.map(function (dir) { return realTarget(dir); }).filter(function (dir): dir is string { return dir !== null; }));
  var inside = target !== null && roots.some(function (root) {
    var rel = relative(root, target as string);
    return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
  });
  if (!inside) throw refused(input);
  return target as string;
}

/** allowedPath, and if something is there it must be a regular file within the limit. */
export function allowedFile(input: string, maxBytes: number, extra?: string[]): string {
  var target = allowedPath(input, extra);
  var stat;
  try { stat = statSync(target); } catch (_error) { return target; }
  checkFile(input, stat, maxBytes);
  return target;
}

function checkFile(input: string, stat: { isFile(): boolean; size: number }, maxBytes: number): void {
  if (!stat.isFile()) throw new Error(input + " is not a regular file");
  if (stat.size > maxBytes) throw new Error(input + " is larger than " + maxBytes / (1024 * 1024) + " MB");
}

var NO_FOLLOW = constants.O_NOFOLLOW || 0;
var NO_BLOCK = constants.O_NONBLOCK || 0;

function withFile<T>(target: string, flags: number, use: (fd: number, stat: Stats) => T): T {
  var fd = openSync(target, flags | NO_FOLLOW | NO_BLOCK);
  try { return use(fd, fstatSync(fd)); } finally { closeSync(fd); }
}

function readBytes(fd: number, length: number): Buffer {
  // Bounded read: a file that grows after the stat cannot pass the limit.
  var buffer = Buffer.alloc(length);
  var done = 0;
  var count = 0;
  while (done < buffer.length && (count = readSync(fd, buffer, done, buffer.length - done, null)) > 0) done += count;
  return buffer.subarray(0, done);
}

export function readAllowedFile(input: string, maxBytes: number, extra?: string[]): Buffer {
  return withFile(allowedPath(input, extra), constants.O_RDONLY, function (fd, stat) {
    checkFile(input, stat, maxBytes);
    return readBytes(fd, stat.size);
  });
}

/** The first maxBytes of a regular file, and its full size. */
export function readAllowedPrefix(input: string, maxBytes: number): { bytes: Buffer; size: number } {
  return withFile(allowedPath(input), constants.O_RDONLY, function (fd, stat) {
    checkFile(input, stat, Number.MAX_SAFE_INTEGER);
    return { bytes: readBytes(fd, Math.min(stat.size, maxBytes)), size: stat.size };
  });
}

function writeChecked(input: string, target: string, data: string | Uint8Array): void {
  withFile(target, constants.O_WRONLY | constants.O_CREAT, function (fd, stat) {
    checkFile(input, stat, Number.MAX_SAFE_INTEGER);
    ftruncateSync(fd, 0);
    writeFileSync(fd, data);
  });
}

export function writeAllowedFile(input: string, data: string | Uint8Array, extra?: string[]): void {
  writeChecked(input, allowedPath(input, extra), data);
}

/** Writes beside the target and renames over it; the target may not be a link. */
export function replaceAllowedFile(input: string, data: string, extra?: string[]): void {
  var parent = allowedPath(dirname(resolve(input)), extra);
  var target = join(parent, basename(input));
  var existing: Stats | undefined;
  try { existing = lstatSync(target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (existing && !existing.isFile()) {
    throw new Error("output_path " + resolve(input) + " is " + (existing.isSymbolicLink() ? "a symbolic link" : "not a regular file") + "; give a path to a new or existing .html file");
  }
  var temporary = join(parent, "." + basename(input) + "." + randomBytes(4).toString("hex") + ".tmp");
  // wx: a file already at that name is not ours, so a failure there leaves it alone.
  var fd = openSync(temporary, "wx");
  try {
    try { writeFileSync(fd, data, "utf8"); } finally { closeSync(fd); }
    renameSync(temporary, target);
  } catch (error) {
    try { unlinkSync(temporary); } catch (_error) { /* already gone */ }
    throw error;
  }
}

export function makeAllowedDir(input: string, extra?: string[]): string {
  var target = allowedPath(input, extra);
  mkdirSync(target, { recursive: true });
  return target;
}

export function allowedExists(input: string, extra?: string[]): boolean {
  return existsSync(allowedPath(input, extra));
}

/** Whether anything, a dangling link included, has this name. */
export function allowedEntry(input: string): boolean {
  var parent = allowedPath(dirname(resolve(input)));
  try { lstatSync(join(parent, basename(input))); return true; } catch (_error) { return false; }
}

export function statAllowed(input: string, extra?: string[]): Stats {
  return statSync(allowedPath(input, extra));
}

export function listAllowedDir(input: string): Dirent[] {
  return readdirSync(allowedPath(input), { withFileTypes: true });
}

/**
 * A file that was checked earlier and is used again later (the grab session's
 * DESIGN.md). Refused once its path leads anywhere but the checked file.
 */
export function pinFile(path: string, checked?: string): { read(): string; write(data: string): void } {
  var pinned = checked !== undefined ? checked : realpathSync.native(path);
  var same = function (): string {
    if (realOrNull(path) !== pinned) throw new PathRefused(path + " no longer leads to the file that was checked");
    return pinned;
  };
  return {
    read: function () { return withFile(same(), constants.O_RDONLY, function (fd, stat) { checkFile(path, stat, MAX_SOURCE_BYTES); return readBytes(fd, stat.size).toString("utf8"); }); },
    write: function (data) { writeChecked(path, same(), data); }
  };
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

// A page address: web and inline data as before, file: inside an allowed folder,
// nothing else (view-source:file: would read a file).
export function assertPageUrl(url: string): void {
  var parsed: URL;
  try { parsed = new URL(url); } catch (_error) { return; } // the browser rejects it
  // The parsed form: the browser also ignores leading spaces and tabs.
  if (parsed.protocol === "file:") assertFileUrl(parsed.href);
  else if (["http:", "https:", "data:", "about:"].indexOf(parsed.protocol) === -1) {
    throw new PathRefused("only http(s), data and local file addresses can be opened: " + url);
  }
}

function assertFileUrl(url: string): void {
  if (!/^file:/i.test(url)) return;
  var path: string;
  try { path = fileURLToPath(url); } catch (_error) {
    if (new URL(url).host) throw new PathRefused("file addresses with a host are not opened: " + url);
    throw new PathRefused(url + " is not a file address that can be opened");
  }
  var target = allowedPath(path);
  // A folder would be rendered as a listing and graded; a pipe would block.
  var stat: Stats;
  try { stat = statSync(target); } catch (_error) { return; }
  if (!stat.isFile()) throw new PathRefused(path + " is not a regular file");
}

// Why a local page's request was refused, in terms of what the page says.
function pageRefusal(page: string, target: string, error: PathRefused): PathRefused {
  var path: string | null = null;
  try { path = fileURLToPath(target); } catch (_error) { /* a host, or not a path */ }
  if (path !== null) {
    var address = new URL(target).pathname;
    var missing = !existsSync(path);
    var source = "";
    try { source = readAllowedFile(fileURLToPath(page), MAX_SOURCE_BYTES).toString("utf8"); } catch (_error) { /* no source to look at */ }
    var written = ["\"", "'", "(", "="].some(function (before) { return source.includes(before + address); });
    // "/assets/app.css" in a page means the site's root; on disk it is the top of the disk.
    if (written || (missing && !existsSync(parse(path).root + path.slice(parse(path).root.length).split(sep)[0]))) {
      return new PathRefused("The page " + page + " uses addresses that start with \"/\", such as \"" + address + "\". From a file on disk these point to the top of the disk, " +
        "not to your project, so Raven did not open them and did not grade the page. Serve the folder with your project's preview command " +
        "(for example \"npx vite preview\") and pass the http address.");
    }
    if (missing) {
      return new PathRefused("The page " + page + " asked for " + path + ", which does not exist and is outside the project folder. Fix or remove that address in the page.");
    }
  }
  return new PathRefused("The page " + page + " asked for a file Raven may not open: " + error.message);
}

/**
 * page.goto under the folder rule. For a local page, every file that it, its
 * popups and its frames ask for (scripts, styles, images, later navigations) must
 * be inside an allowed folder; one that is not is blocked and the whole call is
 * refused. Call check() again before returning anything read from the page.
 */
export async function gotoAllowed<R>(page: any, url: string, options: Record<string, unknown>): Promise<{ response: R; check: () => void }> {
  assertPageUrl(url);
  var local = false;
  try { local = new URL(url).protocol === "file:"; } catch (_error) { /* the browser rejects it */ }
  var refusal: unknown;
  var inspect = function (target: string): boolean {
    try { assertFileUrl(target); return true; } catch (error) {
      if (!refusal) {
        refusal = !(error instanceof PathRefused) || target === url ? error : pageRefusal(url, target, error);
      }
      return false;
    }
  };
  // The whole browser context, so that popups are held to the rule too.
  var scope = typeof page.context === "function" ? page.context() : page;
  if (local && typeof scope.route === "function") {
    scope.on("request", function (request: any) { inspect(request.url()); });
    await scope.route(function (target: URL) { return target.protocol === "file:"; }, function (route: any) {
      (inspect(route.request().url()) ? route.fallback() : route.abort()).catch(function () { /* page is closing */ });
    });
  }
  var check = function (): void {
    if (typeof page.url === "function") inspect(String(page.url()));
    if (refusal) throw refusal;
  };
  var response: R;
  try {
    response = await page.goto(url, options);
  } catch (error) {
    check();
    throw error;
  }
  check();
  return { response: response, check: check };
}

/**
 * The one read outside the allowed folders: a linked git worktree's `.git` file
 * names a directory in the main repository, which must name that file back.
 */
export function gitWorktreePointsBack(gitDir: string, dotGit: string): boolean {
  try {
    return withFile(join(gitDir, "gitdir"), constants.O_RDONLY, function (fd, stat) {
      // git may write this path relative to the git directory.
      return stat.isFile() && realOrNull(resolve(gitDir, readBytes(fd, Math.min(stat.size, 4096)).toString("utf8").trim())) === dotGit;
    });
  } catch (_error) {
    return false;
  }
}

/** lstat of an allowed path as given, so that a link is seen as a link. */
export function linkStatAllowed(input: string, extra?: string[]): Stats {
  allowedPath(input, extra);
  return lstatSync(resolve(input));
}

/** Whether a DESIGN.md that the tool already checked is there. */
export function designFileExists(path: string): boolean {
  return existsSync(path);
}
