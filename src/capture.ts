import { fileURLToPath } from "node:url";
import { MAX_SOURCE_BYTES, assertPageUrl, gotoAllowed, readAllowedFile } from "./safe-files.js";
import type { ImageEdgeSample } from "./asset-integrity.js";
import { launchAuditChromium } from "./browser-launch.js";

export type { ImageEdgeSample } from "./asset-integrity.js";

const CAPTURE_UNAVAILABLE_MESSAGE =
  "Playwright chromium not available. Run: npx playwright install chromium";

const EMPTY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

type BrowserLike = {
  newPage: () => Promise<PageLike>;
  close: () => Promise<void>;
};

type ElementHandleLike = {
  evaluate: <T>(fn: (element: any, arg?: any) => T | Promise<T>, arg?: any) => Promise<T>;
  getAttribute: (name: string) => Promise<string | null>;
};

type PageLike = {
  content: () => Promise<string>;
  evaluate: <T>(fn: (arg?: any) => T | Promise<T>, arg?: any) => Promise<T>;
  emulateMedia?: (options: { colorScheme?: "light" | "dark" | "no-preference" }) => Promise<void>;
  goto: (url: string, options: { waitUntil: "load"; timeout: number }) => Promise<unknown>;
  hover: (selector: string, options?: { timeout?: number }) => Promise<void>;
  click: (selector: string, options?: { timeout?: number }) => Promise<void>;
  focus: (selector: string, options?: { timeout?: number }) => Promise<void>;
  screenshot: (options: { fullPage: boolean }) => Promise<Buffer>;
  setViewportSize: (viewport: { width: number; height: number }) => Promise<void>;
  context?: () => {
    newCDPSession: (page: any) => Promise<CDPSessionLike>;
  };
  waitForFunction: (
    fn: (arg?: any) => boolean,
    arg?: any,
    options?: { timeout: number }
  ) => Promise<unknown>;
  waitForTimeout: (timeout: number) => Promise<void>;
  $$: (selector: string) => Promise<ElementHandleLike[]>;
};

type CDPSessionLike = {
  send: (...args: any[]) => Promise<any>;
};

type DeviceEmulationPageLike = {
  setViewportSize: (viewport: { width: number; height: number }) => Promise<void>;
  context?: () => {
    newCDPSession: (page: any) => Promise<CDPSessionLike>;
  };
};

type HydrationPageLike = {
  evaluate: <T, A>(fn: (arg: A) => T | Promise<T>, arg: A) => Promise<T>;
};

const MOBILE_VIEWPORT_MAX_WIDTH = 812;
const MOBILE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const mobileEmulationSessions = new WeakMap<object, CDPSessionLike>();

/**
 * Applies phone input/device characteristics to narrow viewport captures while
 * preserving browser.newPage() so the remote runtime's URL guard stays attached.
 * CDP is Chromium-only, so any failure degrades to the historical width-only
 * viewport and records a warning instead of failing the audit.
 */
export async function applyDeviceEmulation(
  page: DeviceEmulationPageLike,
  viewport: { w: number; h: number },
  warnings: string[] = []
): Promise<boolean> {
  await page.setViewportSize({ width: viewport.w, height: viewport.h });

  if (viewport.w > MOBILE_VIEWPORT_MAX_WIDTH) {
    const staleSession = mobileEmulationSessions.get(page as object);
    if (staleSession) {
      const reset = await clearDeviceEmulation(staleSession);
      mobileEmulationSessions.delete(page as object);
      await forceViewportReapply(page, viewport);
      if (!reset) {
        warnings.push(
          "previous mobile emulation may persist — desktop capture may retain mobile characteristics"
        );
      }
    }
    return false;
  }

  let session: CDPSessionLike | null = null;
  try {
    if (typeof page.context !== "function") {
      throw new Error("CDP session unavailable");
    }
    session = await page.context().newCDPSession(page);
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.w,
      height: viewport.h,
      deviceScaleFactor: 3,
      mobile: true
    });
    await session.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 5
    });
    await session.send("Emulation.setUserAgentOverride", {
      userAgent: MOBILE_USER_AGENT,
      platform: "iPhone"
    });
    mobileEmulationSessions.set(page as object, session);
    return true;
  } catch {
    if (session) {
      await clearDeviceEmulation(session);
    }
    mobileEmulationSessions.delete(page as object);
    await forceViewportReapply(page, viewport);
    warnings.push(
      "mobile emulation unavailable — audited at mobile width with desktop input characteristics"
    );
    return false;
  }
}

/**
 * Re-applies the Playwright viewport after a raw-CDP clearDeviceMetricsOverride.
 * Playwright caches the last requested size and no-ops a same-size
 * setViewportSize call, so a plain re-set leaves the page at the browser
 * default — nudge to a different height first to force a real override.
 */
async function forceViewportReapply(
  page: DeviceEmulationPageLike,
  viewport: { w: number; h: number }
): Promise<void> {
  await page.setViewportSize({ width: viewport.w, height: viewport.h + 1 });
  await page.setViewportSize({ width: viewport.w, height: viewport.h });
}

async function clearDeviceEmulation(session: CDPSessionLike): Promise<boolean> {
  const resets: Array<[string, Record<string, unknown>?]> = [
    ["Emulation.clearDeviceMetricsOverride"],
    ["Emulation.setTouchEmulationEnabled", { enabled: false }],
    ["Emulation.setUserAgentOverride", { userAgent: "" }]
  ];
  let success = true;
  for (let i = 0; i < resets.length; i += 1) {
    try {
      await session.send(resets[i][0], resets[i][1]);
    } catch {
      success = false;
      // Attempt every reset even if one CDP domain command is unsupported.
    }
  }
  return success;
}

/**
 * Waits for custom elements present in the document to upgrade, then waits for
 * two stable animation frames based on body height, scroll height, and open
 * shadow-root structure. The bounded wait is advisory: timeouts warn and
 * measurement continues.
 */
export async function waitForCustomElementsHydration(
  page: HydrationPageLike,
  warnings: string[],
  timeoutMs: number = 3500
): Promise<boolean> {
  try {
    let outerTimer: ReturnType<typeof setTimeout> | undefined;
    const evaluation = page.evaluate(async function (limits) {
      var started = Date.now();
      var deadline = started + limits.total;
      var tags: string[] = [];
      var seenTags: Record<string, true> = {};
      var all = document.querySelectorAll("*");
      for (var i = 0; i < all.length; i += 1) {
        var tag = all[i].tagName.toLowerCase();
        if (tag.indexOf("-") !== -1 && !seenTags[tag]) {
          seenTags[tag] = true;
          tags.push(tag);
        }
      }

      var definitionsReady = true;
      if (tags.length > 0) {
        definitionsReady = await Promise.race([
          Promise.all(tags.map(function (tag) {
            return customElements.whenDefined(tag);
          })).then(function () { return true; }),
          new Promise<boolean>(function (resolve) {
            setTimeout(function () { resolve(false); }, Math.min(limits.definitions, limits.total));
          })
        ]);
      }

      function shadowSignals(): { roots: number; elements: number } {
        var roots = 0;
        var elements = 0;
        function walk(root: Document | ShadowRoot): void {
          var nodes = root.querySelectorAll("*");
          for (var j = 0; j < nodes.length; j += 1) {
            var shadow = nodes[j].shadowRoot;
            if (shadow && shadow.childNodes.length > 0) {
              roots += 1;
              elements += shadow.querySelectorAll("*").length;
              walk(shadow);
            }
          }
        }
        walk(document);
        return { roots: roots, elements: elements };
      }

      function snapshot(): string {
        var height = document.body ? document.body.getBoundingClientRect().height : 0;
        var scrollHeight = document.body ? document.body.scrollHeight : 0;
        var shadow = shadowSignals();
        return [
          String(Math.round(height * 10) / 10),
          String(scrollHeight),
          String(shadow.roots),
          String(shadow.elements)
        ].join(":");
      }

      var previous = snapshot();
      var stableFrames = 0;
      var stabilityStarted = Date.now();
      // Ceiling: async rendering that changes none of these signals can still be
      // measured early. This wait is advisory by design, not a readiness proof.
      while (
        Date.now() < deadline &&
        (stableFrames < 2 || Date.now() - stabilityStarted < limits.observation)
      ) {
        var remaining = Math.max(0, deadline - Date.now());
        await Promise.race([
          new Promise<void>(function (resolve) {
            requestAnimationFrame(function () { resolve(); });
          }),
          new Promise<void>(function (resolve) {
            setTimeout(function () { resolve(); }, remaining);
          })
        ]);
        var current = snapshot();
        stableFrames = current === previous ? stableFrames + 1 : 0;
        previous = current;
      }

      return definitionsReady && stableFrames >= 2;
    }, {
      definitions: Math.min(3000, timeoutMs),
      total: timeoutMs,
      observation: Math.min(250, timeoutMs)
    });

    let hydrated: boolean;
    try {
      hydrated = await Promise.race([
        evaluation,
        new Promise<boolean>(function (resolve) {
          outerTimer = setTimeout(function () { resolve(false); }, 5000);
        })
      ]);
    } finally {
      if (outerTimer !== undefined) clearTimeout(outerTimer);
    }

    if (!hydrated) {
      warnings.push("custom elements may not have finished hydrating");
    }
    return hydrated;
  } catch {
    warnings.push("custom elements may not have finished hydrating");
    return false;
  }
}

export type Theme = "light" | "dark";

export type PageTraits = {
  source: "live" | "static";
  scheme: "light" | "dark" | "mixed" | "unknown";
  bg_luminance: number | null;        // 0..1, body/hero effective background
  text_density: number | null;        // visible text chars / total page height px
  section_count: number;
  image_count: number;
  video_count: number;
  canvas_count: number;
  webgl: boolean | null;              // live only: WebGL context detectable on a canvas
  backdrop_filter: boolean;
  animation_count: number | null;     // live only: document.getAnimations().length incl. infinite
  scroll_effects: boolean | null;     // live only: heuristic — elements with transform/opacity transitions gated off-viewport, or scroll listeners
  font_families: string[];            // distinct families actually in use (live) / declared in CSS text (static)
  max_heading_px: number | null;      // largest h1-h3 computed font-size (live)
  gradient_count: number;
  loader_hint: boolean;               // full-viewport fixed overlay early in DOM, or role=progressbar, or class/id matching load|spinner|progress
  viewport_fill: number | null;       // live only: fraction of first viewport covered by content boxes
};

export class CaptureUnavailableError extends Error {
  constructor(message: string = CAPTURE_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = "CaptureUnavailableError";
  }
}

/**
 * Wall-clock ceiling for one capture. `timeoutMs` bounds individual Playwright
 * calls, but the steps after goto — hydration, scroll settle, animation settle,
 * trait collection — could each wait on a signal a permanently-animating page
 * never sends, so a capture could block forever with no error. Observed as a
 * 30-minute silent hang binding apple.com/airpods-pro as a taste reference.
 */
export const CAPTURE_DEADLINE_MS = 90000;

export class CaptureTimeoutError extends Error {
  constructor(url: string, deadlineMs: number) {
    super(
      "Capture of " + url + " exceeded " + Math.round(deadlineMs / 1000) +
        "s and was aborted. Heavy pages with continuous animation or never-idle " +
        "network can outlast the capture budget; raise overall_timeout_ms to retry."
    );
    this.name = "CaptureTimeoutError";
  }
}

