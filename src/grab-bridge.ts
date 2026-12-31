import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "http";
import { request as httpsRequest } from "https";
import type { Duplex } from "stream";
import { randomBytes } from "crypto";
import { closeSync, createReadStream, existsSync, fstatSync, openSync, readFileSync, writeFileSync } from "fs";
import { basename, join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { tmpdir } from "os";
import { z } from "zod";
import { flattenDesignTokens, parseDesignMd, updateDesignMd, type DesignMdNode } from "./designmd.js";
import { newGrabMotionState, readMotionJob, refreshMotionTaste, startMotionJob, stopGrabMotion, type GrabMotionOptions, type GrabMotionState } from "./grab-motion.js";
import { suggestMotion } from "./motion-suggest/index.js";
import { handleAttachmentRequest, MAX_ATTACHMENT_BODY_BYTES, MAX_SESSION_ATTACHMENTS, pruneGrabInbox, type GrabAttachmentRecord } from "./grab-inbox.js";
import { designFileExists, pinFile } from "./safe-files.js";

var __dirname = dirname(fileURLToPath(import.meta.url));
var PKG_ROOT = resolve(join(__dirname, ".."));
var GRAB_ASSET_PATH = process.env.RAVEN_GRAB_ASSET_PATH ? resolve(process.env.RAVEN_GRAB_ASSET_PATH) : join(PKG_ROOT, "browser", "raven-grab.js");
var RAVEN_VERSION = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8")).version || "";
type GrabRole = "consumer" | "maintainer";

var GrabRectSchema = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  top: z.number().optional(),
  right: z.number().optional(),
  bottom: z.number().optional(),
  left: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional()
}).passthrough();
var GrabStylesSchema = z.record(z.string());
var GrabTokenSchema = z.object({
  property: z.string().optional(),
  cssVar: z.string().optional(),
  value: z.string().optional(),
  name: z.string().optional(),
  group: z.string().optional(),
  path: z.string().optional(),
  bridgeToken: z.object({ path: z.string().optional() }).passthrough().nullable().optional()
}).passthrough();
var GrabStateDeclarationSchema = z.object({
  property: z.string(),
  value: z.string(),
  important: z.boolean().optional()
}).passthrough();
var GrabStateStyleSchema = z.object({
  declarations: z.array(GrabStateDeclarationSchema),
  tokens: z.array(GrabTokenSchema).optional(),
  active: z.boolean().optional()
}).passthrough();
var GrabStateStylesSchema = z.record(GrabStateStyleSchema);
var GrabTokenIntentSchema = z.object({
  property: z.string(),
  oldToken: z.string(),
  oldTokenPath: z.string(),
  newToken: z.string().optional(),
  newTokenPath: z.string().optional(),
  newTokenValue: z.string().optional()
}).passthrough();
var GrabStyleEditSchema = z.object({
  property: z.string(),
  oldValue: z.string(),
  newValue: z.string()
}).passthrough();
var GrabTextEditSchema = z.object({
  oldText: z.string(),
  newText: z.string()
}).passthrough();
var GrabMultiSelectionSchema = z.object({
  index: z.number().int().min(1),
  selector: z.string().min(1),
  html: z.string(),
  rect: GrabRectSchema,
  styles: GrabStylesSchema
}).passthrough();

type GrabRect = z.infer<typeof GrabRectSchema>;
type GrabStyles = z.infer<typeof GrabStylesSchema>;
type GrabToken = z.infer<typeof GrabTokenSchema>;
type GrabStateStyles = z.infer<typeof GrabStateStylesSchema>;
type GrabTokenIntent = z.infer<typeof GrabTokenIntentSchema>;
type GrabStyleEdit = z.infer<typeof GrabStyleEditSchema>;
type GrabTextEdit = z.infer<typeof GrabTextEditSchema>;
type GrabMultiSelection = z.infer<typeof GrabMultiSelectionSchema>;

var GrabPayloadSchema = z.object({
  selector: z.string().min(1),
  html: z.string().optional(),
  rect: GrabRectSchema.optional(),
  styles: GrabStylesSchema.optional(),
  tokens: z.array(GrabTokenSchema).optional(),
  stateStyles: GrabStateStylesSchema.optional(),
  tokenIntents: z.array(GrabTokenIntentSchema).optional(),
  styleEdits: z.array(GrabStyleEditSchema).optional(),
  textEdit: GrabTextEditSchema.optional(),
  multiSelect: z.array(GrabMultiSelectionSchema).optional(),
  instruction: z.string().optional(),
  intent: z.literal("create-component").optional(),
  userNotes: z.string().optional(),
  componentRequest: z.object({
    issueType: z.string(),
    issueSize: z.string(),
    useCase: z.string(),
    email: z.string()
  }).optional(),
  componentName: z.string().optional(),
  filePath: z.string().optional(),
  line: z.number().optional(),
  column: z.number().optional(),
  attachments: z.array(z.object({ id: z.string().min(1) }).passthrough()).max(4, "Up to 4 attachments per send").optional(),
  imageTarget: z.unknown().optional()
}).passthrough();

var TemplateSlotSchema = z.object({
  slotId: z.string().min(1),
  selector: z.string().min(1),
  role: z.enum(["fixed", "flexible"]).default("fixed"),
  note: z.string().trim().max(2000).optional()
}).strict();
var TemplatePayloadSchema = z.object({
  page: z.string().min(1),
  templateId: z.string().min(1).optional().default("default"),
  slots: z.array(TemplateSlotSchema)
}).strict();
var TemplateValidationResultSchema = z.object({
  slotId: z.string().min(1),
  selector: z.string().min(1),
  resolved: z.boolean()
}).strict();
var TemplateValidationPayloadSchema = z.object({
  page: z.string().min(1),
  results: z.array(TemplateValidationResultSchema)
}).strict();
type ComponentSubtree = { selector: string; children: ComponentSubtree[] };
var ComponentSubtreeSchema: z.ZodType<ComponentSubtree> = z.lazy(function () {
  return z.object({
    selector: z.string().min(1),
    children: z.array(ComponentSubtreeSchema)
  }).strict();
});
var ComponentArtifactSchema = z.object({
  componentId: z.string().min(1).regex(/^[A-Za-z0-9_-]+$/, "componentId must contain only letters, digits, hyphens, and underscores"),
  name: z.string().min(1),
  page: z.string().min(1),
  rootSelector: z.string().min(1),
  subtree: ComponentSubtreeSchema,
  note: z.string().trim().max(2000).optional(),
  capturedAt: z.string().optional()
}).strict();
var ComponentPayloadSchema = ComponentArtifactSchema;
var LayersPayloadSchema = z.object({
  page: z.string().min(1),
  tree: z.unknown()
}).strict().refine(function (payload) {
  return Object.prototype.hasOwnProperty.call(payload, "tree");
}, { message: "tree is required" });
var MeasuredRectSchema = z.object({
  selector: z.string().min(1),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number()
}).strict();
var LayersReorderIntentSchema = z.object({
  operation: z.literal("reorder"),
  page: z.string().min(1),
  parentSelector: z.string().min(1),
  fromSelector: z.string().min(1).optional(),
  fromIndex: z.number().int().min(0),
  toIndex: z.number().int().min(0),
  orderedSelectors: z.array(z.string().min(1)),
  baselineOrder: z.array(z.string().min(1)).optional(),
  selectionOrder: z.array(z.number().int().min(1)).optional(),
  measuredRects: z.array(MeasuredRectSchema),
  approximate: z.boolean(),
  domSnapshotHash: z.string().min(1),
  movedRole: z.enum(["fixed", "flexible"]).optional(),
  fixedMove: z.boolean().optional(),
  note: z.string().trim().max(2000).optional()
}).strict().refine(function (intent) {
  return intent.fromIndex !== intent.toIndex
    && intent.orderedSelectors.length >= 2
    && intent.fromIndex < intent.orderedSelectors.length
    && intent.toIndex < intent.orderedSelectors.length;
}, { message: "reorder intent must have distinct in-bounds fromIndex/toIndex within orderedSelectors" }).refine(function (intent) {
  return intent.fixedMove !== true || intent.movedRole === "fixed";
}, { message: "fixedMove true requires movedRole fixed" }).refine(function (intent) {
  return intent.movedRole !== "fixed" || intent.fixedMove === true;
}, { message: "movedRole fixed requires fixedMove true" });

var LayersReparentIntentSchema = z.object({
  operation: z.literal("reparent"),
  page: z.string().min(1),
  fromParentSelector: z.string().min(1),
  toParentSelector: z.string().min(1),
  fromSelector: z.string().min(1).optional(),
  fromIndex: z.number().int().min(0),
  toIndex: z.number().int().min(0),
  orderedSelectors: z.array(z.string().min(1)),
  baselineOrder: z.array(z.string().min(1)).optional(),
  toBaselineOrder: z.array(z.string().min(1)).optional(),
  selectionOrder: z.array(z.number().int().min(1)).optional(),
  measuredRects: z.array(MeasuredRectSchema),
  approximate: z.boolean(),
  domSnapshotHash: z.string().min(1),
  toDomSnapshotHash: z.string().min(1).optional(),
  movedRole: z.enum(["fixed", "flexible"]).optional(),
  fixedMove: z.boolean().optional(),
  note: z.string().trim().max(2000).optional()
}).strict().refine(function (intent) {
  return intent.fromParentSelector !== intent.toParentSelector
    && intent.orderedSelectors.length >= 1
    && intent.toIndex >= 0
    && intent.toIndex < intent.orderedSelectors.length
    && intent.fromIndex >= 0;
}, { message: "reparent intent must name distinct parents and an in-bounds toIndex within orderedSelectors" }).refine(function (intent) {
  return intent.fixedMove !== true || intent.movedRole === "fixed";
}, { message: "fixedMove true requires movedRole fixed" }).refine(function (intent) {
  return intent.movedRole !== "fixed" || intent.fixedMove === true;
}, { message: "movedRole fixed requires fixedMove true" });

var LayersIntentSchema = z.union([LayersReorderIntentSchema, LayersReparentIntentSchema]);

type TemplateSlot = z.infer<typeof TemplateSlotSchema>;
type TemplateValidationResult = z.infer<typeof TemplateValidationResultSchema>;
type LayersIntent = z.infer<typeof LayersIntentSchema>;
type LayersReorderIntent = z.infer<typeof LayersReorderIntentSchema>;
type LayersReparentIntent = z.infer<typeof LayersReparentIntentSchema>;

function layerIntentParentKeys(intent: LayersIntent): string[] {
  if (intent.operation === "reparent") return [intent.fromParentSelector, intent.toParentSelector];
  return [intent.parentSelector];
}

function layerIntentPrimaryParent(intent: LayersIntent): string {
  if (intent.operation === "reparent") return intent.toParentSelector;
  return intent.parentSelector;
}
type GrabOperationState = "proposed" | "previewed" | "applied" | "rejected";
type GrabStyleState = "sent" | "applied" | "rejected" | "superseded";

interface GrabChangeEnvelope {
  id: string;
  batchId: string;
  sequence: number;
  kind: "reorder" | "style";
  target: string;
  payload: unknown;
  state: GrabOperationState | GrabStyleState;
  receivedAt: string;
  updatedAt: string;
}

export interface GrabOperation extends GrabChangeEnvelope {
  kind: "reorder";
  payload: LayersIntent;
  state: GrabOperationState;
  intent: LayersIntent;
}

export interface GrabBridgeSelection extends GrabChangeEnvelope {
  kind: "style";
  payload: Record<string, unknown>;
  state: GrabStyleState;
  selector: string;
  html?: string;
  rect?: GrabRect;
  styles?: GrabStyles;
  tokens?: GrabToken[];
  stateStyles?: GrabStateStyles;
  tokenIntents?: GrabTokenIntent[];
  styleEdits?: GrabStyleEdit[];
  textEdit?: GrabTextEdit;
  multiSelect?: GrabMultiSelection[];
  instruction?: string;
  intent?: "create-component";
  userNotes?: string;
  componentRequest?: {
    issueType: string;
    issueSize: string;
    useCase: string;
    email: string;
  };
  componentName?: string;
  filePath?: string;
  line?: number;
  column?: number;
  attachments?: GrabAttachmentRecord[];
  imageTarget?: unknown;
  drainedAt?: string;
  supersededProperties?: string[];
}

interface GrabBatchCommit {
  batchId: string;
  committedAt: string;
  deliveredAt?: string;
}

interface GrabBatchResult {
  batchId: string | null;
  committedAt: string | null;
  changes: Array<GrabOperation | GrabBridgeSelection>;
  pending: Array<GrabOperation | GrabBridgeSelection>;
}

export interface GrabBridgeStartResult {
  port: number;
  url: string;
  script_tag: string;
  wait_url: string;
  watch_command: string;
  path: string;
  project_name: string;
  raven_version: string;
  mode: "server" | "shim";
  destination: {
    active: string;
    component_requests: string;
    team_setup: string;
  };
  proxy_target?: string;
  warning?: string;
}

export interface GrabBridgeDrainResult {
  count: number;
  elements: GrabBridgeSelection[];
  batchCommit?: { batchId: string; committedAt: string };
  batch?: GrabBatchResult;
  // Whether the session these selections came from was proxying. It rides on
  // the result rather than being looked up afterwards because a drain can
  // block for timeoutMs, and a global read after that await belongs to
  // whatever session is current THEN — see getGrabbedElements.
  proxyMode?: boolean;
  // Whether that proxy withheld the authoring surface (third-party upstream).
  // This is the field the drain protocol keys on — a loopback proxy is
  // proxyMode true, captureOnly false, and waits for batchCommit as usual.
  captureOnly?: boolean;
}

interface BridgeSession {
  server: ReturnType<typeof createServer>;
  port: number;
  key: string;
  path: string;
  projectName: string;
  mode: "server" | "shim";
  proxyTarget?: string;
  role: GrabRole;
  queue: GrabBridgeSelection[];
  waiters: Array<(result: GrabBridgeDrainResult) => void>;
  layersSnapshot: Record<string, { page: string; tree: unknown; receivedAt: string }>;
  templateValidation: Record<string, TemplateValidationResult[]>;
  operations: GrabOperation[];
  currentBatchId: string | null;
  nextSequence: number;
  batchCommits: Record<string, GrabBatchCommit>;
  attachments: Map<string, GrabAttachmentRecord>;
  /** Motion jobs: present only when the session proxies the designer's own loopback server. */
  motion?: GrabMotionState;
}

// checkedFile: the link-resolved DESIGN.md the tool checked; the session reads and writes only that file.
export type GrabSessionOptions = { motion?: GrabMotionOptions; checkedFile?: string };

var currentSession: BridgeSession | null = null;
var originalFetch: typeof fetch | null = null;

// The session's DESIGN.md, held to the file that was there when it started.
var designFile: ReturnType<typeof pinFile> | undefined;
function readDesignFile(): string {
  return designFile!.read();
}
const designFileIo = { exists: () => true, mkdir: () => undefined, write: (_path: string, data: string) => designFile!.write(data) };