export type VideoArtifactReason =
  | "preload-none"
  | "autoplay-blocked"
  | "empty-src"
  | "decode-error"
  | "unknown";

export type VideoArtifact = {
  selector: string;
  /** The `preload` attribute value on the element (e.g. "none", "auto", "metadata"). */
  preload: string;
  renderedBlank: boolean;
  /**
   * Discriminated reason for the blank-video detection.
   *
   * - `"preload-none"`: element has preload=none and never buffered (lazy-load pattern — likely not a real defect)
   * - `"autoplay-blocked"`: play() was rejected with NotAllowedError (browser autoplay policy — likely not a real defect)
   * - `"empty-src"`: currentSrc is empty or networkState is NETWORK_NO_SOURCE — genuine missing/broken source
   * - `"decode-error"`: video.error.code is set (MEDIA_ERR_*) — genuine decode/network failure
   * - `"unknown"`: did not match any specific classification
   *
   * @deprecated The legacy value `"unloaded-video-artifact"` is no longer emitted by this library but
   *   may appear in data produced by older versions. Callers should treat it as `"unknown"`.
   */
  reason: VideoArtifactReason | "unloaded-video-artifact";
  /** Raw HTMLMediaElement.error.code value (1–4, MEDIA_ERR_* constants), if an error is set. */
  errorCode?: number;
  /** Raw HTMLMediaElement.networkState value at probe time. */
  networkState?: number;
};

export type CaptureResult<T = unknown> = {
  url: string;
  renderedHtml: string;
  screenshotBase64: string;
  viewport: { w: number; h: number };
  mobile_emulation?: boolean;
  theme?: Theme;
  scrolledToBottom: boolean;
  /**
   * True when all finite (non-looping) CSS animations/transitions on the page reached
   * quiescence before capture; false when the settle wait timed out or the browser has
   * no `document.getAnimations` support (older engines / the file:// no-browser fallback).
   */
  animationsSettled: boolean;
  /**
   * Wall-clock milliseconds spent inside the VIEWPORT animation-settle wait, and
   * nothing else — not launch, not navigation, not the screenshot. It exists so a
   * test can assert "this page did not consume the settle cap" by measuring the
   * settle itself; timing the whole `capturePage` call measures the runner's speed
   * and reports a slow CI box as a settle-cap defect (it did, 2026-07-24: 3967ms
   * total against a 2800ms bound with the settle wait almost certainly near zero).
   *
   * Deliberately NOT the total settle time: the scroll-phase settle inside
   * `settleScrollReveals` is bounded by the scroll cap and already announces itself
   * through `scroll-animation-settle-cap-reached`. Summing the two would produce a
   * number no single cap explains.
   *
   * Absent on the file:// fallback, which never runs a settle wait at all.
   */
  viewportAnimationSettleMs?: number;
  /** Vertical scroll position at the moment the capture was taken. */
  captureScrollY: number;
  /** Capture-integrity warnings that can make downstream audit findings untrustworthy. */
  capture_warnings: string[];
  videoArtifacts: VideoArtifact[];
  imageEdges?: ImageEdgeSample[];
  traits?: PageTraits;
  warnings: string[];
  /** What `CaptureOptions.inspect` returned, when it was given and did not throw. */
  inspection?: T;
  /** The message `CaptureOptions.inspect` threw, when it threw. The capture itself still succeeds. */
  inspectionError?: string;
};

export type Interaction = { selector: string; event: "hover" | "click" | "focus"; delay_ms: number };

export type CaptureOptions<T = unknown> = {
  interactions?: Interaction[];
  scroll_settle?: boolean;
  viewport?: { w: number; h: number };
  theme?: Theme;
  collectImageEdges?: boolean;
  collectTraits?: boolean;
  timeoutMs?: number;
  /** Maximum time to wait for finite entrance animations. Default 3000ms; hard-capped at 10000ms. */
  animation_settle_timeout_ms?: number;
  /** Wall-clock ceiling for the whole capture. Default {@link CAPTURE_DEADLINE_MS}. */
  overall_timeout_ms?: number;
  /**
   * Runs on the new page before navigation, for example to install request
   * interception. A throw aborts the capture. The page is a Playwright Page.
   */
  beforeNavigate?: (page: any) => Promise<void>;
  /**
   * Runs on the loaded, settled page in the same browser after the screenshot
   * and before the browser closes. Its result is returned as `inspection`; a
   * throw is returned as `inspectionError` and a warning. The page is a
   * Playwright Page. With this or `beforeNavigate` set, a missing browser throws
   * CaptureUnavailableError instead of taking the file:// no-browser fallback.
   */
  inspect?: (page: any) => Promise<T>;
  /** Aborting closes the browser, as the deadline does, and the capture throws CaptureAbortedError. */
  signal?: AbortSignal;
};

export class CaptureAbortedError extends Error {
  constructor(url: string) {
    super("The capture of " + url + " was stopped.");
    this.name = "CaptureAbortedError";
  }
}

export async function capturePage<T = unknown>(url: string, opts?: CaptureOptions<T>): Promise<CaptureResult<T>> {
  const viewport = opts && opts.viewport ? opts.viewport : { w: 1440, h: 900 };
  const timeoutMs = opts && typeof opts.timeoutMs === "number" ? opts.timeoutMs : 30000;
  const scrollSettle = opts ? opts.scroll_settle === true : false;
  const theme = opts && opts.theme ? opts.theme : undefined;
  const collectImageEdges = opts ? opts.collectImageEdges === true : false;
  const collectTraits = opts ? opts.collectTraits === true : false;
  const animationSettleTimeoutMs = boundedAnimationSettleTimeout(
    opts && typeof opts.animation_settle_timeout_ms === "number"
      ? opts.animation_settle_timeout_ms
      : ANIMATION_SETTLE_TIMEOUT_MS
  );
  const deadlineMs =
    opts && typeof opts.overall_timeout_ms === "number" && opts.overall_timeout_ms > 0
      ? opts.overall_timeout_ms
      : CAPTURE_DEADLINE_MS;
  let browser: BrowserLike | null = null;
  const warnings: string[] = [];
  const captureWarnings: string[] = [];
  // Closing the browser is what unblocks a hung step: the pending Playwright
  // call rejects, so the normal error path runs instead of waiting forever.
  let deadlineHit = false;
  const deadlineTimer = setTimeout(function () {
    deadlineHit = true;
    if (browser !== null) {
      Promise.resolve(browser.close()).catch(function () {});
    }
  }, deadlineMs);
  if (typeof deadlineTimer.unref === "function") deadlineTimer.unref();
  const signal = opts && opts.signal ? opts.signal : undefined;
  if (signal && signal.aborted) {
    clearTimeout(deadlineTimer);
    throw new CaptureAbortedError(url);
  }
  const onAbort = function () {
    if (browser !== null) Promise.resolve(browser.close()).catch(function () {});
  };
  if (signal) signal.addEventListener("abort", onAbort, { once: true });

  try {
    assertPageUrl(url);
    try {
      browser = await launchAuditChromium() as unknown as BrowserLike;
      if (signal && signal.aborted) throw new CaptureAbortedError(url);
    } catch (error) {
      if (error instanceof CaptureAbortedError) throw error;
      if (opts && (typeof opts.inspect === "function" || typeof opts.beforeNavigate === "function")) {
        throw new CaptureUnavailableError();
      }
      const fallback = captureFileUrlWithoutBrowser(
        url,
        viewport,
        scrollSettle,
        opts && Array.isArray(opts.interactions) ? opts.interactions : [],
        collectTraits,
        warnings,
        error
      );
      if (fallback !== null) {
        return fallback as CaptureResult<T>;
      }
      throw new CaptureUnavailableError();
    }

    const page = await browser.newPage();
    const mobileEmulation = await applyDeviceEmulation(page, viewport, warnings);

    if (theme && typeof page.emulateMedia === "function") {
      try {
        await page.emulateMedia({ colorScheme: theme });
      } catch (error) {
        warnings.push("Failed to emulate color scheme " + theme + ": " + errorMessage(error));
      }
    }

    if (opts && typeof opts.beforeNavigate === "function") {
      await opts.beforeNavigate(page);
    }

    const navigation = await gotoAllowed(page, url, { waitUntil: "load", timeout: timeoutMs });
    await waitForCustomElementsHydration(page, warnings);

    if (theme) {
      // Many sites toggle dark mode via a documentElement attribute/class rather
      // than (or in addition to) prefers-color-scheme. Set both so the captured
      // DOM reflects the requested theme regardless of the site's toggle scheme.
      try {
        await page.evaluate(function (t: string) {
          document.documentElement.setAttribute("data-theme", t);
          document.documentElement.classList.toggle("dark", t === "dark");
          document.documentElement.classList.toggle("light", t === "light");
        }, theme);
        await page.waitForTimeout(120);
      } catch (error) {
        warnings.push("Failed to apply theme attribute " + theme + ": " + errorMessage(error));
      }
    }

    let scrolledToBottom = false;
    let scrollAnimationsSettled = true;
    let videoArtifacts: VideoArtifact[] = [];

    if (scrollSettle) {
      const scrollResult = await settleScrollReveals(
        page,
        viewport.h,
        warnings,
        captureWarnings
      );
      scrolledToBottom = scrollResult.scrolledToBottom;
      scrollAnimationsSettled = scrollResult.animationsSettled;
      videoArtifacts = await detectVideoArtifacts(page, warnings);
      await returnToTopAndSettle(page, warnings, captureWarnings);
    }

    const interactions = opts && Array.isArray(opts.interactions) ? opts.interactions : [];
    // Run requested states after the canonical return-to-top settle. Playwright
    // may intentionally bring an offscreen interaction target into view; do not
    // force another top scroll afterward because that would cancel real :hover.
    for (const interaction of interactions) {
      const selector = interaction.selector;
      const event = interaction.event;
      const delayMs = typeof interaction.delay_ms === "number" ? interaction.delay_ms : 0;

      try {
        if (event === "hover") {
          await page.hover(selector, { timeout: timeoutMs });
        } else if (event === "click") {
          await page.click(selector, { timeout: timeoutMs });
        } else if (event === "focus") {
          await page.focus(selector, { timeout: timeoutMs });
        } else {
          warnings.push("Unknown interaction event: " + event);
          await page.waitForTimeout(delayMs);
          continue;
        }
      } catch (error) {
        warnings.push("Interaction failed (" + event + " " + selector + "): " + errorMessage(error));
      }

      await page.waitForTimeout(delayMs);
    }

    const viewportSettleStartedAt = Date.now();
    const viewportAnimationsSettled = await waitForAnimationsToSettle(
      page,
      warnings,
      animationSettleTimeoutMs
    );
    const viewportAnimationSettleMs = Date.now() - viewportSettleStartedAt;
    const animationsSettled = scrollAnimationsSettled && viewportAnimationsSettled;

    const falseBlankWarning = await detectFalseBlankCapture(page, warnings, captureWarnings);
    if (falseBlankWarning !== null) {
      captureWarnings.push(falseBlankWarning);
    }

    let traits: PageTraits | undefined = undefined;
    if (collectTraits) {
      traits = await collectPageTraits(page, warnings);
    }

    let imageEdges: ImageEdgeSample[] | undefined = undefined;
    if (collectImageEdges) {
      imageEdges = await sampleImageEdges(page, warnings);
    }

    const renderedHtml = await page.content();
    const captureScrollY = await page.evaluate(function () {
      return window.scrollY;
    });
    const screenshotBuffer = await page.screenshot({ fullPage: true });
    const screenshotBase64 = screenshotBuffer.toString("base64");

    let inspection: T | undefined = undefined;
    let inspectionError: string | undefined = undefined;
    if (opts && typeof opts.inspect === "function") {
      try {
        inspection = await opts.inspect(page);
      } catch (error) {
        if (deadlineHit) throw error;
        inspectionError = errorMessage(error);
        warnings.push("Page inspection failed: " + inspectionError);
      }
    }

    navigation.check();
    const result: CaptureResult<T> = {
      url: url,
      renderedHtml: renderedHtml,
      screenshotBase64: screenshotBase64,
      viewport: viewport,
      mobile_emulation: mobileEmulation,
      theme: theme,
      scrolledToBottom: scrolledToBottom,
      animationsSettled: animationsSettled,
      viewportAnimationSettleMs: viewportAnimationSettleMs,
      captureScrollY: captureScrollY,
      capture_warnings: captureWarnings,
      videoArtifacts: videoArtifacts,
      imageEdges: imageEdges,
      traits: traits,
      warnings: warnings
    };
    if (opts && typeof opts.inspect === "function") {
      result.inspection = inspection;
      if (inspectionError !== undefined) result.inspectionError = inspectionError;
    }
    return result;
  } catch (error) {
    // A step that failed only because the deadline closed the browser out from
    // under it reports as a timeout, not as whatever Playwright happened to say.
    if (signal && signal.aborted) throw new CaptureAbortedError(url);
    if (deadlineHit) throw new CaptureTimeoutError(url, deadlineMs);
    throw error;
  } finally {
    clearTimeout(deadlineTimer);
    if (signal) signal.removeEventListener("abort", onAbort);
    if (browser !== null) {
      try {
        await browser.close();
      } catch (error) {
        warnings.push("Failed to close browser: " + errorMessage(error));
      }
    }
  }
}

export function annotateVideoArtifacts(elements: any[]): VideoArtifact[] {
  if (!Array.isArray(elements)) {
    return [];
  }

  const artifacts: VideoArtifact[] = [];
  for (let i = 0; i < elements.length; i += 1) {
    const element = elements[i];
    if (element === null || typeof element !== "object") {
      continue;
    }

    const role = element.role;
    const isVideoLike = role === "video" || role === "img";
    const isBlank = element.blank === true || element.renderedBlank === true;
    if (!isVideoLike || !isBlank) {
      continue;
    }

    artifacts.push({
      selector: String(element.selector || element.label || "video"),
      preload: String(element.preload || "none"),
      renderedBlank: true,
      reason: "unknown"
    });
  }

  return artifacts;
}

/** Input shape consumed by {@link classifyVideoArtifact}. All fields are optional so that
 *  partial probe data (e.g. from older code paths or static-HTML fallbacks) is still classifiable.
 */
export type VideoProbeData = {
  /** `HTMLMediaElement.currentSrc` — empty string when no source is resolved. */
  currentSrc?: string;
  /** `HTMLMediaElement.networkState` — 0=EMPTY, 1=IDLE, 2=LOADING, 3=NO_SOURCE. */
  networkState?: number;
  /** `HTMLMediaElement.error?.code` — set when a media error occurred (MEDIA_ERR_* 1–4). */
  errorCode?: number;
  /**
   * Name of the DOMException thrown by the play() promise (if any).
   * "NotAllowedError" → autoplay policy; "NotSupportedError" → unsupported source.
   */
  playRejection?: string;
  /** Value of the `preload` attribute. */
  preload?: string;
  /** `HTMLMediaElement.readyState` — 0=HAVE_NOTHING … 4=HAVE_ENOUGH_DATA. */
  readyState?: number;
};

/**
 * Pure, synchronous classifier that maps raw video probe data to a {@link VideoArtifactReason}.
 *
 * Priority (first match wins):
 * 1. `empty-src`    — currentSrc is empty OR networkState === NETWORK_NO_SOURCE (3)
 * 2. `decode-error` — errorCode is set (1–4)
 * 3. `autoplay-blocked` — play() rejected with NotAllowedError
 * 4. `preload-none` — preload attribute is "none" and readyState < 2
 * 5. `unknown`      — none of the above
 *
 * This is exported so it can be unit-tested in isolation without a browser.
 */
export function classifyVideoArtifact(probe: VideoProbeData): VideoArtifactReason {
  const NETWORK_NO_SOURCE = 3;

  // 1. No source resolved or network reports no source
  if (
    probe.currentSrc === "" ||
    probe.networkState === NETWORK_NO_SOURCE
  ) {
    return "empty-src";
  }

  // 2. A media error code is set
  if (typeof probe.errorCode === "number" && probe.errorCode > 0) {
    return "decode-error";
  }

  // 3. Autoplay was blocked by the browser
  if (probe.playRejection === "NotAllowedError") {
    return "autoplay-blocked";
  }

  // 4. Lazy-load pattern: preload=none and video never buffered
  if (
    typeof probe.preload === "string" &&
    probe.preload.toLowerCase() === "none" &&
    typeof probe.readyState === "number" &&
    probe.readyState < 2
  ) {
    return "preload-none";
  }

  return "unknown";
}

async function collectPageTraits(page: PageLike, warnings: string[]): Promise<PageTraits> {
  try {
    return await page.evaluate(function () {
      type ProbeColor = { r: number; g: number; b: number; a: number };
      type ProbeTraits = {
        source: "live";
        scheme: "light" | "dark" | "mixed" | "unknown";
        bg_luminance: number | null;
        text_density: number | null;
        section_count: number;
        image_count: number;
        video_count: number;
        canvas_count: number;
        webgl: boolean | null;
        backdrop_filter: boolean;
        animation_count: number | null;
        scroll_effects: boolean | null;
        font_families: string[];
        max_heading_px: number | null;
        gradient_count: number;
        loader_hint: boolean;
        viewport_fill: number | null;
      };

      function defaults(): ProbeTraits {
        return {
          source: "live",
          scheme: "unknown",
          bg_luminance: null,
          text_density: null,
          section_count: 0,
          image_count: 0,
          video_count: 0,
          canvas_count: 0,
          webgl: null,
          backdrop_filter: false,
          animation_count: null,
          scroll_effects: null,
          font_families: [],
          max_heading_px: null,
          gradient_count: 0,
          loader_hint: false,
          viewport_fill: null
        };
      }

      function count(selector: string): number {
        try {
          return document.querySelectorAll(selector).length;
        } catch {
          return 0;
        }
      }

      function parseColor(value: string): ProbeColor | null {
        var match = /rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)(?:[,\s/]+([0-9.]+))?\s*\)/i.exec(value);
        if (!match) {
          return null;
        }

        return {
          r: Math.max(0, Math.min(255, Number(match[1]))),
          g: Math.max(0, Math.min(255, Number(match[2]))),
          b: Math.max(0, Math.min(255, Number(match[3]))),
          a: match[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(match[4])))
        };
      }

      function composite(top: ProbeColor, bottom: ProbeColor): ProbeColor {
        var alpha = top.a + bottom.a * (1 - top.a);
        if (alpha <= 0) {
          return { r: 255, g: 255, b: 255, a: 1 };
        }
        return {
          r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / alpha,
          g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / alpha,
          b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / alpha,
          a: alpha
        };
      }

      function luminance(color: ProbeColor): number {
        return (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) / 255;
      }

      function schemeFromLuminance(value: number | null): "light" | "dark" | "mixed" | "unknown" {
        if (value === null) {
          return "unknown";
        }
        if (value > 0.6) {
          return "light";
        }
        if (value < 0.35) {
          return "dark";
        }
        return "mixed";
      }

      // The body/html walk misses the common "default-white body, full-viewport
      // dark wrapper div" pattern — the ground the user SEES is the deepest
      // opaque element covering (nearly) the whole first viewport. Scan a
      // bounded set of descendants for one and composite it over the ancestor
      // ground; DOM order means later qualifying elements paint on top.
      function dominantOverlayColor(): ProbeColor | null {
        try {
          var vw = window.innerWidth;
          var vh = window.innerHeight;
          if (!(vw > 0 && vh > 0) || !document.body) {
            return null;
          }
          var all = document.body.querySelectorAll("*");
          var limit = Math.min(all.length, 400);
          var best: ProbeColor | null = null;
          for (var i = 0; i < limit; i += 1) {
            var rect = all[i].getBoundingClientRect();
            var left = Math.max(rect.left, 0);
            var top = Math.max(rect.top, 0);
            var right = Math.min(rect.right, vw);
            var bottom = Math.min(rect.bottom, vh);
            var cover = (Math.max(0, right - left) * Math.max(0, bottom - top)) / (vw * vh);
            if (cover < 0.85) {
              continue;
            }
            var color = parseColor(window.getComputedStyle(all[i]).backgroundColor || "");
            if (color && color.a >= 0.9) {
              best = color;
            }
          }
          return best;
        } catch {
          return null;
        }
      }

      function backgroundLuminance(): number | null {
        try {
          var stack: ProbeColor[] = [];
          var node: Element | null = document.body;
          while (node) {
            var color = parseColor(window.getComputedStyle(node).backgroundColor || "");
            if (color && color.a > 0) {
              stack.push(color);
            }
            node = node.parentElement;
          }

          var effective: ProbeColor = { r: 255, g: 255, b: 255, a: 1 };
          for (var i = stack.length - 1; i >= 0; i -= 1) {
            effective = composite(stack[i], effective);
          }
          var overlay = dominantOverlayColor();
          if (overlay) {
            effective = composite(overlay, effective);
          }
          return luminance(effective);
        } catch {
          return null;
        }
      }

      function detectWebgl(canvases: NodeListOf<HTMLCanvasElement>): boolean | null {
        if (canvases.length === 0) {
          return false;
        }
        for (var i = 0; i < canvases.length; i += 1) {
          try {
            if (canvases[i].getContext("webgl2") || canvases[i].getContext("webgl")) {
              return true;
            }
          } catch {
            // Keep probing other canvases.
          }
        }
        return null;
      }

      function inspectElements(): {
        backdrop: boolean;
        fonts: string[];
        headingPx: number | null;
        scrollEffects: boolean;
        viewportFill: number | null;
        loaderHint: boolean;
      } {
        var all = Array.prototype.slice.call(document.querySelectorAll("*")) as Element[];
        var fonts: string[] = [];
        var seenFonts: Record<string, true> = {};
        var headingPx: number | null = null;
        var backdrop = false;
        var scrollEffects = false;
        var loaderHint = false;
        var viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
        var filled = 0;
        var sampleLimit = Math.min(400, all.length);
        var inspectLimit = Math.min(1200, all.length);

        for (var i = 0; i < inspectLimit; i += 1) {
          var el = all[i];
          var style = window.getComputedStyle(el);
          var backdropValue = style.backdropFilter || (style as any).webkitBackdropFilter || "";
          if (backdropValue && backdropValue !== "none") {
            backdrop = true;
          }

          if (i < sampleLimit) {
            var family = (style.fontFamily || "").split(",")[0].replace(/^["']|["']$/g, "").trim();
            if (family && !seenFonts[family]) {
              seenFonts[family] = true;
              fonts.push(family);
            }
          }

          var rect = el.getBoundingClientRect();
          var absoluteTop = rect.top + window.scrollY;
          var absoluteBottom = rect.bottom + window.scrollY;
          var visibleTop = Math.max(0, absoluteTop);
          var visibleBottom = Math.min(window.innerHeight, absoluteBottom);
          var visibleLeft = Math.max(0, rect.left);
          var visibleRight = Math.min(window.innerWidth, rect.right);
          if (visibleBottom > visibleTop && visibleRight > visibleLeft) {
            filled += (visibleBottom - visibleTop) * (visibleRight - visibleLeft);
          }

          if (absoluteTop > window.innerHeight) {
            var transition = style.transitionProperty || "";
            var animationName = style.animationName || "";
            var transitionTargetsMotion =
              transition === "all" || transition.indexOf("transform") !== -1 || transition.indexOf("opacity") !== -1;
            var animationTargetsMotion = animationName !== "" && animationName !== "none";
            var gatedState =
              Number(style.opacity) < 1 || (style.transform !== "" && style.transform !== "none");
            if ((transitionTargetsMotion || animationTargetsMotion) && gatedState) {
              scrollEffects = true;
            }
          }

          if (i < 40) {
            var classAndId = ((el.getAttribute("class") || "") + " " + (el.getAttribute("id") || "")).toLowerCase();
            var role = (el.getAttribute("role") || "").toLowerCase();
            var fixedFullViewport =
              style.position === "fixed" &&
              rect.width * rect.height >= window.innerWidth * window.innerHeight * 0.75;
            if (
              fixedFullViewport ||
              role === "progressbar" ||
              /load|spinner|progress/.test(classAndId)
            ) {
              loaderHint = true;
            }
          }
        }

        var headings = Array.prototype.slice.call(
          document.querySelectorAll("h1,h2,h3,[class*='display' i],[class*='hero' i]")
        ) as Element[];
        for (var j = 0; j < headings.length; j += 1) {
          if ((headings[j].textContent || "").trim().length === 0) {
            continue;
          }
          var size = Number.parseFloat(window.getComputedStyle(headings[j]).fontSize || "");
          if (Number.isFinite(size)) {
            headingPx = headingPx === null ? size : Math.max(headingPx, size);
          }
        }

        return {
          backdrop: backdrop,
          fonts: fonts,
          headingPx: headingPx,
          scrollEffects: scrollEffects,
          viewportFill: Math.min(1, filled / viewportArea),
          loaderHint: loaderHint
        };
      }

      function countGradients(): number {
        var total = 0;
        var pattern = /(?:linear|radial|conic)-gradient\s*\(/gi;
        try {
          var styleNodes = document.querySelectorAll("style");
          for (var i = 0; i < styleNodes.length; i += 1) {
            total += (styleNodes[i].textContent || "").match(pattern)?.length || 0;
          }
        } catch {
          // Keep the count from other sources.
        }

        try {
          var styled = document.querySelectorAll("[style]");
          for (var j = 0; j < styled.length; j += 1) {
            total += (styled[j].getAttribute("style") || "").match(pattern)?.length || 0;
          }
        } catch {
          // Keep the count from style nodes.
        }

        return total;
      }

      var traits = defaults();
      var canvases = document.querySelectorAll("canvas");
      var inspection = inspectElements();
      var bg = backgroundLuminance();
      traits.scheme = schemeFromLuminance(bg);
      traits.bg_luminance = bg;
      traits.section_count = count("section, main, article");
      traits.image_count = count("img");
      traits.video_count = count("video");
      traits.canvas_count = canvases.length;
      traits.webgl = detectWebgl(canvases);
      traits.backdrop_filter = inspection.backdrop;
      traits.animation_count = typeof document.getAnimations === "function" ? document.getAnimations().length : null;
      traits.scroll_effects = inspection.scrollEffects;
      traits.font_families = inspection.fonts;
      traits.max_heading_px = inspection.headingPx;
      traits.gradient_count = countGradients();
      traits.loader_hint = inspection.loaderHint;
      traits.viewport_fill = inspection.viewportFill;

      try {
        var body = document.body;
        var text = body ? body.innerText || "" : "";
        var height = body ? Math.max(1, body.scrollHeight) : 1;
        traits.text_density = text.length / height;
      } catch {
        traits.text_density = null;
      }

      return traits;
    });
  } catch (error) {
    warnings.push("Failed to collect page traits: " + errorMessage(error));
    return defaultPageTraits("live");
  }
}