function grabProjectName(): string {
  try {
    var name = parseDesignMd(readDesignFile()).frontmatter.name;
    if (typeof name === "string" && name.trim()) return name.trim();
  } catch (_err) {
    // Session startup already validates the file; naming should not block the bridge.
  }
  return basename(process.cwd()) || "";
}

function grabConfigTag(role: GrabRole, projectName: string, bridgeOrigin: string): string {
  var config: Record<string, string> = {
    bridgeOrigin: bridgeOrigin,
    projectName: projectName,
    ravenVersion: RAVEN_VERSION
  };
  if (role === "maintainer") config.role = "maintainer";
  // A DESIGN.md name can contain markup; escaping '<' keeps it data inside the
  // bootstrap script instead of letting local project metadata close the tag.
  // The replacement must be the six-character sequence backslash-u-0-0-3-c, not
  // "\u003c" -- that literal IS '<', so the old version replaced the character
  // with itself and a project named "</script><script>..." executed in the host page.
  var serialized = JSON.stringify(config).replace(/</g, "\\u003c");
  return '<script>window.ravenGrabConfig=' + serialized + ';</script>';
}

export async function startGrabSession(path?: string, port?: number, proxyTarget?: string, role: GrabRole = "consumer", options?: GrabSessionOptions): Promise<GrabBridgeStartResult> {
  await stopGrabSession();
  try {
    pruneGrabInbox();
  } catch (_err) {
    // Inbox cleanup is best-effort and must not stop a new grab session.
  }
  var normalizedTarget: string | undefined;
  if (proxyTarget !== undefined) {
    var targetUrl: URL;
    try {
      targetUrl = new URL(proxyTarget);
    } catch (_err) {
      throw new Error("proxy_target must be an http(s) URL");
    }
    if (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:") {
      throw new Error("proxy_target must be an http(s) URL");
    }
    normalizedTarget = targetUrl.origin;
  }

  var abs: string;
  if (path === undefined || path === null || path.trim() === "") {
    if (normalizedTarget === undefined) {
      throw new Error("start_grab_session requires either 'path' (to a DESIGN.md file) or 'proxy_target' (a running local dev server).");
    }
    var tempDesignPath = join(tmpdir(), "raven-grab-design-" + randomBytes(8).toString("hex") + ".md");
    writeFileSync(tempDesignPath, "# Design\n\n## Tokens\n\n", "utf8");
    abs = tempDesignPath;
  } else {
    abs = resolve(path);
    if (!designFileExists(abs)) {
      throw new Error("DESIGN.md not found at " + abs);
    }
  }

  designFile = pinFile(abs, options && options.checkedFile);
  var key = randomBytes(32).toString("hex");
  var projectName = grabProjectName();
  resetProxyCookieJar();

  var server = createServer(function (req, res) {
    void handleGrabRequest(abs, key, req, res, normalizedTarget, role);
  });

  // Dev servers talk to their client over a WebSocket (Next/Turbopack HMR, Vite
  // HMR, RSC dev). Without an upgrade handler the request falls through to the
  // fetch()-based proxy above, which cannot upgrade, so the socket 502s in a
  // retry loop — and on Next 16 the client never finishes hydrating, leaving a
  // fully blank page with no console error. Pipe upgrades straight through.
  server.on("upgrade", function (req, socket, head) {
    proxyGrabUpgrade(normalizedTarget, req, socket, head);
  });

  var motionState = normalizedTarget && !proxyCaptureOnly(normalizedTarget) && options && options.motion
    ? newGrabMotionState(options.motion, normalizedTarget)
    : undefined;
  if (motionState) await refreshMotionTaste(motionState);

  var actualPort = 0;
  try {
    await new Promise<void>(function (resolveListen, rejectListen) {
      server.once("error", rejectListen);
      server.listen(port || 0, "127.0.0.1", function () {
        server.off("error", rejectListen);
        resolveListen();
      });
    });
    var address = server.address();
    actualPort = typeof address === "object" && address ? address.port : port || 0;
    currentSession = {
      server: server,
      port: actualPort,
      key: key,
      path: abs,
      projectName: projectName,
      mode: "server",
      proxyTarget: normalizedTarget,
      role: role,
      queue: [],
      waiters: [],
      layersSnapshot: Object.create(null),
      templateValidation: Object.create(null),
      operations: [],
      currentBatchId: null,
      nextSequence: 1,
      batchCommits: Object.create(null),
      attachments: new Map(),
      ...(motionState ? { motion: motionState } : {})
    };
  } catch (err) {
    if (server.listening) {
      await new Promise<void>(function (resolveClose) {
        server.close(function () { resolveClose(); });
      });
    }
    var errCode = err instanceof Error ? (err as any).code : undefined;
    if (errCode !== "EPERM") {
      throw err;
    }
    actualPort = port || allocateShimPort();
    installFetchShim();
    currentSession = {
      server: server,
      port: actualPort,
      key: key,
      path: abs,
      projectName: projectName,
      mode: "shim",
      role: role,
      queue: [],
      waiters: [],
      layersSnapshot: Object.create(null),
      templateValidation: Object.create(null),
      operations: [],
      currentBatchId: null,
      nextSequence: 1,
      batchCommits: Object.create(null),
      attachments: new Map()
    };
  }

  var mode = currentSession.mode;
  var warning = mode === "shim"
    ? "Sandboxed environment: no real HTTP server is listening — the bridge only answers in-process fetch() calls. A browser cannot reach this session."
    : undefined;
  if (warning && normalizedTarget) {
    warning += " proxy_target is ignored in shim mode.";
  }
  if (!warning && mode === "server" && normalizedTarget && proxyCaptureOnly(normalizedTarget)) {
    // Say the real boundary out loud rather than implying isolation the bridge
    // does not have: the proxied page is served from this origin, so its own
    // scripts can read the overlay's key and call the routes it unlocks. The
    // authoring routes are already withheld while proxying and the DESIGN.md path
    // is withheld from /tokens, but the token names and values are readable.
    warning = "Proxy mode is capture-only: measure and grab a third-party page, then map what you grabbed onto your own tokens. The authoring surface — templates, layers, batch edits and the agent watcher — is withheld while proxying and its controls will not work. The reason is that the proxied page is served from this bridge's own origin, so scripts on that page can both read your DESIGN.md token names and values and post their own selections and instructions into the grab queue, which get_grabbed_elements will hand to your agent as if you had grabbed them. Raven withholds the file path and every authoring route, but treat what comes back from a proxied grab as untrusted input, and proxy sites you would be comfortable showing your token list to.";
  }
  if (!warning && mode === "server" && normalizedTarget) {
    // The loopback counterpart has to say the OPPOSITE out loud, or an agent
    // that learned "proxy means capture-only" from the line above strands the
    // session waiting on nothing — or worse, refuses to wait for the commit
    // that is now coming.
    warning = "Proxying the user's own loopback server: the full authoring surface (templates, layers, batch edits, the agent watcher) is served, exactly as in a script-tag local session. Wait for batchCommit as usual.";
  }
  var bridgeUrl = "http://127.0.0.1:" + actualPort;
  // Watcher only exists in server mode — shim has no HTTP listener for curl to
  // reach — and NOT while capture-only proxying, where /agent/wait is one of the
  // withheld routes. Handing back a wait_url that 404s is worse than handing
  // back none: the agent polls a dead URL and reads the silence as "nothing
  // grabbed yet". A loopback proxy serves /agent/wait, so it gets the URL.
  var waitUrl = mode === "server" && !proxyCaptureOnly(normalizedTarget) ? bridgeUrl + "/agent/wait?key=" + key + "&timeout_ms=240000" : "";
  var watchCommand = waitUrl
    ? "f=0; while :; do r=$(curl -sf '" + waitUrl + "') || { f=$((f+1)); [ \"$f\" -ge 5 ] && exit 1; sleep 2; continue; }; f=0; if [ -n \"$r\" ] && { ! printf '%s' \"$r\" | grep -q '\"count\": 0' || printf '%s' \"$r\" | grep -q '\"batchCommit\"'; }; then printf '%s\\n' \"$r\"; exit 0; fi; done"
    : "";
  return {
    port: actualPort,
    url: bridgeUrl,
    script_tag: grabConfigTag(role, projectName, bridgeUrl) + '<script src="http://127.0.0.1:' + actualPort + '/raven-grab.js?key=' + key + '"></script>',
    wait_url: waitUrl,
    watch_command: watchCommand,
    path: abs,
    project_name: projectName,
    raven_version: RAVEN_VERSION,
    mode: mode,
    destination: {
      active: "agent-session",
      component_requests: "Overlay component requests are delivered to this live agent session. Drain them with get_grabbed_elements.",
      team_setup: "For team routing, host an endpoint with the semantics of web/app/api/component-request/route.ts, set COMPONENT_REQUEST_GITHUB_REPO=<owner/repo>, and optionally set COMPONENT_REQUEST_GITHUB_TOKEN with issues:write scope to create structured issues automatically. Without the token, the overlay opens a prefilled new-issue link; with neither environment variable, it falls back to a copy packet; point RavenGrabConfig.componentRequestEndpoint at the hosted endpoint."
    },
    proxy_target: mode === "server" ? normalizedTarget : undefined,
    warning: warning
  };
}

export async function stopGrabSession(): Promise<{ stopped: boolean }> {
  if (!currentSession) return { stopped: false };

  var session = currentSession;
  currentSession = null;
  stopGrabMotion(session.motion);
  resetProxyCookieJar();
  session.waiters.splice(0).forEach(function (resolveItems) {
    resolveItems({ count: 0, elements: [] });
  });

  if (session.mode === "shim") {
    uninstallFetchShim();
  }

  try {
    await new Promise<void>(function (resolveClose) {
      session.server.close(function () {
        resolveClose();
      });
    });
  } catch (_err) {
    // Shim mode may never have listened; ignore close errors and continue.
  }

  return { stopped: true };
}

export async function getGrabbedElements(timeoutMs?: number): Promise<GrabBridgeDrainResult> {
  if (!currentSession) {
    throw new Error("No active grab session");
  }

  // Pin the session for the whole call. A drain with timeout_ms can block for
  // minutes, so anything that asks "was this proxied?" AFTER the await is
  // reading a global a concurrent start_grab_session may already have replaced
  // — classifying session A's selections by session B's mode, in either
  // direction: a proxied capture told to wait for a batchCommit that cannot
  // arrive, or a local edit told the grab was the outcome. The drain helpers
  // below already take the pinned session; the mode has to travel with the
  // result for exactly the same reason.
  var session = currentSession;
  var result: GrabBridgeDrainResult;
  if (hasDrainableChanges(session)) {
    result = drainCurrentQueue(session);
  } else if (!timeoutMs || timeoutMs <= 0) {
    result = { count: 0, elements: [] };
  } else {
    result = await waitForGrabItems(session, timeoutMs);
  }
  // captureOnly is the field the drain protocol actually keys on: proxyMode
  // says HOW the page is served, captureOnly says whether a batchCommit can
  // ever arrive. A loopback proxy is proxyMode true, captureOnly false — wait
  // for the commit exactly as in a local session.
  return {
    ...result,
    proxyMode: Boolean(session.proxyTarget),
    captureOnly: proxyCaptureOnly(session.proxyTarget)
  };
}

// Whether the session that is live RIGHT NOW is proxying. Note proxying no
// longer implies capture-only — a loopback proxy keeps its authoring routes
// and finishes at a batchCommit like a local session; only a third-party
// upstream has no commit to wait for. Safe only where no await separates this
// call from the thing it describes — to classify a drain, read `captureOnly`
// off the drain result, which is pinned to the session the selections
// actually came from.
export function isProxyGrabSession(): boolean {
  return Boolean(currentSession && currentSession.proxyTarget);
}

export function queueGrabSelection(selection: unknown): GrabBridgeSelection {
  if (!currentSession) {
    throw new Error("No active grab session");
  }

  if (pendingChangeCount(currentSession) >= MAX_QUEUE_LENGTH) {
    throw new Error("Grab queue is full (" + MAX_QUEUE_LENGTH + "); drain with get_grabbed_elements");
  }
  var parsed = GrabPayloadSchema.parse(selection);
  var attachments = parsed.attachments === undefined ? undefined : parsed.attachments.map(function (attachment) {
    var record = currentSession!.attachments.get(attachment.id);
    if (!record) throw new Error("attachment " + attachment.id + " not found; re-drop it");
    return record;
  });
  var now = new Date().toISOString();
  var batch = nextChangePosition(currentSession);
  var payload = { ...parsed } as Record<string, unknown>;
  if (attachments !== undefined) payload.attachments = attachments;
  var item: GrabBridgeSelection = {
    id: randomBytes(16).toString("hex"),
    batchId: batch.batchId,
    sequence: batch.sequence,
    kind: "style",
    target: parsed.selector,
    payload: payload,
    state: "sent",
    selector: parsed.selector,
    html: parsed.html,
    rect: parsed.rect,
    styles: parsed.styles,
    tokens: parsed.tokens,
    stateStyles: parsed.stateStyles,
    tokenIntents: parsed.tokenIntents,
    styleEdits: parsed.styleEdits,
    textEdit: parsed.textEdit,
    instruction: parsed.instruction,
    intent: parsed.intent,
    userNotes: parsed.userNotes,
    componentRequest: parsed.componentRequest,
    componentName: parsed.componentName,
    filePath: parsed.filePath,
    line: parsed.line,
    column: parsed.column,
    receivedAt: now,
    updatedAt: now
  };
  if (parsed.multiSelect !== undefined) item.multiSelect = parsed.multiSelect;
  if (attachments !== undefined) item.attachments = attachments;
  if (parsed.imageTarget !== undefined) item.imageTarget = parsed.imageTarget;
  supersedeOlderStyleProperties(currentSession, item);
  currentSession.queue.push(item);
  resolveWaiters(currentSession);
  return item;
}

export function getPageTemplate(page: string): { templateId: string; page: string; slots: Array<TemplateSlot & { orphaned?: boolean; validated?: false }>; validation: TemplateValidationResult[] | null } {
  var session = requireGrabSession();
  var raw = readDesignFile();
  var parsed = parseDesignMd(raw);
  var templates = objectNode(parsed.frontmatter.templates);
  var templateIds = Object.keys(templates);
  var templateId = "default";
  var slotNode: DesignMdNode = {};
  for (var i = 0; i < templateIds.length; i++) {
    var candidateId = templateIds[i];
    var candidate = objectNode(templates[candidateId]);
    var pages = objectNode(candidate.pages);
    var pageKey = encodePageKey(page);
    if (pages[pageKey] !== undefined) {
      templateId = candidateId;
      var storedSlots = objectNode(pages[pageKey]).slots;
      if (typeof storedSlots === "string") {
        try {
          slotNode = objectNode(JSON.parse(storedSlots));
        } catch (_err) {
          slotNode = {};
        }
      } else {
        slotNode = objectNode(storedSlots);
      }
      break;
    }
  }
  var validation = session.templateValidation[page] || null;
  var slots = Object.keys(slotNode).map(function (slotId) {
    var stored = objectNode(slotNode[slotId]);
    var slot: TemplateSlot & { orphaned?: boolean; validated?: false } = {
      slotId: slotId,
      selector: typeof stored.selector === "string" ? stored.selector : "",
      role: stored.role === "flexible" ? "flexible" : "fixed"
    };
    if (typeof stored.note === "string") slot.note = stored.note;
    if (!validation) {
      slot.validated = false;
    } else {
      var result = validation.find(function (entry) { return entry.slotId === slotId && entry.selector === slot.selector; });
      if (result && !result.resolved) slot.orphaned = true;
    }
    return slot;
  });
  return { templateId: templateId, page: page, slots: slots, validation: validation };
}

export function setTemplateSlots(page: string, templateId: string, slots: unknown): { saved: true; count: number } {
  var session = requireGrabSession();
  var parsedSlots = z.array(TemplateSlotSchema).parse(slots);
  if (!/^[A-Za-z0-9_-]+$/.test(templateId)) {
    throw new Error("templateId must contain only letters, digits, hyphens, and underscores: " + templateId);
  }
  var slotValues: DesignMdNode = Object.create(null);
  for (var i = 0; i < parsedSlots.length; i++) {
    var parsedSlot = parsedSlots[i];
    var slotId = parsedSlot.slotId;
    if (slotId === "__proto__" || slotId === "constructor" || slotId === "prototype") {
      throw new Error("slotId is not allowed: " + slotId);
    }
    if (Object.prototype.hasOwnProperty.call(slotValues, slotId)) {
      throw new Error("Duplicate slotId: " + slotId);
    }
    var slotValue: DesignMdNode = { role: parsedSlot.role, selector: parsedSlot.selector };
    if (parsedSlot.note !== undefined) slotValue.note = parsedSlot.note;
    slotValues[slotId] = slotValue;
  }
  updateDesignMd(session.path, {
    set: {
      group: "templates",
      name: templateId + ".pages." + encodePageKey(page) + ".slots",
      value: JSON.stringify(slotValues)
    }
  }, readDesignFile, designFileIo);
  return { saved: true, count: parsedSlots.length };
}

export function listTemplates(): Array<{ templateId: string; pages: string[] }> {
  var session = requireGrabSession();
  var parsed = parseDesignMd(readDesignFile());
  var templates = objectNode(parsed.frontmatter.templates);
  return Object.keys(templates).map(function (templateId) {
    return { templateId: templateId, pages: Object.keys(objectNode(objectNode(templates[templateId]).pages)).map(decodePageKey) };
  });
}

export function setComponent(artifact: unknown): { saved: true; componentId: string } {
  var session = requireGrabSession();
  var parsed = ComponentArtifactSchema.parse(artifact);
  if (parsed.componentId === "__proto__" || parsed.componentId === "constructor" || parsed.componentId === "prototype") {
    throw new Error("componentId is not allowed: " + parsed.componentId);
  }
  var record: DesignMdNode = {
    name: parsed.name,
    page: parsed.page,
    rootSelector: parsed.rootSelector,
    subtree: JSON.stringify(parsed.subtree),
    capturedAt: parsed.capturedAt || new Date().toISOString()
  };
  if (parsed.note !== undefined) record.note = parsed.note;
  updateDesignMd(session.path, {
    set: {
      group: "components",
      name: parsed.componentId,
      value: JSON.stringify(record)
    }
  }, readDesignFile, designFileIo);
  return { saved: true, componentId: parsed.componentId };
}

export function listComponents(page?: string): Array<{ componentId: string; name: string; page: string; rootSelector: string }> {
  var session = requireGrabSession();
  var parsed = parseDesignMd(readDesignFile());
  var components = objectNode(parsed.frontmatter.components);
  return Object.keys(components).map(function (componentId) {
    var raw = components[componentId];
    var stored: DesignMdNode = {};
    if (typeof raw === "string") {
      try { stored = objectNode(JSON.parse(raw)); } catch (_err) { stored = {}; }
    } else {
      stored = objectNode(raw);
    }
    return {
      componentId: componentId,
      name: typeof stored.name === "string" ? stored.name : componentId,
      page: typeof stored.page === "string" ? stored.page : "",
      rootSelector: typeof stored.rootSelector === "string" ? stored.rootSelector : ""
    };
  }).filter(function (entry) {
    return !page || entry.page === page;
  });
}

export function getComponent(componentId: string): { componentId: string; name: string; page: string; rootSelector: string; subtree: ComponentSubtree | null; note?: string; capturedAt?: string } {
  var session = requireGrabSession();
  var parsed = parseDesignMd(readDesignFile());
  var components = objectNode(parsed.frontmatter.components);
  if (components[componentId] === undefined) {
    throw new Error("Component not found: " + componentId);
  }
  var raw = components[componentId];
  var stored: DesignMdNode = {};
  if (typeof raw === "string") {
    try { stored = objectNode(JSON.parse(raw)); } catch (_err) { stored = {}; }
  } else {
    stored = objectNode(raw);
  }
  var subtree: ComponentSubtree | null = null;
  if (typeof stored.subtree === "string") {
    try { subtree = JSON.parse(stored.subtree) as ComponentSubtree; } catch (_err) { subtree = null; }
  } else if (stored.subtree && typeof stored.subtree === "object") {
    subtree = stored.subtree as unknown as ComponentSubtree;
  }
  var result: { componentId: string; name: string; page: string; rootSelector: string; subtree: ComponentSubtree | null; note?: string; capturedAt?: string } = {
    componentId: componentId,
    name: typeof stored.name === "string" ? stored.name : componentId,
    page: typeof stored.page === "string" ? stored.page : "",
    rootSelector: typeof stored.rootSelector === "string" ? stored.rootSelector : "",
    subtree: subtree
  };
  if (typeof stored.note === "string") result.note = stored.note;
  if (typeof stored.capturedAt === "string") result.capturedAt = stored.capturedAt;
  return result;
}

export function getGrabLayers(page?: string): unknown {
  var session = requireGrabSession();
  if (page !== undefined) return session.layersSnapshot[page] || null;
  return Object.keys(session.layersSnapshot).map(function (key) { return session.layersSnapshot[key]; });
}

export function moveGrabLayer(intent: unknown): GrabOperation {
  var parsed = LayersIntentSchema.parse(intent);
  return createGrabOperation(parsed, parsed.measuredRects.length > 0 ? "previewed" : "proposed");
}

export function getGrabOperation(operationId?: string, mark?: "applied" | "rejected", batch?: boolean): GrabOperation | GrabBridgeSelection | GrabOperation[] | GrabBatchResult {
  var session = requireGrabSession();
  if (batch) {
    if (operationId || mark) throw new Error("batch cannot be combined with operation_id or mark");
    return getGrabBatch(session);
  }
  if (!operationId) {
    if (mark) throw new Error("operationId is required when mark is provided");
    return session.operations.slice();
  }
  var operation: GrabOperation | GrabBridgeSelection | undefined = session.operations.find(function (item) { return item.id === operationId; });
  if (!operation) operation = session.queue.find(function (item) { return item.id === operationId; });
  if (!operation) throw new Error("Grab change not found: " + operationId);
  if (mark) {
    if (operation.kind === "reorder") {
      if (operation.state !== "previewed") {
        throw new Error("Only previewed operations can be marked applied or rejected");
      }
      if (mark === "applied") assertPriorReordersResolved(session, operation);
    } else if (operation.state !== "sent") {
      throw new Error("Only sent style changes can be marked applied or rejected");
    }
    operation.state = mark;
    operation.updatedAt = new Date().toISOString();
    if (operation.kind === "reorder" && mark === "rejected") rejectDependentReorders(session, operation);
  }
  return operation;
}

export function currentGrabBatch(batchId?: string): GrabBatchResult {
  return getGrabBatch(requireGrabSession(), batchId);
}

function requireGrabSession(): BridgeSession {
  if (!currentSession) throw new Error("No active grab session");
  return currentSession;
}

function objectNode(value: unknown): DesignMdNode {
  return value && typeof value === "object" && !Array.isArray(value) ? value as DesignMdNode : {};
}

function encodePageKey(page: string): string {
  return encodeURIComponent(page).replace(/\./g, "%2E");
}

function decodePageKey(page: string): string {
  return decodeURIComponent(page);
}

function nextChangePosition(session: BridgeSession): { batchId: string; sequence: number } {
  if (!session.currentBatchId || session.batchCommits[session.currentBatchId]) {
    session.currentBatchId = randomBytes(16).toString("hex");
    session.nextSequence = 1;
  }
  var result = { batchId: session.currentBatchId, sequence: session.nextSequence };
  session.nextSequence += 1;
  return result;
}

function createGrabOperation(intent: LayersIntent, state: GrabOperationState): GrabOperation {
  var session = requireGrabSession();
  var now = new Date().toISOString();
  var batch = nextChangePosition(session);
  var target = intent.fromSelector || (intent.baselineOrder && intent.baselineOrder[intent.fromIndex]) || intent.orderedSelectors[intent.toIndex];
  var operation: GrabOperation = {
    id: randomBytes(16).toString("hex"),
    batchId: batch.batchId,
    sequence: batch.sequence,
    kind: "reorder",
    target: target,
    payload: intent,
    state: state,
    intent: intent,
    receivedAt: now,
    updatedAt: now
  };
  session.operations.push(operation);
  if (session.operations.length > MAX_QUEUE_LENGTH) session.operations.splice(0, session.operations.length - MAX_QUEUE_LENGTH);
  return operation;
}

function styleProperties(item: GrabBridgeSelection): string[] {
  var properties: string[] = [];
  var edits = item.payload.styleEdits;
  if (Array.isArray(edits)) {
    for (var i = 0; i < edits.length; i++) {
      var edit = edits[i] as { property?: unknown };
      if (typeof edit.property === "string" && properties.indexOf(edit.property) === -1) properties.push(edit.property);
    }
  }
  var intents = item.payload.tokenIntents;
  if (Array.isArray(intents)) {
    for (var j = 0; j < intents.length; j++) {
      var intent = intents[j] as { property?: unknown };
      if (typeof intent.property === "string" && properties.indexOf(intent.property) === -1) properties.push(intent.property);
    }
  }
  return properties;
}

// A newer shorthand covers the older sides it sets (box model §2: a `padding`
// edit replaces earlier `padding-right`). A side never covers its shorthand.
var BOX_SHORTHAND_SIDES: Record<string, string[]> = {
  padding: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
  margin: ["margin-top", "margin-right", "margin-bottom", "margin-left"],
  "border-width": ["border-top-width", "border-right-width", "border-bottom-width", "border-left-width"]
};

function styleCoveredBy(newestProperties: string[], property: string): boolean {
  if (newestProperties.indexOf(property) !== -1) return true;
  return newestProperties.some(function (newer) {
    var sides = BOX_SHORTHAND_SIDES[newer];
    return !!sides && sides.indexOf(property) !== -1;
  });
}

function supersedeOlderStyleProperties(session: BridgeSession, newest: GrabBridgeSelection): void {
  var newestProperties = styleProperties(newest);
  if (newestProperties.length === 0) return;
  for (var i = 0; i < session.queue.length; i++) {
    var older = session.queue[i];
    if (older.batchId !== newest.batchId || older.target !== newest.target || older.state !== "sent") continue;
    var olderProperties = styleProperties(older);
    var collisions = olderProperties.filter(function (property) { return styleCoveredBy(newestProperties, property); });
    if (collisions.length === 0) continue;
    older.supersededProperties = (older.supersededProperties || []).concat(collisions.filter(function (property) {
      return !older.supersededProperties || older.supersededProperties.indexOf(property) === -1;
    }));
    if (olderProperties.length > 0 && olderProperties.every(function (property) { return older.supersededProperties!.indexOf(property) !== -1; })) {
      older.state = "superseded";
    }
    older.updatedAt = newest.receivedAt;
  }
}

function assertPriorReordersResolved(session: BridgeSession, operation: GrabOperation): void {
  if (!session.batchCommits[operation.batchId]) return;
  var parents = layerIntentParentKeys(operation.payload);
  var prior = session.operations.find(function (candidate) {
    if (candidate.batchId !== operation.batchId || candidate.sequence >= operation.sequence) return false;
    if (candidate.state === "applied" || candidate.state === "rejected") return false;
    var candidateParents = layerIntentParentKeys(candidate.payload);
    return parents.some(function (parent) { return candidateParents.indexOf(parent) !== -1; });
  });
  if (prior) throw new Error("Apply same-parent reorders by sequence; resolve " + prior.id + " first");
}

function rejectDependentReorders(session: BridgeSession, operation: GrabOperation): void {
  if (!session.batchCommits[operation.batchId]) return;
  var parents = layerIntentParentKeys(operation.payload);
  for (var i = 0; i < session.operations.length; i++) {
    var dependent = session.operations[i];
    if (dependent.batchId !== operation.batchId || dependent.sequence <= operation.sequence) continue;
    if (dependent.state === "applied" || dependent.state === "rejected") continue;
    var dependentParents = layerIntentParentKeys(dependent.payload);
    if (!parents.some(function (parent) { return dependentParents.indexOf(parent) !== -1; })) continue;
    dependent.state = "rejected";
    dependent.updatedAt = operation.updatedAt;
  }
}

function isPendingChange(change: GrabOperation | GrabBridgeSelection): boolean {
  return change.state !== "applied" && change.state !== "rejected" && change.state !== "superseded";
}

function allChanges(session: BridgeSession): Array<GrabOperation | GrabBridgeSelection> {
  return ([] as Array<GrabOperation | GrabBridgeSelection>).concat(session.operations, session.queue).sort(function (a, b) {
    return a.batchId === b.batchId ? a.sequence - b.sequence : a.batchId.localeCompare(b.batchId);
  });
}

function getGrabBatch(session: BridgeSession, batchId?: string): GrabBatchResult {
  var selectedBatchId = batchId || session.currentBatchId;
  var changes = selectedBatchId ? allChanges(session).filter(function (change) { return change.batchId === selectedBatchId; }) : [];
  var commit = selectedBatchId ? session.batchCommits[selectedBatchId] : undefined;
  return {
    batchId: selectedBatchId,
    committedAt: commit ? commit.committedAt : null,
    changes: changes,
    pending: changes.filter(isPendingChange)
  };
}