function defaultPageTraits(source: "live" | "static"): PageTraits {
  return {
    source: source,
    scheme: "unknown",
    bg_luminance: null,
    text_density: null,
    section_count: 0,
    image_count: 0,
    video_count: 0,
    canvas_count: 0,
    webgl: null,
    backdrop_filter: false,
    animation_count: null,
    scroll_effects: null,
    font_families: [],
    max_heading_px: null,
    gradient_count: 0,
    loader_hint: false,
    viewport_fill: null
  };
}

export function extractStaticTraits(html: string): PageTraits {
  const traits = defaultPageTraits("static");
  const safeHtml = typeof html === "string" ? html : "";
  const styleText = extractStyleText(safeHtml);
  const background = findStaticBackgroundColor(safeHtml, styleText);

  traits.section_count = countTags(safeHtml, "section") + countTags(safeHtml, "main") + countTags(safeHtml, "article");
  traits.image_count = countTags(safeHtml, "img");
  traits.video_count = countTags(safeHtml, "video");
  traits.canvas_count = countTags(safeHtml, "canvas");
  traits.backdrop_filter = /\b-webkit-backdrop-filter\s*:|\bbackdrop-filter\s*:/i.test(styleText);
  traits.gradient_count = countMatches(styleText, /(?:linear|radial|conic)-gradient\s*\(/gi);
  traits.loader_hint = hasStaticLoaderHint(safeHtml);
  traits.font_families = extractFontFamilies(styleText);
  traits.bg_luminance = background === null ? null : colorLuminance(background);
  traits.scheme = schemeFromLuminance(traits.bg_luminance);

  return traits;
}

function extractStyleText(html: string): string {
  const parts: string[] = [];
  const styleTagPattern = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let styleMatch: RegExpExecArray | null = styleTagPattern.exec(html);
  while (styleMatch !== null) {
    parts.push(styleMatch[1]);
    styleMatch = styleTagPattern.exec(html);
  }

  const styleAttrPattern = /\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi;
  let attrMatch: RegExpExecArray | null = styleAttrPattern.exec(html);
  while (attrMatch !== null) {
    parts.push(attrMatch[2]);
    attrMatch = styleAttrPattern.exec(html);
  }

  return parts.join("\n");
}

function countTags(html: string, tagName: string): number {
  return countMatches(html, new RegExp("<" + escapeRegExp(tagName) + "\\b", "gi"));
}

function countMatches(value: string, pattern: RegExp): number {
  const matches = value.match(pattern);
  return matches ? matches.length : 0;
}

function findStaticBackgroundColor(html: string, styleText: string): { r: number; g: number; b: number; a: number } | null {
  const bodyTag = /<body\b[^>]*>/i.exec(html);
  const htmlTag = /<html\b[^>]*>/i.exec(html);
  const candidates: string[] = [];

  if (bodyTag) {
    candidates.push(attributeValue(bodyTag[0], "style") || "");
  }
  if (htmlTag) {
    candidates.push(attributeValue(htmlTag[0], "style") || "");
  }

  const rulePattern = /\b(?:body|html)\b[^{}]*\{([^}]*)\}/gi;
  let ruleMatch: RegExpExecArray | null = rulePattern.exec(styleText);
  while (ruleMatch !== null) {
    candidates.push(ruleMatch[1]);
    ruleMatch = rulePattern.exec(styleText);
  }

  for (let i = 0; i < candidates.length; i += 1) {
    const declaration = backgroundDeclaration(candidates[i]);
    if (!declaration) {
      continue;
    }
    const color = parseStaticColor(declaration);
    if (color !== null) {
      return color;
    }
  }

  return null;
}

function backgroundDeclaration(style: string): string | null {
  const backgroundColor = /\bbackground-color\s*:\s*([^;]+)/i.exec(style);
  if (backgroundColor) {
    return backgroundColor[1].trim();
  }

  const background = /\bbackground\s*:\s*([^;]+)/i.exec(style);
  if (background) {
    return background[1].trim();
  }

  return null;
}

function parseStaticColor(value: string): { r: number; g: number; b: number; a: number } | null {
  const trimmed = value.trim().toLowerCase();
  const hex = /#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(trimmed);
  if (hex) {
    const raw = hex[1];
    if (raw.length === 3) {
      return {
        r: Number.parseInt(raw[0] + raw[0], 16),
        g: Number.parseInt(raw[1] + raw[1], 16),
        b: Number.parseInt(raw[2] + raw[2], 16),
        a: 1
      };
    }
    return {
      r: Number.parseInt(raw.slice(0, 2), 16),
      g: Number.parseInt(raw.slice(2, 4), 16),
      b: Number.parseInt(raw.slice(4, 6), 16),
      a: 1
    };
  }

  const rgb = /rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)(?:[,\s/]+([0-9.]+))?\s*\)/i.exec(trimmed);
  if (rgb) {
    return {
      r: Math.max(0, Math.min(255, Number(rgb[1]))),
      g: Math.max(0, Math.min(255, Number(rgb[2]))),
      b: Math.max(0, Math.min(255, Number(rgb[3]))),
      a: rgb[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(rgb[4])))
    };
  }

  const named: Record<string, { r: number; g: number; b: number; a: number }> = {
    black: { r: 0, g: 0, b: 0, a: 1 },
    white: { r: 255, g: 255, b: 255, a: 1 },
    transparent: { r: 255, g: 255, b: 255, a: 0 },
    canvas: { r: 255, g: 255, b: 255, a: 1 },
    snow: { r: 255, g: 250, b: 250, a: 1 },
    ivory: { r: 255, g: 255, b: 240, a: 1 },
    linen: { r: 250, g: 240, b: 230, a: 1 },
    navy: { r: 0, g: 0, b: 128, a: 1 },
    midnightblue: { r: 25, g: 25, b: 112, a: 1 }
  };

  return named[trimmed] || null;
}

function colorLuminance(color: { r: number; g: number; b: number; a: number }): number {
  const composited = color.a < 1
    ? {
        r: color.r * color.a + 255 * (1 - color.a),
        g: color.g * color.a + 255 * (1 - color.a),
        b: color.b * color.a + 255 * (1 - color.a)
      }
    : color;
  return (0.2126 * composited.r + 0.7152 * composited.g + 0.0722 * composited.b) / 255;
}

function schemeFromLuminance(value: number | null): "light" | "dark" | "mixed" | "unknown" {
  if (value === null) {
    return "unknown";
  }
  if (value > 0.6) {
    return "light";
  }
  if (value < 0.35) {
    return "dark";
  }
  return "mixed";
}