function commitGrabBatch(batchId?: string): { committed: true; batchId: string; committedAt: string; count: number } {
  var session = requireGrabSession();
  var selectedBatchId = batchId || session.currentBatchId;
  if (!selectedBatchId) throw new Error("No grab batch to commit");
  var batch = getGrabBatch(session, selectedBatchId);
  if (batch.changes.length === 0) throw new Error("Grab batch not found: " + selectedBatchId);
  var existing = session.batchCommits[selectedBatchId];
  var committedAt = existing ? existing.committedAt : new Date().toISOString();
  if (!existing) {
    session.batchCommits[selectedBatchId] = { batchId: selectedBatchId, committedAt: committedAt };
    resolveWaiters(session);
  }
  return { committed: true, batchId: selectedBatchId, committedAt: committedAt, count: batch.pending.length };
}

function persistFixedMove(intent: LayersIntent): void {
  var session = requireGrabSession();
  var templateId = getPageTemplate(intent.page).templateId;
  var parsed = parseDesignMd(readDesignFile());
  var templates = objectNode(parsed.frontmatter.templates);
  var pages = objectNode(objectNode(templates[templateId]).pages);
  var pageKey = encodePageKey(intent.page);
  var stored = objectNode(pages[pageKey]).fixedMoves;
  var fixedMoves: unknown[] = [];
  if (typeof stored === "string") {
    var decoded = JSON.parse(stored);
    if (!Array.isArray(decoded)) throw new Error("Stored fixedMoves must be an array");
    fixedMoves = decoded;
  } else if (Array.isArray(stored)) {
    fixedMoves = stored.slice();
  } else if (stored !== undefined) {
    throw new Error("Stored fixedMoves must be an array");
  }
  var record: Record<string, unknown> = {
    selector: intent.fromSelector || intent.orderedSelectors[intent.toIndex],
    from: intent.fromIndex,
    to: intent.toIndex,
    note: intent.note || "",
    at: new Date().toISOString(),
    operation: intent.operation,
    parent: layerIntentPrimaryParent(intent)
  };
  if (intent.operation === "reparent") {
    record.fromParent = intent.fromParentSelector;
    record.toParent = intent.toParentSelector;
  }
  fixedMoves.push(record);
  updateDesignMd(session.path, {
    set: {
      group: "templates",
      name: templateId + ".pages." + pageKey + ".fixedMoves",
      value: JSON.stringify(fixedMoves)
    }
  }, readDesignFile, designFileIo);
}

function notifyFixedMove(intent: LayersIntent): void {
  var webhook = process.env.RAVEN_GRAB_NOTIFY_WEBHOOK;
  if (!webhook) return;
  // ponytail: This webhook is a stub; a real Slack integration is the production upgrade path.
  try {
    void fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "fixed-layer-move",
        page: intent.page,
        operation: intent.operation,
        selector: intent.fromSelector || intent.orderedSelectors[intent.toIndex],
        from: intent.fromIndex,
        to: intent.toIndex,
        parent: layerIntentPrimaryParent(intent),
        fromParent: intent.operation === "reparent" ? intent.fromParentSelector : undefined,
        toParent: intent.operation === "reparent" ? intent.toParentSelector : undefined,
        note: intent.note || ""
      })
    }).catch(function (err) {
      console.error("[Raven Grab] fixed-layer-move webhook failed", err);
    });
  } catch (err) {
    console.error("[Raven Grab] fixed-layer-move webhook failed", err);
  }
}

/**
 * A loopback server can be reached by a NAME as well as by an address. An
 * attacker who serves `rebind.example` and then re-points its DNS at 127.0.0.1
 * gets a page whose origin the browser genuinely believes is the same as this
 * bridge's: `Origin` and `Host` agree, `Sec-Fetch-Site` legitimately says
 * `same-origin`, and every same-site check below answers yes. That page could
 * then read the overlay script — capability key and all — and pull the proxied
 * site's Strict cookies through the proxy. Binding to 127.0.0.1 does not stop
 * it, because the connection really does arrive on the loopback interface.
 *
 * The Host header is the one thing rebinding cannot hide: the browser sends the
 * name the page was loaded from. Nothing Raven issues ever uses a name other
 * than the two below, so anything else is not ours.
 */
function isLoopbackHost(hostHeader: string, port: number): boolean {
  return hostHeader === "127.0.0.1:" + port || hostHeader === "localhost:" + port;
}

/**
 * Whether a proxied session is capture-only. ONE function owns this rule —
 * route withholding, the injected `authoring` flag, the session warning, the
 * wait_url, and the drain's `captureOnly` field all call it, because a preview
 * computed by a different rule than the action is the takedown-confirm defect
 * over again: the overlay would advertise authoring the routes then refuse.
 *
 * A proxy of the designer's OWN loopback dev server keeps the authoring
 * surface. The trust boundary is identical to a script-tag local session: on
 * their own page the overlay's key already sits in the DOM next to whatever
 * scripts that page loads, so withholding authoring there protects nothing and
 * silently kills drag, layers, templates, and commits in the standard
 * proxy-the-preview flow. Third-party sites stay capture-only.
 *
 * The judgment is the HOSTNAME LITERAL the caller typed, never DNS: a public
 * name that happens to resolve to 127.0.0.1 (the rebinding shape the Host
 * check above exists for) is not loopback here. Exact match against the three
 * spellings dev servers actually print — no subdomains (`foo.localhost` is
 * refused), no other 127.x addresses. Anything unparseable is capture-only:
 * fail closed. That catch has no reachable trigger through the public API —
 * startGrabSession already normalizes proxy_target to `new URL(...).origin`
 * and throws on anything unparseable, so every stored proxyTarget re-parses.
 * It stays as belt-and-braces for a caller this module cannot see, and no
 * test pretends it is load-bearing.
 */
function proxyCaptureOnly(proxyTarget: string | undefined): boolean {
  if (!proxyTarget) return false;
  try {
    var hostname = new URL(proxyTarget).hostname;
    return hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "[::1]";
  } catch (_err) {
    return true;
  }
}

async function handleGrabRequest(designMdPath: string, key: string, req: IncomingMessage, res: ServerResponse, proxyTarget?: string, role: GrabRole = "consumer"): Promise<void> {
  var method = req.method || "GET";
  var requestUrl = req.url || "/";
  if (currentSession && !isLoopbackHost(String(req.headers.host || ""), currentSession.port)) {
    // 421 is the honest code — this server is not authoritative for that name —
    // and it is what closes DNS rebinding for the whole HTTP surface at once,
    // authoring routes included.
    res.statusCode = 421;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Raven Grab serves 127.0.0.1 only");
    return;
  }
  var pathname = new URL(requestUrl, "http://127.0.0.1").pathname;
  var bridgeRoute = pathname === "/raven-grab.js" || pathname === "/tokens" || pathname === "/grab" || pathname === "/attachment" || pathname === "/batch" || pathname === "/batch-commit" || pathname === "/agent/wait"
    || pathname === "/template" || pathname === "/template-validation" || pathname === "/components" || pathname === "/layers" || pathname === "/layers-intent" || pathname === "/layers-operation"
    || isMotionRoute(pathname);
  var withheldRoute = false;
  if (proxyTarget && bridgeRoute) {
    // A proxied page runs same-origin with the overlay, so every route the key
    // unlocks is reachable by that page's own scripts. Two consequences, both
    // handled here. First, only the three routes the overlay actually needs are
    // served while proxying — the authoring surface (layer moves, template and
    // component writes, batch commits) stays off a third-party origin entirely.
    // Second, /tokens and /components are ordinary paths a real site may own, so
    // a request without the key is not ours: forward it upstream instead of
    // answering 403 and breaking the site the designer came to measure.
    var overlayRoute = pathname === "/raven-grab.js" || pathname === "/tokens" || pathname === "/grab" || pathname === "/attachment";
    var keyed = new URL(requestUrl, "http://127.0.0.1").searchParams.get("key") === key;
    if (proxyCaptureOnly(proxyTarget)) {
      bridgeRoute = overlayRoute && keyed;
      // A withheld route that still carries the right key is Raven's own traffic,
      // and forwarding it was strictly worse than refusing it: the overlay's layer
      // move went to the proxied site as an authenticated POST carrying its session
      // cookie and Raven's capability key, so a site that happens to own /layers
      // could be made to act on a request the designer never issued. Answer here.
      withheldRoute = !overlayRoute && keyed;
    } else {
      // A loopback upstream is the designer's own dev server, so the full
      // authoring surface stays served — see proxyCaptureOnly for the trust
      // argument. The key requirement stays for every bridge path: an un-keyed
      // request for /tokens or /components may be the proxied app's own route,
      // and it forwards upstream exactly as in capture-only mode.
      bridgeRoute = keyed;
    }
  }
  // OPTIONS was excluded from forwarding wholesale, which meant every upstream
  // preflight got Raven's own 204 advertising GET/POST and Content-Type. Any real
  // cross-origin API on the proxied site — anything sending Authorization, or a
  // PUT or DELETE — was refused by a response the site never sent. Only the
  // bridge's own routes answer OPTIONS locally.
  if (proxyTarget && !bridgeRoute && !withheldRoute) {
    await proxyGrabRequest(proxyTarget, key, method, requestUrl, req, res, role);
    return;
  }
  if (withheldRoute) {
    setCorsHeaders(res);
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Not available while proxying a third-party site");
    return;
  }
  if (isMotionRoute(pathname)) {
    await handleMotionRequest(key, method, requestUrl, req, res);
    return;
  }
  if (method === "POST" && pathname === "/attachment") {
    if (new URL(requestUrl, "http://127.0.0.1").searchParams.get("key") !== key) {
      setCorsHeaders(res);
      res.statusCode = 403;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("Forbidden");
      return;
    }
    if (!currentSession) {
      var unavailableAttachment = jsonResponse(503, { error: "No active grab session" });
      setCorsHeaders(res);
      res.statusCode = unavailableAttachment.status;
      res.setHeader("Content-Type", unavailableAttachment.headers["Content-Type"]);
      res.end(unavailableAttachment.body);
      return;
    }
    // A declared length above the cap is refused on the header alone; waiting
    // for a body that may never arrive would hold the connection open.
    var declaredLength = Number(req.headers["content-length"]);
    var attachmentBody = Number.isFinite(declaredLength) && declaredLength > MAX_ATTACHMENT_BODY_BYTES ? null : await readAttachmentBody(req);
    var attachmentResult = attachmentBody === null
      ? jsonResponse(413, { error: "Request body exceeds " + MAX_ATTACHMENT_BODY_BYTES + " bytes" })
      : buildAttachmentResponse(key, requestUrl, String(req.headers["content-type"] || ""), attachmentBody);
    setCorsHeaders(res);
    if (attachmentBody === null) {
      // The rest of an oversized body is drained and discarded; the socket
      // closes after the request ends, or after a bounded wait when a client
      // declares a length it never sends.
      res.setHeader("Connection", "close");
      var overflowTimer = setTimeout(function () { req.destroy(); }, 5000);
      if (typeof overflowTimer.unref === "function") overflowTimer.unref();
      req.once("end", function () { clearTimeout(overflowTimer); });
      req.once("close", function () { clearTimeout(overflowTimer); });
    }
    res.statusCode = attachmentResult.status;
    for (var attachmentHeader in attachmentResult.headers) {
      res.setHeader(attachmentHeader, attachmentResult.headers[attachmentHeader]);
    }
    res.end(attachmentResult.body);
    return;
  }
  var bodyText = await readJsonBody(req).then(function (body) {
    return JSON.stringify(body);
  }).catch(function () {
    return "";
  });
  var result = await buildGrabResponse(designMdPath, key, method, requestUrl, bodyText);
  setCorsHeaders(res);
  res.statusCode = result.status;
  for (var headerName in result.headers) {
    res.setHeader(headerName, result.headers[headerName]);
  }
  if (result.file) {
    // Stream from the already-open descriptor (autoClose closes it on end or
    // error); a client that disconnects mid-body must release it too.
    var fileStream = createReadStream(result.file, result.fd !== undefined ? { fd: result.fd } : undefined);
    fileStream.once("error", function () { res.destroy(); });
    res.once("close", function () { fileStream.destroy(); });
    fileStream.pipe(res);
  } else {
    res.end(result.body);
  }
}

function isMotionRoute(pathname: string): boolean {
  return pathname === "/motion/suggest" || /^\/motion\/job\/[^/]*$/.test(pathname);
}

// Motion jobs (grab-motion.ts). Reached only as a bridge route: keyed on a loopback proxy, withheld
// above on a third-party one. Without a proxied page there is nothing to capture, so they answer 404.
async function handleMotionRequest(key: string, method: string, requestUrl: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  var send = function (status: number, value: unknown) {
    setCorsHeaders(res);
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(value));
  };
  if (method === "OPTIONS") { setCorsHeaders(res); res.statusCode = 204; res.end(); return; }
  var parsed = new URL(requestUrl, "http://127.0.0.1");
  if (parsed.searchParams.get("key") !== key) { send(403, { error: "Forbidden" }); return; }
  // Pinned: a job belongs to the session it started in.
  var session = currentSession;
  var motion = session ? session.motion : undefined;
  if (!session || !motion) { send(404, { error: "Motion needs a Grab session on your own dev server." }); return; }
  if (parsed.pathname === "/motion/suggest") {
    if (method !== "POST") { send(405, { error: "Use POST." }); return; }
    var body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (_err) {
      send(400, { error: "Send a JSON object." });
      return;
    }
    if (currentSession !== session) { send(404, { error: "The Grab session changed." }); return; }
    var started = await startMotionJob(motion, body, suggestMotion);
    send(started.status, started.body);
    return;
  }
  if (method !== "GET") { send(405, { error: "Use GET." }); return; }
  var id = parsed.pathname.slice("/motion/job/".length);
  if (!/^[0-9a-f]{16}$/.test(id)) { send(404, { error: "No such motion job." }); return; }
  var job = readMotionJob(motion, id);
  send(job.status, job.body);
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

var MAX_BODY_BYTES = 1024 * 1024;
var MAX_PROXY_BODY_BYTES = 25 * 1024 * 1024;
var MAX_QUEUE_LENGTH = 200;

function proxyGrabUpgrade(proxyTarget: string | undefined, req: IncomingMessage, socket: Duplex, head: Buffer): void {
  if (!proxyTarget) {
    socket.destroy();
    return;
  }
  // Read the live session target, not the one captured when the server started:
  // a same-host http->https upgrade moves it, and a WebSocket opened after that
  // upgrade was still dialling the original http origin, so the socket either
  // failed or carried the session in clear text.
  if (currentSession && currentSession.proxyTarget) proxyTarget = currentSession.proxyTarget;
  // The handshake has to prove it came from the proxied page before the session
  // jar is attached. It used to be waved through as "same-site by construction",
  // and the construction was false: a WebSocket open is not subject to CORS, so
  // any page anywhere can dial ws://127.0.0.1:<port> and — with the jar attached
  // unconditionally — have the bridge hand SameSite=Strict session cookies to
  // upstream on its behalf. The port is random, which is a speed bump and not a
  // boundary. Browsers always send Origin on an upgrade, so a mismatch is a
  // decisive signal; a missing Origin means a non-browser client, which is not
  // the attack this closes and which already needs local access to reach here.
  var upgradeOrigin = typeof req.headers.origin === "string" ? req.headers.origin : "";
  if (upgradeOrigin && currentSession) {
    var expectedOrigins = ["http://127.0.0.1:" + currentSession.port, "http://localhost:" + currentSession.port];
    if (expectedOrigins.indexOf(upgradeOrigin) === -1) {
      socket.destroy();
      return;
    }
  }
  var target = new URL(proxyTarget);
  var makeRequest = target.protocol === "https:" ? httpsRequest : httpRequest;
  // Same cookie boundary as the fetch path: the browser's localhost cookies never
  // travel upstream, and the session jar goes in their place.
  var upgradeHeaders = Object.assign({}, req.headers, { host: target.host }) as Record<string, unknown>;
  delete upgradeHeaders.cookie;
  // Same-site is now something the Origin check above established rather than
  // something assumed, so the jar can be released on those terms.
  var upgradeJar = proxyCookieHeader(new URL(req.url || "/", "http://127.0.0.1").pathname, target.protocol === "https:", false, false);
  if (upgradeJar) upgradeHeaders.cookie = upgradeJar;
  var upstream = makeRequest({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || (target.protocol === "https:" ? 443 : 80),
    method: req.method,
    path: req.url,
    headers: upgradeHeaders as any
  });
  upstream.on("upgrade", function (upstreamRes, upstreamSocket, upstreamHead) {
    var lines = ["HTTP/1.1 " + upstreamRes.statusCode + " " + (upstreamRes.statusMessage || "Switching Protocols")];
    for (var i = 0; i < upstreamRes.rawHeaders.length; i += 2) {
      lines.push(upstreamRes.rawHeaders[i] + ": " + upstreamRes.rawHeaders[i + 1]);
    }
    socket.write(lines.join("\r\n") + "\r\n\r\n");
    if (upstreamHead && upstreamHead.length) socket.write(upstreamHead);
    if (head && head.length) upstreamSocket.write(head);
    upstreamSocket.on("error", function () { socket.destroy(); });
    socket.on("error", function () { upstreamSocket.destroy(); });
    upstreamSocket.pipe(socket);
    socket.pipe(upstreamSocket);
  });
  upstream.on("response", function (upstreamRes) {
    // Upstream refused the upgrade — mirror its status instead of hanging.
    socket.write("HTTP/1.1 " + upstreamRes.statusCode + " " + (upstreamRes.statusMessage || "") + "\r\n\r\n");
    socket.destroy();
  });
  upstream.on("error", function () { socket.destroy(); });
  socket.on("error", function () { upstream.destroy(); });
  upstream.end();
}