function hasStaticLoaderHint(html: string): boolean {
  if (/\brole\s*=\s*["']progressbar["']/i.test(html)) {
    return true;
  }
  if (/\b(?:class|id|aria-label)\s*=\s*["'][^"']*(?:load|spinner|progress)[^"']*["']/i.test(html)) {
    return true;
  }

  const early = html.slice(0, 4000);
  return /\bposition\s*:\s*fixed/i.test(early) && /(?:100vh|100dvh|inset\s*:\s*0|top\s*:\s*0)/i.test(early);
}

function extractFontFamilies(styleText: string): string[] {
  const families: string[] = [];
  const seen: Record<string, true> = {};
  const familyPattern = /\bfont-family\s*:\s*([^;}{]+)/gi;
  let match: RegExpExecArray | null = familyPattern.exec(styleText);

  while (match !== null) {
    const family = match[1].split(",")[0].replace(/^["']|["']$/g, "").trim();
    if (family && !seen[family]) {
      seen[family] = true;
      families.push(family);
    }
    match = familyPattern.exec(styleText);
  }

  return families;
}

function captureFileUrlWithoutBrowser(
  url: string,
  viewport: { w: number; h: number },
  scrollSettle: boolean,
  interactions: Interaction[],
  collectTraits: boolean,
  warnings: string[],
  launchError: unknown
): CaptureResult | null {
  if (!url.startsWith("file://")) {
    return null;
  }
  assertPageUrl(url);

  let html = "";
  try {
    html = readAllowedFile(fileURLToPath(url), MAX_SOURCE_BYTES).toString("utf8");
  } catch (error) {
    // A refusal of ours (not a file, too large, outside the folder) has no system code; say it.
    if (!(error as NodeJS.ErrnoException).code) throw error;
    warnings.push("Failed to read file URL for browserless capture: " + errorMessage(error));
    return null;
  }

  // Nothing but the page itself is read here, so a page with stylesheets would be
  // graded without its styles.
  var stylesheets = unloadedStylesheets(html);
  if (stylesheets.length > 0) {
    throw new Error("Not graded: Chromium is not available, so the page's stylesheets were not loaded (" + stylesheets.join(", ") + "). Run: npx playwright install chromium");
  }

  warnings.push("Browser launch failed; used file URL fallback: " + errorMessage(launchError));
  if (interactions.length > 0) {
    warnings.push("Interactions skipped: browser unavailable (file:// fallback)");
  }

  const renderedHtml = scrollSettle ? applyScrollSettleFallback(html) : html;
  const traits = collectTraits ? extractStaticTraits(renderedHtml) : undefined;
  return {
    url: url,
    renderedHtml: renderedHtml,
    screenshotBase64: EMPTY_PNG_BASE64,
    viewport: viewport,
    mobile_emulation: false,
    scrolledToBottom: scrollSettle,
    // No live browser in this fallback path, so there is no Animations API to poll.
    animationsSettled: false,
    captureScrollY: 0,
    capture_warnings: ["capture-integrity: browser unavailable — reveal/settle checks not run"],
    videoArtifacts: scrollSettle ? extractVideoArtifactsFromHtml(renderedHtml) : [],
    traits: traits,
    warnings: warnings
  };
}

// Linked and imported stylesheets named in the source, comments left out.
function unloadedStylesheets(html: string): string[] {
  var source = html.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  var found: string[] = [];
  for (var link of source.match(/<link\b[^>]*>/gi) || []) {
    if (!/\brel\s*=\s*["']?[^"'>]*stylesheet/i.test(link)) continue;
    var href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(link);
    found.push((href && (href[1] || href[2] || href[3])) || "a link with no href");
  }
  for (var style of source.match(/<style\b[^>]*>[\s\S]*?(?:<\/style|$)/gi) || []) {
    if (/@import\b/i.test(style)) found.push("@import");
  }
  return found;
}

function applyScrollSettleFallback(html: string): string {
  if (!html.includes("classList.add") || !html.includes("revealed")) {
    return html;
  }

  return addClassToLikelyRevealTarget(html, "revealed");
}

function addClassToLikelyRevealTarget(html: string, className: string): string {
  const revealTargetPattern =
    /<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^>]*(?:id|data-testid|aria-label)\s*=\s*["'][^"']*reveal[^"']*["'][^>]*)>/i;

  return html.replace(revealTargetPattern, function (match, tagName, attrs) {
    const classAttrPattern = /\sclass\s*=\s*(["'])(.*?)\1/i;
    if (classAttrPattern.test(attrs)) {
      const updatedAttrs = attrs.replace(classAttrPattern, function (
        classMatch: string,
        quote: string,
        value: string
      ) {
        const classes = String(value).split(/\s+/).filter(Boolean);
        if (classes.indexOf(className) === -1) {
          classes.push(className);
        }
        return ' class=' + quote + classes.join(" ") + quote;
      });
      return "<" + tagName + updatedAttrs + ">";
    }

    return "<" + tagName + attrs + ' class="' + className + '">';
  });
}

function extractVideoArtifactsFromHtml(html: string): VideoArtifact[] {
  const artifacts: VideoArtifact[] = [];
  const videoTagPattern = /<video\b[^>]*>/gi;
  let match: RegExpExecArray | null = videoTagPattern.exec(html);

  while (match !== null) {
    const tag = match[0];
    const preload = attributeValue(tag, "preload") || "";
    const src = attributeValue(tag, "src") || "";
    // Static HTML can only determine preload=none and missing src.
    // Richer signals (networkState, error.code, play rejection) require a live browser.
    const reason: VideoArtifactReason = src === "" && preload.toLowerCase() !== "none"
      ? "empty-src"
      : preload.toLowerCase() === "none"
      ? "preload-none"
      : "unknown";

    if (preload.toLowerCase() === "none" || src === "") {
      artifacts.push({
        selector: videoSelectorFromTag(tag, artifacts.length),
        preload: preload,
        renderedBlank: true,
        reason: reason
      });
    }

    match = videoTagPattern.exec(html);
  }

  return artifacts;
}

function videoSelectorFromTag(tag: string, index: number): string {
  const testId = attributeValue(tag, "data-testid");
  if (testId) {
    return '[data-testid="' + escapeCssString(testId) + '"]';
  }

  const id = attributeValue(tag, "id");
  if (id) {
    return "#" + escapeCssIdentifier(id);
  }

  return "video:nth-of-type(" + (index + 1) + ")";
}

function attributeValue(tag: string, name: string): string | null {
  const pattern = new RegExp("\\s" + escapeRegExp(name) + "\\s*=\\s*([\"'])(.*?)\\1", "i");
  const match = pattern.exec(tag);
  if (!match) {
    return null;
  }
  return match[2];
}

const ANIMATION_SETTLE_TIMEOUT_MS = 3000;
const MAX_ANIMATION_SETTLE_TIMEOUT_MS = 10000;
const SCROLL_SETTLE_STEP_DELAY_MS = 80;
const SCROLL_SETTLE_BOTTOM_POLL_MS = 120;
const SCROLL_SETTLE_BOTTOM_QUIESCENCE_MS = 400;
const SCROLL_SETTLE_BOTTOM_STABLE_CHECKS = 2;
const SCROLL_SETTLE_RETURN_DELAY_MS = 160;
const SCROLL_SETTLE_TOTAL_TIMEOUT_MS = 4000;
const SCROLL_SETTLE_ANIMATION_RESERVE_MS = 2000;
const SCROLL_SETTLE_WALK_TIMEOUT_MS =
  SCROLL_SETTLE_TOTAL_TIMEOUT_MS - SCROLL_SETTLE_ANIMATION_RESERVE_MS;
const SCROLL_SETTLE_FORCE_GRACE_MS = 600;
const ANIMATION_SETTLE_QUIESCENCE_MS = 180;
const FALSE_BLANK_THRESHOLD = 0.3;

function boundedAnimationSettleTimeout(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs)) {
    return ANIMATION_SETTLE_TIMEOUT_MS;
  }
  // Playwright interprets timeout:0 as "no timeout", so the lower bound must
  // remain positive to preserve the hard-cap guarantee.
  return Math.max(1, Math.min(MAX_ANIMATION_SETTLE_TIMEOUT_MS, Math.round(timeoutMs)));
}

async function scrollToInstantly(
  page: PageLike,
  targetY: number
): Promise<{ scrollY: number; scrollHeight: number; viewportHeight: number }> {
  return page.evaluate(function (nextY) {
    var root = document.documentElement;
    var body = document.body;
    // ScrollOptions behavior:"instant" overrides CSS scroll-behavior:smooth at
    // the spec level. An inline style override is NOT reliable here: Blink can
    // resolve the scroll behavior from a stale computed style when the override
    // is set in the same synchronous script, silently starting a smooth
    // animation that leaves scrollY mid-flight at capture time.
    window.scrollTo({ top: nextY, left: 0, behavior: "instant" });

    return {
      scrollY: window.scrollY,
      scrollHeight: Math.max(root ? root.scrollHeight : 0, body ? body.scrollHeight : 0),
      viewportHeight: window.innerHeight
    };
  }, targetY);
}

async function installBottomMutationObserver(page: PageLike): Promise<void> {
  await page.evaluate(function () {
    var captureWindow = window as typeof window & {
      __ravenCaptureBottomMutations?: {
        lastMutationAt: number;
        observer: MutationObserver;
      };
    };
    if (captureWindow.__ravenCaptureBottomMutations) {
      return;
    }
    var state: { lastMutationAt: number; observer: MutationObserver } = {
      lastMutationAt: performance.now(),
      observer: null as unknown as MutationObserver
    };
    var observer = new MutationObserver(function () {
      state.lastMutationAt = performance.now();
    });
    state.observer = observer;
    captureWindow.__ravenCaptureBottomMutations = state;
    observer.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true
    });
  });
}

async function bottomMutationQuietForMs(page: PageLike): Promise<number> {
  return page.evaluate(function () {
    var captureWindow = window as typeof window & {
      __ravenCaptureBottomMutations?: { lastMutationAt: number };
    };
    var state = captureWindow.__ravenCaptureBottomMutations;
    return state ? Math.max(0, performance.now() - state.lastMutationAt) : 0;
  });
}

async function removeBottomMutationObserver(page: PageLike): Promise<void> {
  await page.evaluate(function () {
    var captureWindow = window as typeof window & {
      __ravenCaptureBottomMutations?: { observer: MutationObserver };
    };
    var state = captureWindow.__ravenCaptureBottomMutations;
    if (state) {
      state.observer.disconnect();
      delete captureWindow.__ravenCaptureBottomMutations;
    }
  });
}

async function settleScrollReveals(
  page: PageLike,
  viewportHeight: number,
  warnings: string[],
  captureWarnings: string[]
): Promise<{ scrolledToBottom: boolean; animationsSettled: boolean }> {
  const startedAt = Date.now();
  const walkDeadline = startedAt + SCROLL_SETTLE_WALK_TIMEOUT_MS;
  const settleDeadline = startedAt + SCROLL_SETTLE_TOTAL_TIMEOUT_MS;
  let observerInstalled = false;
  try {
    let metrics = await scrollToInstantly(page, 0);
    await page.waitForTimeout(SCROLL_SETTLE_STEP_DELAY_MS);
    metrics = await scrollToInstantly(page, metrics.scrollY);
    const stepHeight = Math.max(1, viewportHeight || metrics.viewportHeight || 1);
    let reachedBottom = false;
    let stableBottomChecks = 0;

    while (Date.now() < walkDeadline) {
      const maxScrollY = Math.max(0, metrics.scrollHeight - metrics.viewportHeight);
      if (metrics.scrollY >= maxScrollY - 1) {
        if (!observerInstalled) {
          await installBottomMutationObserver(page);
          observerInstalled = true;
        }
        const priorHeight = metrics.scrollHeight;
        const waitMs = Math.min(
          SCROLL_SETTLE_BOTTOM_POLL_MS,
          Math.max(0, walkDeadline - Date.now())
        );
        if (waitMs <= 0) {
          break;
        }
        await page.waitForTimeout(waitMs);
        metrics = await scrollToInstantly(page, metrics.scrollY);
        const currentMaxScrollY = Math.max(0, metrics.scrollHeight - metrics.viewportHeight);
        if (metrics.scrollHeight === priorHeight && metrics.scrollY >= currentMaxScrollY - 1) {
          stableBottomChecks += 1;
          const quietForMs = await bottomMutationQuietForMs(page);
          if (
            stableBottomChecks >= SCROLL_SETTLE_BOTTOM_STABLE_CHECKS &&
            quietForMs >= SCROLL_SETTLE_BOTTOM_QUIESCENCE_MS
          ) {
            reachedBottom = true;
            break;
          }
        } else {
          stableBottomChecks = 0;
        }
        continue;
      }
      stableBottomChecks = 0;
      const nextY = Math.min(maxScrollY, metrics.scrollY + stepHeight);
      metrics = await scrollToInstantly(page, nextY);
      await page.waitForTimeout(SCROLL_SETTLE_STEP_DELAY_MS);
      metrics = await scrollToInstantly(page, metrics.scrollY);
    }

    if (!reachedBottom) {
      captureWarnings.push(
        "scroll-settle-cap-reached: stepwise reveal walk exceeded " +
        SCROLL_SETTLE_WALK_TIMEOUT_MS +
        "ms; middle content on a very long page may remain unrevealed"
      );
      metrics = await scrollToInstantly(page, Number.MAX_SAFE_INTEGER);
      if (!observerInstalled) {
        await installBottomMutationObserver(page);
        observerInstalled = true;
      }
      stableBottomChecks = 0;
      const graceDeadline = Date.now() + SCROLL_SETTLE_FORCE_GRACE_MS;
      while (Date.now() < graceDeadline) {
        const priorHeight = metrics.scrollHeight;
        const waitMs = Math.min(
          SCROLL_SETTLE_BOTTOM_POLL_MS,
          Math.max(0, graceDeadline - Date.now())
        );
        if (waitMs <= 0) {
          break;
        }
        await page.waitForTimeout(waitMs);
        metrics = await scrollToInstantly(page, metrics.scrollY);
        const currentMaxScrollY = Math.max(0, metrics.scrollHeight - metrics.viewportHeight);
        if (metrics.scrollHeight === priorHeight && metrics.scrollY >= currentMaxScrollY - 1) {
          stableBottomChecks += 1;
          const quietForMs = await bottomMutationQuietForMs(page);
          if (
            stableBottomChecks >= SCROLL_SETTLE_BOTTOM_STABLE_CHECKS &&
            quietForMs >= SCROLL_SETTLE_BOTTOM_QUIESCENCE_MS
          ) {
            reachedBottom = true;
            break;
          }
        } else {
          stableBottomChecks = 0;
          metrics = await scrollToInstantly(page, Number.MAX_SAFE_INTEGER);
        }
      }
    }

    if (observerInstalled) {
      await removeBottomMutationObserver(page);
      observerInstalled = false;
    }

    const remainingMs = Math.max(1, settleDeadline - Date.now());
    const animationsSettled = await waitForAnimationsToSettle(
      page,
      warnings,
      remainingMs,
      true
    );
    if (!animationsSettled) {
      captureWarnings.push(
        "scroll-animation-settle-cap-reached: finite reveal animations were still running after the " +
        SCROLL_SETTLE_TOTAL_TIMEOUT_MS +
        "ms scroll-settle cap"
      );
    }

    return { scrolledToBottom: reachedBottom, animationsSettled: animationsSettled };
  } catch (error) {
    const warning = "Failed to step-scroll reveal content: " + errorMessage(error);
    warnings.push(warning);
    captureWarnings.push("capture-integrity: " + warning);
    if (observerInstalled) {
      try {
        await removeBottomMutationObserver(page);
      } catch {
        // Preserve the original capture-integrity failure.
      }
    }
    return { scrolledToBottom: false, animationsSettled: false };
  }
}

async function returnToTopAndSettle(
  page: PageLike,
  warnings: string[],
  captureWarnings: string[]
): Promise<void> {
  try {
    await scrollToInstantly(page, 0);
    await page.waitForTimeout(SCROLL_SETTLE_RETURN_DELAY_MS);
  } catch (error) {
    const warning = "Failed to return to top after scroll settle: " + errorMessage(error);
    warnings.push(warning);
    captureWarnings.push("capture-integrity: " + warning);
  }
}

async function detectFalseBlankCapture(
  page: PageLike,
  warnings: string[],
  captureWarnings: string[]
): Promise<string | null> {
  try {
    const result = await page.evaluate(function (threshold) {
      function colorIsTransparent(value: string): boolean {
        if (value === "transparent") {
          return true;
        }
        var match = /rgba\([^)]*[,/]\s*([0-9.]+)\s*\)$/i.exec(value);
        if (match !== null && Number(match[1]) <= 0.01) {
          return true;
        }
        return /\/\s*(?:0(?:\.0+)?|0%)\s*\)$/i.test(value);
      }

      function effectivelyInvisible(element: Element, checkTextColor: boolean): boolean {
        var elementStyle = window.getComputedStyle(element);
        if (elementStyle.visibility === "hidden" || elementStyle.visibility === "collapse") {
          return true;
        }
        var node: Element | null = element;
        var opacity = 1;
        while (node) {
          var style = window.getComputedStyle(node);
          var nodeOpacity = Number(style.opacity);
          if (Number.isFinite(nodeOpacity)) {
            opacity *= nodeOpacity;
          }
          if (opacity <= 0.01) {
            return true;
          }
          node = node.parentElement;
        }
        var backgroundClip =
          elementStyle.getPropertyValue("background-clip") ||
          elementStyle.getPropertyValue("-webkit-background-clip");
        return (
          checkTextColor &&
          colorIsTransparent(elementStyle.color || "") &&
          backgroundClip.trim().toLowerCase() !== "text"
        );
      }

      function excludedFromRenderedContent(element: Element): boolean {
        var node: Element | null = element;
        while (node) {
          if (
            node.hasAttribute("hidden") ||
            node.getAttribute("aria-hidden") === "true" ||
            node.hasAttribute("inert")
          ) {
            return true;
          }
          if (node.tagName === "DIALOG" && !node.hasAttribute("open")) {
            return true;
          }
          if (node.hasAttribute("popover")) {
            try {
              if (!node.matches(":popover-open")) {
                return true;
              }
            } catch {
              return true;
            }
          }

          var style = window.getComputedStyle(node);
          var rect = node.getBoundingClientRect();
          var clip = (style.clip || "").replace(/\s+/g, "").toLowerCase();
          var clipPath = (style.clipPath || "").replace(/\s+/g, "").toLowerCase();
          var clippedAssistiveText =
            style.position === "absolute" &&
            rect.width <= 1 &&
            rect.height <= 1 &&
            (clip === "rect(0px,0px,0px,0px)" ||
              clip === "rect(0,0,0,0)" ||
              clipPath === "inset(50%)" ||
              clipPath === "inset(50%50%50%50%)");
          if (clippedAssistiveText) {
            return true;
          }
          node = node.parentElement;
        }
        return false;
      }

      var documentHeight = Math.max(
        document.documentElement ? document.documentElement.scrollHeight : 0,
        document.body ? document.body.scrollHeight : 0
      );
      var elements = Array.prototype.slice.call(
        document.querySelectorAll("body *")
      ) as Element[];
      var total = 0;
      var invisible = 0;

      for (var i = 0; i < elements.length; i += 1) {
        var element = elements[i];
        if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(element.tagName)) {
          continue;
        }
        if (excludedFromRenderedContent(element)) {
          continue;
        }
        var text = (element.textContent || "").trim();
        var isContentElement = /^(IMG|VIDEO|CANVAS|SVG|IFRAME|OBJECT|EMBED)$/.test(element.tagName);
        if (text.length === 0 && !isContentElement) {
          continue;
        }
        var hasTextBearingChild = false;
        for (var j = 0; j < element.children.length; j += 1) {
          if ((element.children[j].textContent || "").trim().length > 0) {
            hasTextBearingChild = true;
            break;
          }
        }
        if (hasTextBearingChild && !isContentElement) {
          continue;
        }
        var rect = element.getBoundingClientRect();
        var absoluteTop = rect.top + window.scrollY;
        var absoluteBottom = rect.bottom + window.scrollY;
        if (
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.right <= 0 ||
          rect.left >= window.innerWidth ||
          absoluteBottom <= 0 ||
          absoluteTop >= documentHeight
        ) {
          continue;
        }
        total += 1;
        if (effectivelyInvisible(element, text.length > 0)) {
          invisible += 1;
        }
      }

      var ratio = total > 0 ? invisible / total : 0;
      return {
        total: total,
        invisible: invisible,
        ratio: ratio,
        warn: total > 0 && ratio > threshold
      };
    }, FALSE_BLANK_THRESHOLD);

    if (!result.warn) {
      return null;
    }
    return (
      "reveal-gate-false-blank: " +
      Math.round(result.ratio * 100) +
      "% of text/content nodes invisible at capture"
    );
  } catch (error) {
    const warning = "Failed to inspect capture for invisible content: " + errorMessage(error);
    warnings.push(warning);
    captureWarnings.push("capture-integrity: " + warning);
    return null;
  }
}

/**
 * Waits for time-based CSS entrance animations/transitions (animation-delay + backwards
 * fill, transitions fired on load, etc.) to reach quiescence before capture — the same
 * problem `scroll_settle` solves for scroll-driven reveals, but for animations that are
 * simply running on a timer rather than gated on scroll position.
 *
 * Polls `document.getAnimations()` until no RUNNING animation has a FINITE iteration
 * count. Infinite-iteration animations (spinners, loading loops) are deliberately
 * excluded from the check so they never block capture. Capped at
 * {@link ANIMATION_SETTLE_TIMEOUT_MS}; a timeout — or the absence of the Animations
 * API on older engines — never fails the capture, it only reports `false`. The
 * scroll-settle pass opts into all-page checking because it has intentionally
 * triggered offscreen reveals; ordinary entrance settle remains viewport-scoped.
 */
async function waitForAnimationsToSettle(
  page: PageLike,
  warnings: string[],
  timeoutMs: number = ANIMATION_SETTLE_TIMEOUT_MS,
  includeOffscreen: boolean = false
): Promise<boolean> {
  let hasAnimationsApi = false;
  try {
    hasAnimationsApi = await page.evaluate(function () {
      var captureWindow = window as typeof window & {
        __ravenAnimationQuietSince?: number;
      };
      delete captureWindow.__ravenAnimationQuietSince;
      return typeof document.getAnimations === "function";
    });
  } catch (error) {
    warnings.push("Failed to check for Animations API support: " + errorMessage(error));
    return false;
  }

  if (!hasAnimationsApi) {
    return false;
  }

  try {
    await page.waitForFunction(
      function (config: { waitForOffscreen: boolean; quietMs: number }) {
        var captureWindow = window as typeof window & {
          __ravenAnimationQuietSince?: number;
        };
        var animations = document.getAnimations();
        for (var i = 0; i < animations.length; i += 1) {
          var animation = animations[i];
          if (animation.playState !== "running") {
            continue;
          }

          var animationTimeline = "timeline" in animation ? animation.timeline : null;
          var documentTimeline = "timeline" in document ? document.timeline : null;
          if (
            animationTimeline &&
            documentTimeline &&
            animationTimeline !== documentTimeline
          ) {
            // ScrollTimeline/ViewTimeline progress depends on scroll position,
            // not elapsed wall time, so waiting cannot make it finish.
            continue;
          }

          var effect = animation.effect;
          var timing =
            effect && typeof effect.getTiming === "function"
              ? effect.getTiming()
              : null;
          var iterations = timing ? timing.iterations : undefined;

          if (iterations === Infinity) {
            // Loops (spinners, loading indicators) must never block settle.
            continue;
          }

          var target = effect && "target" in effect ? effect.target : null;
          if (!config.waitForOffscreen && target instanceof Element) {
            var rect = target.getBoundingClientRect();
            var nearViewport =
              rect.bottom >= -window.innerHeight &&
              rect.top <= window.innerHeight * 2 &&
              rect.right >= -window.innerWidth &&
              rect.left <= window.innerWidth * 2;
            if (!nearViewport) {
              continue;
            }
          }

          delete captureWindow.__ravenAnimationQuietSince;
          return false;
        }
        var now = performance.now();
        if (typeof captureWindow.__ravenAnimationQuietSince !== "number") {
          captureWindow.__ravenAnimationQuietSince = now;
          return false;
        }
        return now - captureWindow.__ravenAnimationQuietSince >= config.quietMs;
      },
      {
        waitForOffscreen: includeOffscreen,
        quietMs: ANIMATION_SETTLE_QUIESCENCE_MS
      },
      { timeout: timeoutMs }
    );
    return true;
  } catch {
    // Timed out with a finite animation still running — proceed with capture anyway.
    return false;
  }
}

async function detectVideoArtifacts(
  page: PageLike,
  warnings: string[]
): Promise<VideoArtifact[]> {
  const artifacts: VideoArtifact[] = [];
  let videoEls: ElementHandleLike[] = [];

  try {
    videoEls = await page.$$("video");
  } catch (error) {
    warnings.push("Failed to inspect video elements: " + errorMessage(error));
    return artifacts;
  }

  for (let i = 0; i < videoEls.length; i += 1) {
    const el = videoEls[i];
    let selector = "video:nth-of-type(" + (i + 1) + ")";
    let preload = "";
    let readyState = 0;

    try {
      selector = await stableVideoSelector(el, i);
    } catch (error) {
      warnings.push("Failed to build video selector: " + errorMessage(error));
    }

    try {
      await el.evaluate(function (video) {
        // "instant" so pages with CSS scroll-behavior:smooth don't leave a
        // scroll animation in flight when the probe reads video state.
        video.scrollIntoView({ block: "center", behavior: "instant" });
      });
    } catch (error) {
      warnings.push("Failed to scroll video into view: " + errorMessage(error));
    }

    let playRejectionName: string | undefined = undefined;
    try {
      await el.evaluate(function (video) {
        return video.play();
      });
    } catch (playErr) {
      // Capture whether autoplay or source-support was the rejection cause.
      if (playErr instanceof Error) {
        playRejectionName = playErr.name;
      }
    }

    try {
      await page.waitForFunction(
        function (video) {
          return video.readyState >= 2;
        },
        el,
        { timeout: 2000 }
      );
    } catch {
      // Timeout means the video may still be unloaded; read readyState directly.
    }

    // Collect the full probe bundle in a single evaluate to avoid multiple round-trips.
    type VideoProbeResult = {
      readyState: number;
      networkState: number;
      currentSrc: string;
      errorCode: number | null;
      preload: string;
    };
    let probeResult: VideoProbeResult = {
      readyState: 0,
      networkState: 0,
      currentSrc: "",
      errorCode: null,
      preload: ""
    };

    try {
      probeResult = await el.evaluate(function (video) {
        return {
          readyState: video.readyState,
          networkState: video.networkState,
          currentSrc: video.currentSrc || "",
          errorCode: video.error ? video.error.code : null,
          preload: video.getAttribute("preload") || ""
        };
      });
    } catch (error) {
      warnings.push("Failed to probe video element: " + errorMessage(error));
      // Fallback: try getAttribute for preload only.
      try {
        preload = (await el.getAttribute("preload")) || "";
        probeResult = { readyState, networkState: 0, currentSrc: "", errorCode: null, preload };
      } catch {
        // Ignore secondary error.
      }
    }

    readyState = probeResult.readyState;
    preload = probeResult.preload;

    if (readyState < 2) {
      const reason = classifyVideoArtifact({
        currentSrc: probeResult.currentSrc,
        networkState: probeResult.networkState,
        errorCode: typeof probeResult.errorCode === "number" ? probeResult.errorCode : undefined,
        playRejection: playRejectionName,
        preload: probeResult.preload,
        readyState: probeResult.readyState
      });
      const artifact: VideoArtifact = {
        selector: selector,
        preload: preload,
        renderedBlank: true,
        reason: reason,
        networkState: probeResult.networkState
      };
      if (typeof probeResult.errorCode === "number") {
        artifact.errorCode = probeResult.errorCode;
      }
      artifacts.push(artifact);
    }
  }

  return artifacts;
}

async function sampleImageEdges(
  page: PageLike,
  warnings: string[]
): Promise<ImageEdgeSample[]> {
  try {
    return await page.evaluate(function () {
      function buildSel(el: Element): string {
        var testid = el.getAttribute("data-testid");
        if (testid) return '[data-testid="' + testid + '"]';
        var id = el.getAttribute("id");
        if (id) return "#" + id;
        var tag = el.tagName.toLowerCase();
        var parent = el.parentElement;
        if (parent) {
          var siblings = Array.prototype.slice.call(parent.children).filter(function (c: Element) {
            return c.tagName === el.tagName;
          });
          var idx = siblings.indexOf(el) + 1;
          return tag + ":nth-of-type(" + idx + ")";
        }
        return tag;
      }

      function luma(r: number, g: number, b: number): number {
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }

      function variance(values: number[]): number {
        if (values.length === 0) return 0;
        var total = 0;
        for (var i = 0; i < values.length; i++) total += values[i];
        var mean = total / values.length;
        var sq = 0;
        for (var j = 0; j < values.length; j++) {
          var d = values[j] - mean;
          sq += d * d;
        }
        return sq / values.length;
      }

      var out: Array<{
        selector: string;
        width: number;
        height: number;
        edges: { top: number; bottom: number; left: number; right: number };
        tainted: boolean;
      }> = [];

      var imgs = document.querySelectorAll("img");
      var MAX = 400;

      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i] as HTMLImageElement;
        var nw = img.naturalWidth;
        var nh = img.naturalHeight;
        if (!nw || !nh) continue; // not loaded — nothing to sample

        var scale = Math.min(1, MAX / Math.max(nw, nh));
        var w = Math.max(1, Math.round(nw * scale));
        var h = Math.max(1, Math.round(nh * scale));

        var canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext("2d");
        if (!ctx) continue;

        var tainted = false;
        var top: number[] = [];
        var bottom: number[] = [];
        var left: number[] = [];
        var right: number[] = [];

        try {
          ctx.drawImage(img, 0, 0, w, h);
          var data = ctx.getImageData(0, 0, w, h).data;
          var idx = function (x: number, y: number): number {
            return (y * w + x) * 4;
          };
          for (var x = 0; x < w; x++) {
            var tIdx = idx(x, 0);
            var bIdx = idx(x, h - 1);
            top.push(luma(data[tIdx], data[tIdx + 1], data[tIdx + 2]));
            bottom.push(luma(data[bIdx], data[bIdx + 1], data[bIdx + 2]));
          }
          for (var y = 0; y < h; y++) {
            var lIdx = idx(0, y);
            var rIdx = idx(w - 1, y);
            left.push(luma(data[lIdx], data[lIdx + 1], data[lIdx + 2]));
            right.push(luma(data[rIdx], data[rIdx + 1], data[rIdx + 2]));
          }
        } catch (e) {
          tainted = true;
        }

        out.push({
          selector: buildSel(img),
          width: nw,
          height: nh,
          edges: {
            top: tainted ? 0 : variance(top),
            bottom: tainted ? 0 : variance(bottom),
            left: tainted ? 0 : variance(left),
            right: tainted ? 0 : variance(right)
          },
          tainted: tainted
        });
      }

      return out;
    });
  } catch (error) {
    warnings.push("Failed to sample image edges: " + errorMessage(error));
    return [];
  }
}