async function proxyGrabRequest(proxyTarget: string, key: string, method: string, requestUrl: string, req: IncomingMessage, res: ServerResponse, role: GrabRole): Promise<void> {
  // The session's upstream origin can move under us when a same-host http→https
  // upgrade is followed (see the redirect handling below), so read the live value.
  if (currentSession && currentSession.proxyTarget) proxyTarget = currentSession.proxyTarget;
  var targetPath = new URL(requestUrl, "http://127.0.0.1");
  var targetUrl = proxyTarget + targetPath.pathname + targetPath.search;
  // The cookie jar has to reason about the UPSTREAM request, not the loopback one
  // the browser made. Handing it `targetPath` meant the scheme was always http:
  // and the host was always 127.0.0.1 — so a Secure cookie was never replayed even
  // over a genuine https upstream, a legitimate Domain=<the real site> was rejected
  // as foreign, and a cookie claiming Domain=127.0.0.1 from any site was accepted.
  // The round-3 regression test could not see any of it: its fixture upstream WAS
  // plaintext 127.0.0.1, so the right answer and the wrong mechanism agree there.
  var upstreamUrl = new URL(targetUrl);
  var headers = new Headers();
  // sec-fetch-* would tell upstream this is a cross-site request from 127.0.0.1,
  // which is what makes Origin-gated SaaS (GitHub, Stripe, Linear) answer 403.
  // sec-fetch-mode is listed for intent only: undici stamps a constant 'cors' on
  // every outgoing fetch and ignores overrides, so it cannot actually be removed
  // here — the browser's own value still never reaches upstream.
  var strippedRequestHeaders = new Set([
    "host", "connection", "accept-encoding", "content-length", "transfer-encoding",
    "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest", "sec-fetch-user",
    // The browser's 127.0.0.1 cookies belong to whatever else the user runs
    // locally, not to the proxied site. Upstream gets the session jar instead.
    "cookie"
  ]);
  for (var i = 0; i < req.rawHeaders.length; i += 2) {
    var headerName = req.rawHeaders[i];
    var headerValue = req.rawHeaders[i + 1];
    if (!strippedRequestHeaders.has(headerName.toLowerCase())) {
      headers.append(headerName, headerValue);
    }
  }
  // Read the browser's own fetch metadata BEFORE it is stripped. The bridge
  // rewrites Origin and drops sec-fetch-* so that Origin-gated SaaS answers at
  // all, which also means upstream can no longer tell a cross-site request from
  // a same-origin one — so SameSite has to be enforced here instead. Without it
  // any page that guesses the loopback port gets the proxied site's Strict
  // cookies attached to its request, with a matching Origin stamped on top.
  // Fetch Metadata is the primary signal but it is NOT universal — Safari before
  // 16.4 and a number of WebViews omit sec-fetch-* entirely. This used to read a
  // missing header as "not cross-site", which is the fail-open direction on the
  // one decision that hands out someone's session cookies: a foreign page in
  // such a browser could POST to the guessed loopback port, get the Strict jar
  // attached, and have upstream see a same-origin Origin stamped on top by the
  // rewrite below. CORS hides the response; it does not stop the request.
  //
  // So fall back to headers browsers DO send on exactly the requests that
  // matter. A cross-origin POST always carries an Origin. A foreign page's
  // subresource request normally carries a Referer. When all three are absent,
  // assume cross-site: a genuine same-origin POST from the proxied page always
  // has an Origin, so a bare non-GET here is not one.
  var fetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  var bridgeHost = String(req.headers.host || "");
  var originHost = "";
  try { if (req.headers.origin) originHost = new URL(String(req.headers.origin)).host; } catch (_originErr) { originHost = ""; }
  var refererHost = "";
  try { if (req.headers.referer) refererHost = new URL(String(req.headers.referer)).host; } catch (_refererErr) { refererHost = ""; }

  var crossSite: boolean;
  if (fetchSite) {
    crossSite = fetchSite !== "same-origin" && fetchSite !== "none";
  } else if (originHost) {
    crossSite = originHost !== bridgeHost;
  } else if (refererHost) {
    crossSite = refererHost !== bridgeHost;
  } else {
    crossSite = true;
  }
  // Lax rides only on a request that SAYS it is a top-level navigation. A
  // metadata-less GET was briefly allowed here on the theory that it is the user
  // typing the bridge URL into an old browser — but a subresource in that same
  // old browser is indistinguishable from it, and a foreign page can issue one
  // at will: `<img referrerpolicy="no-referrer" src="http://127.0.0.1:PORT/x">`
  // sends no metadata, no Origin and no Referer either. A browser would attach
  // nothing to that; the allowance attached the whole Lax jar. Cross-site Lax is
  // for top-level safe-method navigation, and nothing else qualifies.
  //
  // `navigate` alone is not enough, because a NESTED navigation is also a
  // navigation. A foreign page's `<iframe src="http://127.0.0.1:PORT/action">`
  // arrives as cross-site + navigate, differing from a real top-level load only
  // in `Sec-Fetch-Dest`, which reads `iframe` instead of `document`. Without
  // that check the whole Lax jar rides on a frame the attacker planted, and the
  // upstream site sees an authenticated request. Lax is defined for TOP-LEVEL
  // navigation, so the destination is the half of the signal that says "top".
  // JavaScript cannot forge either header — `sec-*` are forbidden request header
  // names — but nothing has to be forged when an iframe produces them honestly.
  //
  // What this costs. THREE earlier versions of this paragraph were wrong, in
  // different directions — one said Lax never travels without Fetch Metadata,
  // one said every later navigation carries a Referer, one said the failure was
  // confined to a bare navigation. So this version states the RULE and gives
  // examples, rather than claiming a boundary it cannot enforce. A comment
  // describing a security trade-off is a claim, and it decays exactly like a
  // test does, except that nothing executes it.
  //
  // The rule: a browser that sends no Fetch Metadata (Safari before 16.4, some
  // WebViews) can never satisfy `topLevelGet`, so it can never earn the
  // cross-site Lax allowance. That only bites once the ladder above has already
  // said cross-site, and the ladder tries `Origin` then `Referer` first. So the
  // question is entirely "does this request carry an attributing header", and
  // the answer is usually yes:
  //
  //   * A same-origin POST carries an `Origin`. Note this is non-GET AND
  //     non-HEAD — the Fetch spec exempts both safe methods, not just GET.
  //   * An in-page link click or subresource normally carries a `Referer`.
  //
  // Both of those get the full jar, Strict included, on the oldest browser there
  // is. But "normally" is doing real work, and these are NOT the only failures:
  //
  //   * `Referrer-Policy: no-referrer`, `referrerpolicy="no-referrer"` and
  //     `rel="noreferrer"` strip the Referer from same-origin links and
  //     subresources too. A site that sets that policy loses the jar on requests
  //     that have nothing to do with navigation.
  //   * Under `no-referrer`, a no-CORS POST is sent with `Origin: null`. That is
  //     a string, not a URL — `new URL("null")` throws at the parse above,
  //     `originHost` stays empty, and the request falls through to the
  //     cross-site default with no Strict and no Lax.
  //   * A bare top-level navigation (address bar, bookmark, a link out of
  //     another app) carries none of the three and loses the Lax jar. Since an
  //     unattributed `Set-Cookie` parses as Lax (see the `sameSite` default
  //     below), that is the ordinary session cookie, so the user can land on a
  //     login screen.
  //
  // `Secure; SameSite=None` rides through all of this — but only when the
  // upstream channel is https, because the `Secure` filter in `proxyCookieHeader`
  // drops it over plaintext. And a reload from the resulting page recovers only
  // if that page's referrer policy still emits a Referer; under `no-referrer` it
  // does not, and the user is stuck rather than one refresh away.
  //
  // It is accepted deliberately, because the request the user meant is
  // byte-identical to `<img referrerpolicy="no-referrer" src="http://127.0.0.1:PORT/x">`
  // from a foreign tab. There is no signal left to separate them, and the safe
  // answer to an ambiguity about credentials is to withhold.
  var fetchDest = String(req.headers["sec-fetch-dest"] || "").toLowerCase();
  var topLevelGet = method === "GET" &&
    String(req.headers["sec-fetch-mode"] || "").toLowerCase() === "navigate" &&
    fetchDest === "document";
  var jarCookies = proxyCookieHeader(upstreamUrl.pathname, upstreamUrl.protocol === "https:", crossSite, topLevelGet);
  if (jarCookies) headers.set("cookie", jarCookies);

  var proxyTargetUrl = new URL(proxyTarget);
  if (headers.has("origin")) headers.set("origin", proxyTargetUrl.origin);
  if (headers.has("referer")) {
    try {
      var incomingReferer = new URL(headers.get("referer") || "");
      var incomingHost = req.headers.host || "";
      headers.set("referer", proxyTargetUrl.origin + (incomingReferer.host === incomingHost ? incomingReferer.pathname + incomingReferer.search : "/"));
    } catch (_err) {
      headers.set("referer", proxyTargetUrl.origin + "/");
    }
  }

  var body: Buffer | undefined;
  if (method !== "GET" && method !== "HEAD") {
    try {
      body = await readRawBody(req, MAX_PROXY_BODY_BYTES);
    } catch (_err) {
      res.statusCode = 413;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("Payload too large");
      return;
    }
  }

  try {
    var fetchBody = body ? new Uint8Array(body) : undefined;
    var upstream = await fetch(targetUrl, {
      method: method,
      headers: headers,
      body: fetchBody,
      redirect: "manual"
    });
    res.statusCode = upstream.status;
    copyProxyResponseHeaders(upstream.headers, res, upstreamUrl);
    var location = upstream.headers.get("location");
    if (upstream.status >= 300 && upstream.status < 400 && location) {
      try {
        var resolvedLocation = new URL(location, targetUrl);
        var downgrade = resolvedLocation.protocol === "http:" && proxyTargetUrl.protocol === "https:";
        if (sameProxyHost(resolvedLocation, proxyTargetUrl) && !downgrade) {
          // Same host, so the redirect stays on the bridge as a relative path. An
          // http→https upgrade needs one thing more: flattening it while the
          // bridge keeps fetching http:// makes the site return the identical
          // redirect for ever, and the browser loops between two bridge paths
          // with no error to read. Move the session's upstream origin with it.
          if (resolvedLocation.protocol === "https:" && proxyTargetUrl.protocol === "http:" && currentSession) {
            currentSession.proxyTarget = resolvedLocation.origin;
          }
          res.setHeader("Location", resolvedLocation.pathname + resolvedLocation.search + resolvedLocation.hash);
        } else if (downgrade) {
          // The downgrade is NOT symmetric with the upgrade, and treating it as
          // "just a scheme change" was a TLS strip wearing a loop fix's clothes:
          // it moved a session the user opened over https onto plaintext on the
          // site's own say-so, and replayed the jar — Secure cookies included —
          // over it. Announcing that in a response header is not consent. Leave
          // the absolute location so the browser leaves the bridge, which both
          // breaks the loop and puts the decision back where it belongs.
          res.setHeader("Location", resolvedLocation.href);
          res.setHeader("X-Raven-Proxy-Offsite", resolvedLocation.origin);
        } else {
          res.setHeader("X-Raven-Proxy-Offsite", resolvedLocation.origin);
        }
      } catch (_err) {
        // Leave malformed upstream locations untouched so the bridge preserves the response.
      }
    }
    if (method === "HEAD") {
      res.end();
      return;
    }
    var responseBody = Buffer.from(await upstream.arrayBuffer());
    var contentType = upstream.headers.get("content-type") || "";
    if (/\btext\/html\b/i.test(contentType)) {
      var charsetMatch = /\bcharset\s*=\s*["']?\s*([^;\s"']+)/i.exec(contentType);
      var charset = charsetMatch ? charsetMatch[1].toLowerCase() : "";
      if (charset && charset !== "utf-8" && charset !== "utf8") {
        res.setHeader("X-Raven-Proxy-Uninjected", "charset=" + charset);
        res.end(responseBody);
        return;
      }
      var html = responseBody.toString("utf8");
      var proxyBridgeOrigin = currentSession ? 'http://127.0.0.1:' + currentSession.port : '';
      var proxyProjectName = currentSession ? currentSession.projectName : '';
      var proxyConfig: Record<string, string | boolean> = {
        bridgeOrigin: proxyBridgeOrigin,
        projectName: proxyProjectName,
        ravenVersion: RAVEN_VERSION
      };
      // The authoring routes — /batch-commit, /layers, /template, /components —
      // are withheld from a proxied third-party origin on purpose, a few dozen
      // lines up in handleGrabRequest. The overlay could not see that, so it
      // finished every send by POSTing the commit, got the designed 404, and
      // showed the designer "Retry send" on a grab that had in fact landed in
      // Raven's queue. Telling it what the bridge is already doing costs one
      // field; inferring it from a 404 is how a deliberate refusal reads as a
      // bug. Grabbing from someone else's site is capture, not authoring.
      // A loopback upstream is the designer's own server, keeps its authoring
      // routes, and — like a script-tag local session — carries no flag at all,
      // so the overlay's capture-only gate and its drag/layers/commit surface
      // behave identically in both. proxyCaptureOnly owns the rule; reading
      // currentSession.proxyTarget here matches what the route gate was handed,
      // because sameProxyHost pins any mid-session https upgrade to one host.
      if (proxyCaptureOnly(currentSession ? currentSession.proxyTarget : proxyTarget)) {
        proxyConfig.authoring = "withheld";
        // The Motion tab offers the chat line instead of running jobs, naming the real site.
        proxyConfig.motion = "copy";
        proxyConfig.pageOrigin = proxyTargetUrl.origin;
      } else if (currentSession && currentSession.motion) {
        proxyConfig.motion = "full";
        if (currentSession.motion.usesTaste) proxyConfig.motionTaste = true;
      }
      if (role === "maintainer") proxyConfig.role = "maintainer";
      var proxyConfigJson = JSON.stringify(proxyConfig).replace(/</g, "\\u003c");
      var script = '<script src="/raven-grab.js?key=' + key + '&cfg=' + encodeURIComponent(proxyConfigJson) + '"></script>';
      var serviceWorkerScript = '<script src="/raven-grab.js?key=' + key + '&sw=1"></script>';
      html = rewriteProxyHtml(html, proxyTargetUrl, serviceWorkerScript, script);
      responseBody = Buffer.from(html, "utf8");
      res.setHeader("Content-Length", String(responseBody.length));
    }
    res.end(responseBody);
  } catch (err) {
    var message = err instanceof Error ? err.message : String(err);
    res.statusCode = 502;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Bad gateway: " + message);
  }
}

function sameProxyHost(left: URL, right: URL): boolean {
  if (left.hostname.toLowerCase() !== right.hostname.toLowerCase()) return false;
  if (left.port === right.port) return true;
  return (!left.port && (right.port === "80" || right.port === "443"))
    || (!right.port && (left.port === "80" || left.port === "443"));
}

function htmlAttributeValue(tag: string, name: string): string | null {
  var match = new RegExp("(?:^|\\s)" + name + "\\s*=\\s*(?:([\"'])(.*?)\\1|([^\\s>]+))", "i").exec(tag);
  return match ? (match[2] !== undefined ? match[2] : match[3]) : null;
}

function rewriteHtmlAttribute(tag: string, name: string, value: string): string {
  return tag.replace(new RegExp("(\\s" + name + "\\s*=\\s*)(?:([\"'])(.*?)\\2|([^\\s>]+))", "i"), function (_match, prefix, quote) {
    return prefix + (quote ? quote + value + quote : value);
  });
}

function rewriteProxyHtml(html: string, proxyTarget: URL, serviceWorkerScript: string, overlayScript: string): string {
  var protectedBlocks: string[] = [];
  html = html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>/gi, function (block) {
    protectedBlocks.push(block);
    return "\u0000RAVEN-PROTECTED-" + (protectedBlocks.length - 1) + "\u0000";
  });
  html = html.replace(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, function (tag) {
    var httpEquiv = htmlAttributeValue(tag, "http-equiv");
    return httpEquiv && /^(?:content-security-policy|content-security-policy-report-only)$/i.test(httpEquiv.trim()) ? "" : tag;
  });
  html = html.replace(/<base\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, function (tag) {
    var href = htmlAttributeValue(tag, "href");
    if (href === null) return tag;
    try {
      var resolvedBase = new URL(href, proxyTarget);
      return resolvedBase.origin === proxyTarget.origin
        ? rewriteHtmlAttribute(tag, "href", resolvedBase.pathname + resolvedBase.search + resolvedBase.hash)
        : tag;
    } catch (_err) {
      return tag;
    }
  });
  html = html.replace(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, function (tag) {
    var httpEquiv = htmlAttributeValue(tag, "http-equiv");
    var content = htmlAttributeValue(tag, "content");
    if (!httpEquiv || !/^refresh$/i.test(httpEquiv.trim()) || content === null) return tag;
    var refreshed = content.replace(/(\burl\s*=\s*)(?:(["'])(.*?)\2|(\S.*?))\s*$/i, function (match, prefix, quote, quotedUrl, bareUrl) {
      try {
        var url = quote ? quotedUrl : bareUrl;
        var wrapper = quote || "";
        var resolvedRefresh = new URL(url, proxyTarget);
        // sameProxyHost compares hostname and port only, so `https://site/x` from an
        // http session read as same-site and was rewritten to a bridge-relative path
        // — the browser then loaded it back over the plaintext session and the site's
        // own upgrade was silently undone. The redirect handler refuses exactly this;
        // a meta refresh is the same navigation by another spelling. When the schemes
        // differ the absolute URL is left alone: the browser follows it offsite, out
        // of the bridge, on the scheme the site actually asked for.
        return resolvedRefresh.protocol === proxyTarget.protocol && sameProxyHost(resolvedRefresh, proxyTarget)
          ? prefix + wrapper + resolvedRefresh.pathname + resolvedRefresh.search + resolvedRefresh.hash + wrapper
          : match;
      } catch (_err) {
        return match;
      }
    });
    return rewriteHtmlAttribute(tag, "content", refreshed);
  });
  // Run the guard before page scripts but never before the doctype, which would
  // put the proxied page into quirks mode. Protected raw-text blocks remain hidden
  // until both injections are placed, so tag-shaped strings cannot capture them.
  if (/<head\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.test(html)) {
    html = html.replace(/<head\b(?:[^>"']|"[^"]*"|'[^']*')*>/i, function (headTag) { return headTag + serviceWorkerScript; });
  } else if (/<html\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.test(html)) {
    html = html.replace(/<html\b(?:[^>"']|"[^"]*"|'[^']*')*>/i, function (htmlTag) { return htmlTag + serviceWorkerScript; });
  } else if (/<!doctype[^>]*>/i.test(html)) {
    html = html.replace(/<!doctype[^>]*>/i, function (doctype) { return doctype + serviceWorkerScript; });
  } else {
    html = serviceWorkerScript + html;
  }
  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, function (closingTag) { return overlayScript + closingTag; });
  } else {
    html += overlayScript;
  }
  return html.replace(/\u0000RAVEN-PROTECTED-(\d+)\u0000/g, function (_placeholder, index) {
    return protectedBlocks[Number(index)];
  });
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  var chunks: Buffer[] = [];
  var total = 0;
  for await (var chunk of req) {
    var buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request body exceeds " + maxBytes + " bytes");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function copyProxyResponseHeaders(headers: Headers, res: ServerResponse, responseUrl: URL): void {
  // The bridge is a local, key-gated, user-initiated proxy of a page the user may
  // view; upstream-origin browser policies cannot be satisfied from 127.0.0.1.
  var strippedResponseHeaders = new Set([
    "content-length", "content-encoding", "transfer-encoding", "connection",
    "content-security-policy", "content-security-policy-report-only", "x-frame-options",
    "cross-origin-embedder-policy", "cross-origin-opener-policy", "cross-origin-resource-policy",
    "permissions-policy", "feature-policy", "alt-svc", "report-to", "reporting-endpoints",
    // set-cookie is withheld deliberately — see proxyCookieJar.
    "set-cookie"
  ]);
  headers.forEach(function (headerValue, headerName) {
    if (!strippedResponseHeaders.has(headerName.toLowerCase())) {
      res.setHeader(headerName, headerValue);
    }
  });
  var headersWithCookies = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headersWithCookies.getSetCookie === "function") {
    storeProxyCookies(headersWithCookies.getSetCookie(), responseUrl);
  }
}

// Upstream cookies live here, on the server, for the life of one proxy session —
// they are never handed to the browser. Rewriting them into 127.0.0.1 cookies (by
// dropping Secure and Domain) would put a third-party session credential into the
// localhost cookie store, which is not port-scoped: every other local dev server,
// and every later proxy session on another port, would receive it. The same jar
// closes the reverse leak — the browser's own 127.0.0.1 cookies, set by whatever
// else the user runs locally, must not be forwarded to the proxied site either.
// Keyed by name AND path, because a jar keyed by name alone is not a cookie jar.
// A site that sets `sid` for /app and a different `sid` for / has two cookies,
// and collapsing them sent the /app session to every request for /: the wrong
// identity, silently, on a site the designer is signed in to. Expiry is stored
// rather than evaluated once at write time, for the same reason — a Max-Age=1
// cookie was live when it arrived and stayed in the jar for the whole session.
interface ProxyCookie {
  name: string;
  value: string;
  path: string;
  expiresAt: number | null;
  secure: boolean;
  sameSite: "strict" | "lax" | "none";
}

var proxyCookieJar = new Map<string, ProxyCookie>();

function resetProxyCookieJar(): void {
  proxyCookieJar.clear();
}

function storeProxyCookies(cookies: string[], responseUrl: URL): void {
  for (var cookie of cookies) {
    var parts = cookie.split(";");
    var separator = parts[0].indexOf("=");
    if (separator <= 0) continue;
    // WSP-only, exactly as in `readCookieAttributes`. RFC 6265 §5.2 removes
    // leading and trailing WSP from the name/value pair as well as from each
    // attribute, and an adverse pass found only the attribute half had been
    // fixed: `sid=<U+00A0>live` was replayed as `sid=live`, silently renaming
    // the site's own cookie value. §5.2 does not validate the name as a token
    // either, so a non-ASCII pad stays part of the name — a different cookie,
    // which is what a browser would send.
    var name = trimWsp(parts[0].slice(0, separator));
    var value = trimWsp(parts[0].slice(separator + 1));
    if (!name) continue;
    var attributes = readCookieAttributes(parts.slice(1), responseUrl);
    // A Domain the responding host is not allowed to set is a cookie for someone
    // else. Browsers drop it; a jar that keeps it would replay a foreign
    // credential on every request for the life of the session.
    if (attributes.domain !== null && !domainMatches(responseUrl.hostname, attributes.domain)) continue;
    // __Secure- and __Host- are promises a browser enforces by REJECTING the
    // cookie when the promise is not kept (RFC 6265bis §4.1.3). Upgrading it to
    // secure instead — which is what this did — accepts a malformed cookie and
    // then behaves as though the site had sent a well-formed one, so the jar and
    // the browser disagree about whether the cookie exists at all.
    if (!prefixedCookieIsValid(name, attributes, responseUrl)) continue;
    // `SameSite=None` without `Secure` is rejected outright by every current
    // browser, so a site that sends it has no such cookie. Keeping it here would
    // manufacture a credential the browser refused — and it is the one setting
    // that opts a cookie INTO travelling cross-site, which the bridge would then
    // replay on a request no browser would have attached it to. Match the
    // browser: the cookie does not exist.
    if (attributes.sameSite === "none" && !attributes.secure) continue;
    var jarKey = name + "\n" + attributes.path;
    if (attributes.expiresAt !== null && attributes.expiresAt <= Date.now()) proxyCookieJar.delete(jarKey);
    else proxyCookieJar.set(jarKey, {
      name: name,
      value: value,
      path: attributes.path,
      expiresAt: attributes.expiresAt,
      secure: attributes.secure,
      sameSite: attributes.sameSite
    });
  }
}

/**
 * RFC 6265bis §4.1.3. `__Secure-` requires Secure and a secure origin.
 * `__Host-` requires all of that plus an explicit `Path=/` and no `Domain` at
 * all — that is what makes a __Host- cookie unspreadable to a sibling
 * subdomain, and it is the whole reason the prefix exists.
 */
function prefixedCookieIsValid(name: string, attributes: CookieAttributes, responseUrl: URL): boolean {
  var lowered = name.toLowerCase();
  var isHost = lowered.startsWith("__host-");
  if (!isHost && !lowered.startsWith("__secure-")) return true;
  if (!attributes.secure) return false;
  if (responseUrl.protocol !== "https:") return false;
  if (!isHost) return true;
  // Path=/ must be STATED, not merely arrived at: a __Host- cookie set at / with
  // no Path attribute defaults to / too, and accepting it would let the same
  // header mean different things depending on where it was sent from.
  return attributes.domain === null && attributes.explicitPath === "/";
}

/** RFC 6265 §5.1.3: example.com covers example.com and www.example.com, never notexample.com. */
function domainMatches(host: string, domain: string): boolean {
  var candidate = domain.replace(/^\./, "").toLowerCase();
  var subject = host.toLowerCase();
  if (subject === candidate) return true;
  return subject.endsWith("." + candidate);
}

/**
 * RFC 6265 §5.1.4 default-path: a cookie set at /account/login with no Path
 * attribute belongs to /account, NOT to /. Defaulting everything to / was the
 * jar's own version of the bug it had already been fixed for once — a cookie
 * scoped to one area of a site replayed across all of it.
 */
function defaultCookiePath(responsePath: string): string {
  if (!responsePath.startsWith("/")) return "/";
  var lastSlash = responsePath.lastIndexOf("/");
  if (lastSlash === 0) return "/";
  return responsePath.slice(0, lastSlash);
}

// The largest value `Date` can represent (ECMA-262 "time clip"). A Max-Age past
// this is clamped rather than dropped — see the §5.3 note in the parser.
var MAX_COOKIE_EXPIRY_MS = 8.64e15;

// RFC 6265 §5.2 removes leading and trailing **WSP** — SP (0x20) and HTAB (0x09)
// — and nothing else. JavaScript's `String.prototype.trim` removes the whole
// Unicode WhiteSpace set, which is a superset: U+00A0, U+2028, U+FEFF and the
// rest. That gap is not cosmetic. `Max-Age=<U+00A0>5` is INVALID under the RFC,
// so the attribute must be ignored and any `Expires` on the same header must
// then apply; `.trim()` turned it into a valid five-second lifetime that
// SUPPRESSED the Expires, keeping a cookie the server had asked to delete. An
// adverse pass found it with a live bridge probe. Every attribute is trimmed
// this way, not just Max-Age: the same over-trim would launder a mangled
// `SameSite`, `Path` or `Domain` into a value the origin server never sent, and
// each of those fails in the conservative direction only by accident.
function trimWsp(value: string): string {
  var start = 0;
  var end = value.length;
  while (start < end && (value.charCodeAt(start) === 0x20 || value.charCodeAt(start) === 0x09)) start += 1;
  while (end > start && (value.charCodeAt(end - 1) === 0x20 || value.charCodeAt(end - 1) === 0x09)) end -= 1;
  return value.slice(start, end);
}

var COOKIE_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// RFC 6265 §5.1.1 delimiter set. Everything else — including every code point
// at or above 0x7F — is a non-delimiter and therefore part of a date-token.
function isCookieDateDelimiter(code: number): boolean {
  return code === 0x09 ||
    (code >= 0x20 && code <= 0x2f) ||
    (code >= 0x3b && code <= 0x40) ||
    (code >= 0x5b && code <= 0x60) ||
    (code >= 0x7b && code <= 0x7e);
}

// `Date.parse` is not a cookie-date parser, and using it here recreated exactly
// the laundering class the Max-Age digit test exists to prevent. An adverse pass
// found it with a live probe: `Expires=Thu, <U+00A0>01 Jan 1970 00:00:00 GMT`.
// U+00A0 is a NON-delimiter under §5.1.1, so `<U+00A0>01` is a single date-token
// that matches neither `day-of-month` (which must START with 1*2DIGIT) nor any
// other production — the day is never found, and §5.1.1 says a cookie-date with
// an unset flag FAILS to parse, which under §5.2.1 means the Expires attribute
// is IGNORED and the cookie stays a live session cookie. `Date.parse` instead
// tolerates the pad, returns 0, and the bridge reads epoch as a past expiry and
// destroys the session. Same shape as `Number("") === 0`: a value the RFC says
// is unreadable arriving at the caller as a deletion.
//
// This is deliberately not "Date.parse plus a validator". §5.1.1 is BOTH looser
// than `Date.parse` (token order is free, the timezone is ignored, two-digit
// years are mapped) and stricter (ISO forms fail, a three-digit day fails), so
// only the algorithm itself gets both directions right. The known behaviour
// change is that an ISO-8601 `Expires` now fails to parse, which the RFC
// requires and which matches what browsers do.
//
// RFC-conformant and browser-equivalent are two different claims, and this is
// the first only. There are TWO known divergences, not one — the first version
// of this comment named only the year floor, which is how it came back for a
// second pass. Both were MEASURED by driving real Chromium against a local
// server issuing the headers and reading back what it replayed on a second
// navigation; neither is inferred from reading engine source, which is where
// the first draft's confidence came from and is not evidence about behaviour.
//
//   1. `Expires=…1600…` — §5.1.1 step 5 floors the year at 1601, so this is
//      IGNORED here; Chromium accepts 1600 as an out-of-RFC extension and
//      treats the cookie as already expired.
//   2. `Expires=…02020…` — a five-character year. The year production here is
//      2-to-4 digits per the grammar, so this is IGNORED; Chromium accepts it
//      and expires the cookie.
//
// Both stay as the RFC has them. The trade is the same in each case: matching
// one engine's leniency means betting against the spec on inputs no real server
// emits, and the RFC's own instruction for an unparseable cookie-date is to
// ignore the attribute. Name the direction honestly rather than calling it safe
// — an ignored Expires KEEPS a cookie the server was trying to kill, for the
// life of the grab session. It never invents a credential the server did not set
// (that is the Max-Age and U+00A0 failure class, and it is the worse one), but
// it is not free, and "confined to absurd dates" is a judgement about what
// servers send rather than a proof. Do not read "what browsers do" anywhere in
// this file as a claim of byte-for-byte parity with any engine.
function parseCookieDate(value: string): number | null {
  var tokens: string[] = [];
  var current = "";
  for (var i = 0; i < value.length; i += 1) {
    if (isCookieDateDelimiter(value.charCodeAt(i))) {
      if (current !== "") { tokens.push(current); current = ""; }
    } else {
      current += value.charAt(i);
    }
  }
  if (current !== "") tokens.push(current);

  var hour: number | null = null;
  var minute = 0;
  var second = 0;
  var dayOfMonth: number | null = null;
  var month: number | null = null;
  var year: number | null = null;

  for (var token of tokens) {
    if (hour === null) {
      // time = 1*2DIGIT ":" 1*2DIGIT ":" 1*2DIGIT *non-digit
      var hms = /^(\d{1,2}):(\d{1,2}):(\d{1,2})\D*$/.exec(token);
      if (hms) { hour = Number(hms[1]); minute = Number(hms[2]); second = Number(hms[3]); continue; }
    }
    if (dayOfMonth === null) {
      // day-of-month = 1*2DIGIT *non-digit — anchored, so `<pad>01` and `123`
      // both fail, which is the whole point.
      var dom = /^(\d{1,2})\D*$/.exec(token);
      if (dom) { dayOfMonth = Number(dom[1]); continue; }
    }
    if (month === null && token.length >= 3) {
      var named = COOKIE_MONTHS.indexOf(token.slice(0, 3).toLowerCase());
      if (named !== -1) { month = named; continue; }
    }
    if (year === null) {
      var yr = /^(\d{2,4})\D*$/.exec(token);
      if (yr) { year = Number(yr[1]); continue; }
    }
  }

  if (year !== null && year >= 70 && year <= 99) year += 1900;
  else if (year !== null && year >= 0 && year <= 69) year += 2000;

  if (hour === null || dayOfMonth === null || month === null || year === null) return null;
  if (dayOfMonth < 1 || dayOfMonth > 31) return null;
  if (year < 1601) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  // §5.1.1 step 6: "Let the parsed-cookie-date be the date whose day-of-month,
  // month, year, hour, minute, and second (in UTC) are [the parsed values]. If
  // no such date exists, abort these steps and fail to parse the cookie-date."
  //
  // The day range test above is 1–31, which §5.1.1 states directly and which is
  // NOT a calendar check — April 31 and February 30 both pass it. `Date.UTC`
  // then NORMALISES rather than rejecting: `Date.UTC(2025, 3, 31)` is
  // 2025-05-01, so `Expires=Thu, 31 Apr 2025 …` silently became a real date one
  // day later. Any such date already in the past makes the jar delete a cookie
  // the RFC says to KEEP as a session cookie, because the attribute should have
  // failed to parse and been ignored. Chromium validates the exploded date for
  // the same reason. The round-trip is the check: if the fields come back
  // changed, no such date exists.
  var utc = Date.UTC(year, month, dayOfMonth, hour, minute, second);
  var roundTrip = new Date(utc);
  if (
    roundTrip.getUTCFullYear() !== year ||
    roundTrip.getUTCMonth() !== month ||
    roundTrip.getUTCDate() !== dayOfMonth ||
    roundTrip.getUTCHours() !== hour ||
    roundTrip.getUTCMinutes() !== minute ||
    roundTrip.getUTCSeconds() !== second
  ) {
    return null;
  }
  return utc;
}

function readCookieAttributes(attributes: string[], responseUrl: URL): CookieAttributes {
  var path = defaultCookiePath(responseUrl.pathname);
  var explicitPath: string | null = null;
  var expiresAt: number | null = null;
  var secure = false;
  var domain: string | null = null;
  // Absent SameSite is Lax in every current browser, and defaulting it to None
  // here would hand back exactly the cross-site protection this is enforcing.
  var sameSite: "strict" | "lax" | "none" = "lax";
  // Set by a SYNTACTICALLY valid Max-Age, whatever its magnitude. See §5.3 below.
  var maxAgeApplied = false;
  for (var attribute of attributes) {
    var index = attribute.indexOf("=");
    var attributeName = trimWsp(index === -1 ? attribute : attribute.slice(0, index)).toLowerCase();
    var attributeValue = index === -1 ? "" : trimWsp(attribute.slice(index + 1));
    if (attributeName === "path" && attributeValue.startsWith("/")) { path = attributeValue; explicitPath = attributeValue; }
    if (attributeName === "secure") secure = true;
    if (attributeName === "domain" && attributeValue) domain = attributeValue;
    if (attributeName === "samesite") {
      var declared = attributeValue.toLowerCase();
      if (declared === "strict" || declared === "lax" || declared === "none") sameSite = declared;
    }
    if (attributeName === "max-age") {
      // RFC 6265 §5.2.2 draws a line this used to blur: a value whose first
      // character is neither a DIGIT nor "-" is INVALID and the attribute must be
      // ignored, while a valid NON-POSITIVE value is a deletion. `Number()` maps
      // both onto the same number — `Number("") === 0` — so a malformed
      // `Max-Age=` was silently deleting the cookie instead of being skipped, and
      // a real `Max-Age=0` logout was indistinguishable from it. The digit test
      // is what separates "the server said expire this" from "the server sent
      // something we could not read".
      //
      // Syntactic validity and representability are separate questions, and an
      // earlier version conflated them: it dropped the attribute whenever
      // `Number()` overflowed, which is a §5.3 violation with teeth. `Max-Age`
      // takes PRECEDENCE over `Expires`, so ignoring a 400-digit Max-Age let a
      // past `Expires` on the same header delete a cookie the server had just
      // asked to keep for longer than the universe. A well-formed digit string is
      // always applied; only its magnitude is clamped, to the range `Date` can
      // actually hold. Clamping a huge positive to the max date and a huge
      // negative to 0 preserves the sign, which is the only thing the caller
      // reads it for.
      if (/^-?\d+$/.test(attributeValue)) {
        maxAgeApplied = true;
        var when = Date.now() + Number(attributeValue) * 1000;
        if (Number.isNaN(when)) when = 0;
        else if (when > MAX_COOKIE_EXPIRY_MS) when = MAX_COOKIE_EXPIRY_MS;
        else if (when < 0) when = 0;
        expiresAt = when;
      }
    }
    // Max-Age wins over Expires per RFC 6265 §5.3 — and the flag, not
    // `expiresAt === null`, is what encodes that. A syntactically valid Max-Age
    // whose value clamps still suppresses Expires; a malformed one does not.
    if (attributeName === "expires" && !maxAgeApplied) {
      var parsed = parseCookieDate(attributeValue);
      if (parsed !== null) expiresAt = parsed;
    }
  }
  return { path: path, explicitPath: explicitPath, expiresAt: expiresAt, secure: secure, domain: domain, sameSite: sameSite };
}

interface CookieAttributes {
  path: string;
  explicitPath: string | null;
  expiresAt: number | null;
  secure: boolean;
  domain: string | null;
  sameSite: "strict" | "lax" | "none";
}

/** RFC 6265 §5.1.4: /app matches /app, /app/x and /app/, but never /application. */
function cookiePathMatches(cookiePath: string, requestPath: string): boolean {
  if (cookiePath === requestPath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith("/") || requestPath.charAt(cookiePath.length) === "/";
}

function proxyCookieHeader(requestPath: string, secureChannel: boolean, crossSite?: boolean, topLevelGet?: boolean): string {
  var now = Date.now();
  var matching: ProxyCookie[] = [];
  proxyCookieJar.forEach(function (cookie, jarKey) {
    if (cookie.expiresAt !== null && cookie.expiresAt <= now) { proxyCookieJar.delete(jarKey); return; }
    // A Secure cookie over plaintext is the exact disclosure the attribute
    // exists to prevent, and a proxy is not exempt from it.
    if (cookie.secure && !secureChannel) return;
    // Upstream cannot see that this request was cross-site — the bridge strips
    // sec-fetch-* and rewrites Origin so Origin-gated sites answer at all — so
    // SameSite is enforced here or nowhere. Strict never travels cross-site;
    // Lax travels only on a top-level GET navigation, same as a browser.
    if (crossSite && cookie.sameSite === "strict") return;
    if (crossSite && cookie.sameSite === "lax" && !topLevelGet) return;
    if (cookiePathMatches(cookie.path, requestPath)) matching.push(cookie);
  });
  // Longer paths first, so the more specific cookie is the one a server reading
  // only the first occurrence of a name sees.
  matching.sort(function (a, b) { return b.path.length - a.path.length; });
  return matching.map(function (cookie) { return cookie.name + "=" + cookie.value; }).join("; ");
}

async function readJsonBody(req: IncomingMessage): Promise<any> {
  var chunks: Buffer[] = [];
  var total = 0;
  for await (var chunk of req) {
    var buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new Error("Request body exceeds " + MAX_BODY_BYTES + " bytes");
    chunks.push(buf);
  }
  var text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") return {};
  return JSON.parse(text);
}

function readAttachmentBody(req: IncomingMessage): Promise<Buffer | null> {
  // Event listeners, not `for await`: leaving a for-await loop early calls the
  // stream iterator's return(), which destroys the request and resets the
  // socket before the 413 can be written. On overflow the remainder is drained
  // and discarded so the client still receives the response.
  return new Promise(function (resolve) {
    var chunks: Buffer[] = [];
    var total = 0;
    var overflow = false;
    req.on("data", function (chunk: Buffer | string) {
      if (overflow) return;
      var buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_ATTACHMENT_BODY_BYTES) {
        overflow = true;
        chunks = [];
        resolve(null);
        return;
      }
      chunks.push(buf);
    });
    req.on("end", function () { if (!overflow) resolve(Buffer.concat(chunks)); });
    req.on("error", function () { if (!overflow) resolve(null); });
  });
}

interface GrabResponse {
  status: number;
  headers: Record<string, string>;
  body: string | Buffer;
  file?: string;
  fd?: number;
}

function buildAttachmentResponse(key: string, url: string, contentType: string, body: Buffer): GrabResponse {
  var parsedUrl = new URL(url, "http://127.0.0.1");
  if (parsedUrl.searchParams.get("key") !== key) {
    return { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: "Forbidden" };
  }
  var session = currentSession;
  if (!session) return jsonResponse(503, { error: "No active grab session" });
  // A page proxied from a third-party origin runs its own scripts with the
  // same key the overlay uses, so a JSON path body from it would read any
  // image under the home directory. Bytes the page already holds are fine.
  if (proxyCaptureOnly(session.proxyTarget) && /^application\/json/i.test(contentType)) {
    return jsonResponse(403, { error: "Path attachments are only accepted for a local page; drop the file itself" });
  }
  // The 4-per-send cap bounds a payload, not the inbox: a proxied page holding
  // the key could otherwise fill the disk one upload at a time.
  if (session.attachments.size >= MAX_SESSION_ATTACHMENTS) {
    return jsonResponse(413, { error: "Session attachment limit (" + MAX_SESSION_ATTACHMENTS + ") reached; send or remove attachments first" });
  }
  var result = handleAttachmentRequest(session.key, dirname(session.path), contentType, body);
  if (result.status === 202) {
    var record = result.body as GrabAttachmentRecord;
    session.attachments.set(record.id, record);
  }
  return jsonResponse(result.status, result.body);
}

function readStreamedFile(result: GrabResponse): Buffer {
  if (result.fd === undefined) return readFileSync(result.file as string);
  try { return readFileSync(result.fd); } finally { closeSync(result.fd); }
}

async function buildGrabResponse(designMdPath: string, key: string, method: string, url: string, bodyText: string): Promise<GrabResponse> {
  var parsedUrl = new URL(url, "http://127.0.0.1");
  var pathname = parsedUrl.pathname;
  if (method === "OPTIONS") {
    return { status: 204, headers: {}, body: "" };
  }

  var protectedRoute = (method === "GET" && (pathname === "/raven-grab.js" || pathname === "/tokens" || pathname === "/attachment" || pathname === "/template" || pathname === "/components" || pathname === "/batch" || pathname === "/agent/wait" || pathname === "/layers-operation"))
    || (method === "POST" && (pathname === "/grab" || pathname === "/attachment" || pathname === "/batch-commit" || pathname === "/template" || pathname === "/template-validation" || pathname === "/components" || pathname === "/layers" || pathname === "/layers-intent"));
  if (protectedRoute && parsedUrl.searchParams.get("key") !== key) {
    return { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: "Forbidden" };
  }

  if (method === "GET" && pathname === "/attachment") {
    var attachmentSession = currentSession;
    if (!attachmentSession) return jsonResponse(404, { error: "No active grab session" });
    if (proxyCaptureOnly(attachmentSession.proxyTarget)) {
      return { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: "Not available while proxying a third-party site" };
    }
    var attachmentId = parsedUrl.searchParams.get("id");
    var attachmentRecord = attachmentId ? attachmentSession.attachments.get(attachmentId) : undefined;
    if (!attachmentRecord) return jsonResponse(404, { error: "Attachment not found" });
    var attachmentFd: number;
    try {
      attachmentFd = openSync(attachmentRecord.path, "r");
    } catch (_err) {
      return jsonResponse(404, { error: "Attachment file not found" });
    }
    try {
      // fstat on the descriptor that is streamed, so Content-Length and the bytes
      // describe the same file even if the path is replaced meanwhile.
      var attachmentStats = fstatSync(attachmentFd);
      if (!attachmentStats.isFile()) { closeSync(attachmentFd); return jsonResponse(404, { error: "Attachment file not found" }); }
      return {
        status: 200,
        headers: {
          "Content-Type": attachmentRecord.mime,
          "Content-Length": String(attachmentStats.size),
          "Cache-Control": "no-store",
          // An SVG opened as a top-level navigation on a loopback-proxy origin
          // would otherwise run its scripts with the page's origin.
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox"
        },
        body: "",
        file: attachmentRecord.path,
        fd: attachmentFd
      };
    } catch (_err) {
      closeSync(attachmentFd);
      return jsonResponse(404, { error: "Attachment file not found" });
    }
  }

  if (method === "GET" && pathname === "/raven-grab.js") {
    if (!existsSync(GRAB_ASSET_PATH)) {
      return { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: "raven-grab.js not found" };
    }
    // no-store: the overlay is read from disk per-request so fixes land on plain reload —
    // without it Chrome's heuristic cache kept serving stale overlays across reloads.
    // Deliberate capability reduction: third-party service workers must not install
    // against the local bridge origin and retain control after the proxy session.
    var serviceWorkerPrelude = "if(navigator.serviceWorker){navigator.serviceWorker.register=function(){return Promise.resolve(null);};}\n";
    if (parsedUrl.searchParams.get("sw") === "1" && currentSession && currentSession.proxyTarget) {
      return { status: 200, headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" }, body: serviceWorkerPrelude };
    }
    var grabAssetBody = readFileSync(GRAB_ASSET_PATH, "utf8");
    var configParam = parsedUrl.searchParams.get("cfg");
    if (configParam !== null) {
      try {
        var parsedConfig = JSON.parse(configParam);
        var serializedConfig = JSON.stringify(parsedConfig).replace(/</g, "\\u003c");
        grabAssetBody = "window.ravenGrabConfig=" + serializedConfig + ";\n" + grabAssetBody;
      } catch (_err) {
        // A malformed proxy config must not prevent the overlay asset from loading.
      }
    }
    return { status: 200, headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" }, body: grabAssetBody };
  }

  if (method === "GET" && pathname === "/tokens") {
    try {
      var raw = readDesignFile();
      var parsed = parseDesignMd(raw);
      var tokens = flattenDesignTokens(parsed.frontmatter);
      // While proxying, this response is readable by the proxied page's own
      // scripts (same origin). The token vocabulary is the point of the feature;
      // the absolute path to the user's DESIGN.md is not, so withhold it there.
      var proxied = Boolean(currentSession && currentSession.proxyTarget);
      return {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(proxied
          ? { count: tokens.length, tokens: tokens }
          : { path: designMdPath, count: tokens.length, tokens: tokens }, null, 2)
      };
    } catch (err) {
      return {
        status: 500,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: (err as Error).message }, null, 2)
      };
    }
  }

  if (method === "GET" && pathname === "/agent/wait") {
    try {
      var timeoutParam = parsedUrl.searchParams.get("timeout_ms");
      var timeoutMs = timeoutParam && /^\d+$/.test(timeoutParam) && Number(timeoutParam) > 0 ? Number(timeoutParam) : 240000;
      timeoutMs = Math.min(timeoutMs, 240000);
      return jsonResponse(200, await getGrabbedElements(timeoutMs));
    } catch (err) {
      return jsonResponse(500, { error: (err as Error).message });
    }
  }

  // There is deliberately no POST /api/feedback route here. The overlay posts to the
  // hosted endpoint directly. A relay on the loopback bridge took no key, validated
  // nothing, and forwarded any body it was handed -- so anything able to reach the
  // port could file feedback that arrived from the machine owner's IP, spending their
  // rate limit and attributing the spam to them. Do not reintroduce it.

  if (method === "POST" && pathname === "/grab") {
    try {
      var payload = bodyText ? JSON.parse(bodyText) : {};
      var item = queueGrabSelection(payload);
      return {
        status: 202,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ queued: true, count: currentSession ? currentSession.queue.length : 0, element: item }, null, 2)
      };
    } catch (err) {
      return {
        status: 400,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: (err as Error).message }, null, 2)
      };
    }
  }

  if (method === "POST" && pathname === "/batch-commit") {
    try {
      var commitPayload = z.object({ batchId: z.string().min(1).optional() }).strict().parse(bodyText ? JSON.parse(bodyText) : {});
      return jsonResponse(200, commitGrabBatch(commitPayload.batchId));
    } catch (err) {
      return jsonResponse(400, { error: (err as Error).message });
    }
  }

  if (method === "GET" && pathname === "/batch") {
    try {
      var batchId = parsedUrl.searchParams.get("batchId") || undefined;
      return jsonResponse(200, currentGrabBatch(batchId));
    } catch (err) {
      return jsonResponse(500, { error: (err as Error).message });
    }
  }

  if (method === "POST" && pathname === "/template") {
    try {
      var templatePayload = TemplatePayloadSchema.parse(bodyText ? JSON.parse(bodyText) : {});
      return jsonResponse(200, setTemplateSlots(templatePayload.page, templatePayload.templateId, templatePayload.slots));
    } catch (err) {
      return jsonResponse(400, { error: (err as Error).message });
    }
  }

  if (method === "GET" && pathname === "/template") {
    try {
      var page = z.string().min(1).parse(parsedUrl.searchParams.get("page"));
      return jsonResponse(200, getPageTemplate(page));
    } catch (err) {
      return jsonResponse(400, { error: (err as Error).message });
    }
  }

  if (method === "POST" && pathname === "/template-validation") {
    try {
      var validationPayload = TemplateValidationPayloadSchema.parse(bodyText ? JSON.parse(bodyText) : {});
      requireGrabSession().templateValidation[validationPayload.page] = validationPayload.results;
      return jsonResponse(200, { ok: true });
    } catch (err) {
      return jsonResponse(400, { error: (err as Error).message });
    }
  }

  if (method === "POST" && pathname === "/components") {
    try {
      var componentPayload = ComponentPayloadSchema.parse(bodyText ? JSON.parse(bodyText) : {});
      return jsonResponse(200, setComponent(componentPayload));
    } catch (err) {
      return jsonResponse(400, { error: (err as Error).message });
    }
  }

  if (method === "GET" && pathname === "/components") {
    try {
      var componentPage = parsedUrl.searchParams.get("page") || undefined;
      var componentId = parsedUrl.searchParams.get("componentId") || undefined;
      if (componentId) return jsonResponse(200, getComponent(componentId));
      return jsonResponse(200, { components: listComponents(componentPage || undefined) });
    } catch (err) {
      return jsonResponse(400, { error: (err as Error).message });
    }
  }

  if (method === "POST" && pathname === "/layers") {
    try {
      var layersPayload = LayersPayloadSchema.parse(bodyText ? JSON.parse(bodyText) : {});
      requireGrabSession().layersSnapshot[layersPayload.page] = { page: layersPayload.page, tree: layersPayload.tree, receivedAt: new Date().toISOString() };
      return jsonResponse(200, { ok: true });
    } catch (err) {
      return jsonResponse(400, { error: (err as Error).message });
    }
  }

  if (method === "POST" && pathname === "/layers-intent") {
    try {
      var layersIntent = LayersIntentSchema.parse(bodyText ? JSON.parse(bodyText) : {});
      if (layersIntent.fixedMove === true) {
        persistFixedMove(layersIntent);
      }
      var operation = createGrabOperation(layersIntent, layersIntent.measuredRects.length > 0 ? "previewed" : "proposed");
      if (layersIntent.fixedMove === true) notifyFixedMove(layersIntent);
      return jsonResponse(202, { queued: true, operationId: operation.id, batchId: operation.batchId, sequence: operation.sequence });
    } catch (err) {
      return jsonResponse(400, { error: (err as Error).message });
    }
  }

  if (method === "GET" && pathname === "/layers-operation") {
    var operationId = parsedUrl.searchParams.get("id");
    if (!operationId) return jsonResponse(400, { error: "operation id is required" });
    try {
      var operation = getGrabOperation(operationId) as GrabOperation;
      return jsonResponse(200, { id: operation.id, state: operation.state, updatedAt: operation.updatedAt });
    } catch (err) {
      return jsonResponse(404, { error: (err as Error).message });
    }
  }

  return { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: "Not found" };
}

function jsonResponse(status: number, value: unknown): GrabResponse {
  return { status: status, headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(value, null, 2) };
}

function installFetchShim(): void {
  if (originalFetch) return;
  if (typeof fetch !== "function") return;
  originalFetch = fetch.bind(globalThis);
  globalThis.fetch = (async function (input: any, init?: RequestInit): Promise<Response> {
    var request = new Request(input, init);
    var url = new URL(request.url);
    if (currentSession && url.hostname === "127.0.0.1" && Number(url.port || "0") === currentSession.port) {
      if (request.method === "POST" && url.pathname === "/attachment") {
        var attachmentResult = buildAttachmentResponse(currentSession.key, url.pathname + url.search, request.headers.get("content-type") || "", Buffer.from(await request.arrayBuffer()));
        var attachmentHeaders = new Headers(attachmentResult.headers);
        attachmentHeaders.set("Access-Control-Allow-Origin", "*");
        attachmentHeaders.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        attachmentHeaders.set("Access-Control-Allow-Headers", "Content-Type");
        return new Response(typeof attachmentResult.body === "string" ? attachmentResult.body : new Uint8Array(attachmentResult.body), { status: attachmentResult.status, headers: attachmentHeaders });
      }
      var bodyText = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
      var result = await buildGrabResponse(currentSession.path, currentSession.key, request.method, url.pathname + url.search, bodyText);
      var headers = new Headers(result.headers);
      headers.set("Access-Control-Allow-Origin", "*");
      headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Content-Type");
      var responseBody = result.file ? new Uint8Array(readStreamedFile(result)) : typeof result.body === "string" ? result.body : new Uint8Array(result.body);
      return new Response(responseBody, { status: result.status, headers: headers });
    }
    return originalFetch!(input, init);
  }) as typeof fetch;
}

function uninstallFetchShim(): void {
  if (!originalFetch) return;
  globalThis.fetch = originalFetch;
  originalFetch = null;
}

function allocateShimPort(): number {
  return 30000 + Math.floor(Math.random() * 20000);
}

function drainCurrentQueue(session: BridgeSession): GrabBridgeDrainResult {
  var now = new Date().toISOString();
  var items = session.queue.filter(function (item) { return item.state === "sent" && !item.drainedAt; });
  for (var i = 0; i < items.length; i++) items[i].drainedAt = now;
  var result: GrabBridgeDrainResult = { count: items.length, elements: items };
  var commit = latestUndeliveredCommit(session);
  if (commit) {
    commit.deliveredAt = now;
    result.batchCommit = { batchId: commit.batchId, committedAt: commit.committedAt };
    result.batch = getGrabBatch(session, commit.batchId);
  }
  return result;
}

function resolveWaiters(session: BridgeSession): void {
  if (!hasDrainableChanges(session) || session.waiters.length === 0) return;
  var result = drainCurrentQueue(session);
  var waiters = session.waiters.splice(0);
  waiters[0](result);
  var followUp: GrabBridgeDrainResult = { count: result.count, elements: result.elements };
  for (var i = 1; i < waiters.length; i++) {
    waiters[i](followUp);
  }
}

function waitForGrabItems(session: BridgeSession, timeoutMs: number): Promise<GrabBridgeDrainResult> {
  return new Promise(function (resolveItems) {
    var wrapper = function (result: GrabBridgeDrainResult) {
      clearTimeout(timer);
      var idx = session.waiters.indexOf(wrapper);
      if (idx !== -1) session.waiters.splice(idx, 1);
      resolveItems(result);
    };
    var timer = setTimeout(function () {
      var idx = session.waiters.indexOf(wrapper);
      if (idx !== -1) session.waiters.splice(idx, 1);
      resolveItems({ count: 0, elements: [] });
    }, timeoutMs);

    session.waiters.push(wrapper);
  });
}

function latestUndeliveredCommit(session: BridgeSession): GrabBatchCommit | undefined {
  return Object.keys(session.batchCommits).map(function (batchId) { return session.batchCommits[batchId]; })
    .filter(function (commit) { return !commit.deliveredAt; })
    .sort(function (a, b) { return a.committedAt.localeCompare(b.committedAt); })[0];
}

function hasDrainableChanges(session: BridgeSession): boolean {
  return session.queue.some(function (item) { return item.state === "sent" && !item.drainedAt; }) || !!latestUndeliveredCommit(session);
}

function pendingChangeCount(session: BridgeSession): number {
  // Capacity is for undrained work only. Drain marks drainedAt but keeps
  // history for batch/commit — counting drained items made the 200-cap
  // permanent and made "drain with get_grabbed_elements" a false remediation.
  return allChanges(session).filter(function (change) {
    if (!isPendingChange(change)) return false;
    if ("drainedAt" in change && (change as GrabBridgeSelection).drainedAt) return false;
    return true;
  }).length;
}