async function stableVideoSelector(el: ElementHandleLike, index: number): Promise<string> {
  const testId = await el.getAttribute("data-testid");
  if (testId) {
    return '[data-testid="' + escapeCssString(testId) + '"]';
  }

  const id = await el.getAttribute("id");
  if (id) {
    return "#" + escapeCssIdentifier(id);
  }

  try {
    return await el.evaluate(function (video) {
      const segments = [];
      let node = video;
      while (node && node.nodeType === 1 && node !== document.body) {
        const tag = node.tagName.toLowerCase();
        let nth = 1;
        let sibling = node.previousElementSibling;
        while (sibling) {
          if (sibling.tagName.toLowerCase() === tag) {
            nth += 1;
          }
          sibling = sibling.previousElementSibling;
        }
        segments.unshift(tag + ":nth-of-type(" + nth + ")");
        node = node.parentElement;
      }
      return segments.length > 0 ? segments.join(" > ") : "video";
    });
  } catch {
    return "video:nth-of-type(" + (index + 1) + ")";
  }
}

function escapeCssString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function escapeCssIdentifier(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, function (char) {
    return "\\" + char.charCodeAt(0).toString(16) + " ";
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export type Verdict = "confirmed" | "likely-artifact" | "inconclusive";

export type VerifiableFinding = {
  key: string;
  rule: string;
  message: string;
  kind: "issue" | "video-artifact";
  selector?: string;
  /**
   * When `kind` is `"video-artifact"`, the discriminated reason from the probe.
   * Used by `verifyFinding` to decide `confirmed` vs `likely-artifact`.
   */
  videoReason?: VideoArtifactReason | "unloaded-video-artifact";
};

export type FindingVerdict = {
  key: string;
  verdict: Verdict;
  evidence: string;
  warnings?: string[];
};

export type VerifyTarget = { url?: string; html?: string };

type VerifyPageLike = {
  evaluate: {
    <T>(fn: () => T | Promise<T>): Promise<T>;
    <T, A>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
  };
  goto: (url: string, options: { waitUntil: "load" }) => Promise<unknown>;
  setContent: (html: string, options: { waitUntil: "load" }) => Promise<void>;
  setDefaultTimeout?: (timeout: number) => void;
  setViewportSize: (viewport: { width: number; height: number }) => Promise<void>;
  context?: () => {
    newCDPSession: (page: any) => Promise<CDPSessionLike>;
  };
};

const LIVE_VERIFICATION_UNAVAILABLE_EVIDENCE =
  "live verification unavailable (chromium not installed)";

export async function verifyFindings(
  target: VerifyTarget,
  findings: VerifiableFinding[],
  opts?: { viewport?: { w: number; h: number }; timeoutMs?: number }
): Promise<FindingVerdict[]> {
  if (!target.url && !target.html) {
    return inconclusiveFindingVerdicts(findings, LIVE_VERIFICATION_UNAVAILABLE_EVIDENCE);
  }

  const viewport = opts && opts.viewport ? opts.viewport : { w: 1280, h: 800 };
  let navigation: { check: () => void } | undefined;
  let browser: BrowserLike | null = null;

  try {
    try {
      browser = await launchAuditChromium() as unknown as BrowserLike;
    } catch (error) {
      const fallbackVerdicts = verifyFindingsFromStaticTarget(target, findings, error);
      if (fallbackVerdicts !== null) {
        return fallbackVerdicts;
      }

      return inconclusiveFindingVerdicts(findings, LIVE_VERIFICATION_UNAVAILABLE_EVIDENCE);
    }

    const page = (await browser.newPage()) as unknown as VerifyPageLike;
    const verificationWarnings: string[] = [];
    await applyDeviceEmulation(page, viewport, verificationWarnings);

    if (opts && typeof opts.timeoutMs === "number" && typeof page.setDefaultTimeout === "function") {
      page.setDefaultTimeout(opts.timeoutMs);
    }

    if (target.url) {
      navigation = await gotoAllowed(page, target.url, { waitUntil: "load" });
    } else if (target.html) {
      await page.setContent(target.html, { waitUntil: "load" });
    }
    await waitForCustomElementsHydration(page, verificationWarnings);

    const verdicts: FindingVerdict[] = [];
    for (const finding of findings) {
      verdicts.push(await verifyFinding(page, finding));
    }
    if (verificationWarnings.length > 0) {
      for (const verdict of verdicts) {
        verdict.warnings = verificationWarnings.slice();
      }
    }
    if (navigation) navigation.check();
    return verdicts;
  } finally {
    if (browser !== null) {
      try {
        await browser.close();
      } catch {
        // Verification results should not be replaced by browser teardown errors.
      }
    }
  }
}

function inconclusiveFindingVerdicts(
  findings: VerifiableFinding[],
  evidence: string
): FindingVerdict[] {
  return findings.map((finding) => ({
    key: finding.key,
    verdict: "inconclusive",
    evidence: evidence
  }));
}

function verifyFindingsFromStaticTarget(
  target: VerifyTarget,
  findings: VerifiableFinding[],
  launchError: unknown
): FindingVerdict[] | null {
  const html = staticHtmlForTarget(target);
  if (html === null) {
    return null;
  }

  return findings.map((finding) => verifyFindingFromHtml(html, finding, launchError));
}

function staticHtmlForTarget(target: VerifyTarget): string | null {
  if (typeof target.html === "string") {
    return target.html;
  }

  if (!target.url || !target.url.startsWith("file://")) {
    return null;
  }

  try {
    assertPageUrl(target.url);
    return readAllowedFile(fileURLToPath(target.url), MAX_SOURCE_BYTES).toString("utf8");
  } catch {
    return null;
  }
}

function verifyFindingFromHtml(
  html: string,
  finding: VerifiableFinding,
  launchError: unknown
): FindingVerdict {
  if (finding.kind === "video-artifact" || finding.rule === "video") {
    const reason = finding.videoReason;
    const isRealDefect = reason === "empty-src" || reason === "decode-error";
    return {
      key: finding.key,
      verdict: isRealDefect ? "confirmed" : "likely-artifact",
      evidence: isRealDefect
        ? "video has " + reason + " (browser unavailable — static analysis; " + errorMessage(launchError) + ")"
        : "browser unavailable (" +
          errorMessage(launchError) +
          "); video artifact reason '" + (reason || "unknown") + "' is a likely false positive"
    };
  }

  if (finding.rule === "structure/lang") {
    const hasLang = /<html\b[^>]*\slang\s*=\s*["'][^"']+["'][^>]*>/i.test(html);
    return {
      key: finding.key,
      verdict: hasLang ? "likely-artifact" : "confirmed",
      evidence: hasLang ? "lang attribute present in HTML" : "lang attribute absent in HTML"
    };
  }

  if (finding.rule === "structure/viewport") {
    const hasViewport = /<meta\b[^>]*\bname\s*=\s*["']viewport["'][^>]*>/i.test(html);
    return {
      key: finding.key,
      verdict: hasViewport ? "likely-artifact" : "confirmed",
      evidence: hasViewport ? "viewport meta present in HTML" : "viewport meta absent in HTML"
    };
  }

  if (finding.rule === "structure/title") {
    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const hasTitle = titleMatch !== null && titleMatch[1].trim().length > 0;
    return {
      key: finding.key,
      verdict: hasTitle ? "likely-artifact" : "confirmed",
      evidence: hasTitle ? "title element non-empty in HTML" : "title element absent or empty in HTML"
    };
  }

  if (finding.rule === "a11y/img-alt") {
    const missingAltCount = countImgTagsMissingAlt(html);
    return {
      key: finding.key,
      verdict: missingAltCount > 0 ? "confirmed" : "likely-artifact",
      evidence:
        missingAltCount > 0
          ? String(missingAltCount) + " img(s) missing alt in HTML"
          : "all imgs have alt in HTML"
    };
  }

  return {
    key: finding.key,
    verdict: "inconclusive",
    evidence: "no element-level independent re-check available for aggregate/heuristic rule"
  };
}

function countImgTagsMissingAlt(html: string): number {
  const imgPattern = /<img\b[^>]*>/gi;
  let count = 0;
  let match: RegExpExecArray | null = imgPattern.exec(html);

  while (match !== null) {
    if (!/\salt\s*=/i.test(match[0])) {
      count += 1;
    }
    match = imgPattern.exec(html);
  }

  return count;
}

async function verifyFinding(
  page: VerifyPageLike,
  finding: VerifiableFinding
): Promise<FindingVerdict> {
  if (finding.kind === "video-artifact" || finding.rule === "video") {
    const reason = finding.videoReason;
    if (reason === "empty-src") {
      return {
        key: finding.key,
        verdict: "confirmed",
        evidence: "video currentSrc is empty or networkState is NETWORK_NO_SOURCE — source is missing or unresolvable"
      };
    }
    if (reason === "decode-error") {
      return {
        key: finding.key,
        verdict: "confirmed",
        evidence: "video.error.code is set (MEDIA_ERR_* decode/network failure)"
      };
    }
    if (reason === "autoplay-blocked") {
      return {
        key: finding.key,
        verdict: "likely-artifact",
        evidence: "video play() rejected with NotAllowedError (browser autoplay policy), not a missing resource"
      };
    }
    if (reason === "preload-none") {
      return {
        key: finding.key,
        verdict: "likely-artifact",
        evidence: "video has preload=none — blank frame is expected lazy-load behaviour, not a missing resource"
      };
    }
    // Legacy "unloaded-video-artifact" or "unknown" — default to prior conservative behaviour
    return {
      key: finding.key,
      verdict: "likely-artifact",
      evidence: "video rendered blank (reason: " + (reason || "unknown") + "); treating as likely lazy-load artifact"
    };
  }

  if (finding.rule === "structure/lang") {
    const hasLang = await page.evaluate(function () {
      try {
        return document.documentElement.hasAttribute("lang");
      } catch {
        return null;
      }
    });

    if (hasLang === null) {
      return inconclusiveFindingVerdict(finding.key, "lang attribute re-check failed in live DOM");
    }

    return {
      key: finding.key,
      verdict: hasLang ? "likely-artifact" : "confirmed",
      evidence: hasLang ? "lang attribute present in live DOM" : "lang attribute absent in live DOM"
    };
  }

  if (finding.rule === "structure/viewport") {
    const hasViewport = await page.evaluate(function () {
      try {
        return !!document.querySelector('meta[name="viewport"]');
      } catch {
        return null;
      }
    });

    if (hasViewport === null) {
      return inconclusiveFindingVerdict(finding.key, "viewport meta re-check failed in live DOM");
    }

    return {
      key: finding.key,
      verdict: hasViewport ? "likely-artifact" : "confirmed",
      evidence: hasViewport ? "viewport meta present in live DOM" : "viewport meta absent in live DOM"
    };
  }

  if (finding.rule === "structure/title") {
    const hasTitle = await page.evaluate(function () {
      try {
        return document.title.trim().length > 0;
      } catch {
        return null;
      }
    });

    if (hasTitle === null) {
      return inconclusiveFindingVerdict(finding.key, "document.title re-check failed in live DOM");
    }

    return {
      key: finding.key,
      verdict: hasTitle ? "likely-artifact" : "confirmed",
      evidence: hasTitle ? "document.title non-empty in live DOM" : "document.title empty in live DOM"
    };
  }

  if (finding.rule === "a11y/img-alt") {
    const missingAltCount = await page.evaluate(function () {
      try {
        return document.querySelectorAll("img:not([alt])").length;
      } catch {
        return -1;
      }
    });

    if (missingAltCount < 0) {
      return inconclusiveFindingVerdict(finding.key, "img alt re-check failed in live DOM");
    }

    return {
      key: finding.key,
      verdict: missingAltCount > 0 ? "confirmed" : "likely-artifact",
      evidence:
        missingAltCount > 0
          ? String(missingAltCount) + " img(s) missing alt in live DOM"
          : "all imgs have alt in live DOM"
    };
  }

  if (finding.rule === "a11y/touch-target") {
    const hasSmallTouchTarget = await page.evaluate(function () {
      try {
        const els = Array.from(document.querySelectorAll("button, .btn"));
        return els.some(function (el) {
          return el.getBoundingClientRect().height < 44;
        });
      } catch {
        return null;
      }
    });

    if (hasSmallTouchTarget === null) {
      return inconclusiveFindingVerdict(finding.key, "touch target re-check failed in live DOM");
    }

    return {
      key: finding.key,
      verdict: hasSmallTouchTarget ? "confirmed" : "likely-artifact",
      evidence: hasSmallTouchTarget
        ? "touch target < 44px found in live DOM"
        : "all touch targets >= 44px in live DOM"
    };
  }

  return {
    key: finding.key,
    verdict: "inconclusive",
    evidence: "no element-level independent re-check available for aggregate/heuristic rule"
  };
}

function inconclusiveFindingVerdict(key: string, evidence: string): FindingVerdict {
  return {
    key: key,
    verdict: "inconclusive",
    evidence: evidence
  };
}
