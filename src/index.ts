#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { readFileSync, readdirSync, existsSync, realpathSync } from "fs";
import { join, dirname, relative, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { auditContainerWidth } from "./audit-container.js";
import { capturePage, CaptureUnavailableError, annotateVideoArtifacts, verifyFindings } from "./capture.js";
import type { VerifiableFinding, PageTraits } from "./capture.js";
import { runPageChecks } from "./page-checks.js";
import { scorePage } from "./score-page.js";
import { auditUrl } from "./audit-url.js";
import { captureResponsiveVisibility } from "./responsive.js";
import { auditContrastUrl, auditContrastSnapshot, suggestContrastFix, filterSuggestibleContrastPairs } from "./contrast.js";
import { diffScreenshots } from "./image-diff.js";
import { auditAssetIntegrity } from "./asset-integrity.js";
import { auditParity } from "./parity.js";
import { auditIosA11y } from "./ios-a11y.js";
import { auditContract } from "./contract.js";
import { runApiContract } from "./api-contract.js";
import { auditContent } from "./content-audit.js";
import { auditDeviceFrames, auditClipMotion, auditFrameEdges } from "./device-frame.js";
import { auditTypographyUrl, auditTypographySnapshot } from "./typography.js";
import { auditTapTargetsUrl, auditTapTargetsSnapshot } from "./tap-targets.js";
import { compactAuditPage, compactEvaluation, compactAuditUrl } from "./compact.js";
import { auditVideoPlaybackUrl, auditVideoPlaybackSnapshot } from "./video-playback.js";
import { auditConsistency } from "./audit-consistency.js";
import { auditLayoutSnapshot, dispatchAudit, type AuditInput } from "./audit-dispatch.js";
import { createTasteProfile, getTasteProfile, listTasteProfiles, labelFinding, auditTaste, ruleInScope, getTasteInterview, bindTasteSurface, listSurfaceBindings, resolveSurfaceBinding, recordTasteDecision, listTasteDecisions, checkBindingConsistency, isPngPathReference } from "./taste.js";
import type { ReferenceCapture, SurfaceBinding } from "./taste.js";
import { generateTastePortrait, generateTastePortraitInline } from "./taste-portrait.js";
import { generateMoodBoard } from "./mood-board.js";
import { createMotionPlayground, timelineVocabulary, TIMELINE_MAX_BYTES, FRAGMENT_MAX_BYTES, MOTION_MOTIFS, TITLE_MAX as MOTION_TITLE_MAX, CONTROL_LABEL_MAX as MOTION_CONTROL_LABEL_MAX, GROUP_LABEL_MAX as MOTION_GROUP_LABEL_MAX } from "./motion-playground/index.js";
import { registerPlayground as registerMotionPlayground, getMotionSends, MAX_WAIT_MS as MOTION_SEND_MAX_WAIT_MS } from "./motion-session.js";
import { suggestMotion } from "./motion-suggest/index.js";
import { setRemoteRuntime, isRemoteRuntime } from "./remote-runtime.js";
import { ClosedTasteStore, FsTasteStore, type TasteStore } from "./taste-store.js";
import { remoteUrlGuardError } from "./remote-url-guard.js";
import { buildHints, screenTraitsFromImage, assessDesignNotesSource, assessDesignNotesImage, noteIssuesFromAssessments } from "./taste-fidelity.js";
import type { NoteAssessment, MobileSourceKind } from "./taste-fidelity.js";
import { readFile } from "fs/promises";
import { registerCalls } from "./calls.js";
import { runTalon, listTalonRules, type TalonElement } from "./talon.js";
import { measureGauntletPage, compareGauntletMeasurements, GAUNTLET_LOOP_PROTOCOL, GAUNTLET_DISCIPLINE_NOTICE } from "./design-gauntlet.js";
import { parseDesignMd, serializeDesignMd, flattenDesignTokens, readDesignMd, initDesignMd, updateDesignMd, type DesignMdUpdateSet, type FlattenedDesignToken } from "./designmd.js";
import { loadStoredSystem, listUserSystemIds, saveUserSystem, bundledSystemPath, userSystemsDir, userSystemsDirProblem } from "./user-systems.js";
import { startGrabSession, getGrabbedElements, stopGrabSession, getPageTemplate, setTemplateSlots, listTemplates, getGrabLayers, moveGrabLayer, getGrabOperation, isProxyGrabSession } from "./grab-bridge.js";
import { FsDecisionGraphStore, LexicalEmbedder, buildConflictPayload, buildExtractionPrompt, buildImportExtractionPrompt, buildGapDigest, flagRationaleMissing, gapScanConfig, parseExtractionJson, persistItemsIndependently, recordConsultation, scanGaps, similarityThreshold, type DecisionNode, type EvidenceNode, type SourceNode } from "./decision-graph.js";
import { FAIL_ON_RULES, proposePolish, reviewDiff } from "./design-review.js";
import { configureSource, readSourceConfig, inventoryFromDesignMd, diffDesignSystem, listBaselineComponents } from "./design-system-diff.js";
import { saveReference, getReference, searchReferences, deleteReference, deleteReferencesByHost, referencesForHost, attachReferenceImage, referenceImagePath, referenceAttribution, THIRD_PARTY_NOTICE } from "./reference-store.js";
import { PATTERN_TAXONOMY } from "./reference-taxonomy.js";
import { renderReferenceThumbnail } from "./reference-thumbnail.js";
import { mapReferenceToTokens } from "./reference-tokens.js";

// ── Path setup ──────────────────────────────────────────────────────

import { MAX_IMAGE_BYTES, MAX_SOURCE_BYTES, PathRefused, gitWorktreePointsBack, allowedEntry, allowedExists, allowedFile, allowedPath, listAllowedDir, makeAllowedDir, readAllowedFile, readAllowedPrefix, runWithTimeout, statAllowed, writeAllowedFile } from "./safe-files.js";

var __dirname = dirname(fileURLToPath(import.meta.url));
var PKG_ROOT = join(__dirname, "..");
var DATA_DIR = join(PKG_ROOT, "src", "data");
var PRINCIPLES_DIR = join(DATA_DIR, "principles");
var PATTERNS_DIR = join(DATA_DIR, "patterns");
var BUSINESS_DIR = join(DATA_DIR, "business");
var TOKENS_DIR = join(DATA_DIR, "tokens");
var SYSTEMS_DIR = join(TOKENS_DIR, "systems");
var CONTENT_DIR = join(DATA_DIR, "content");
var CONTENT_SYSTEMS_DIR = join(CONTENT_DIR, "systems");
var CONTENT_PRINCIPLES_DIR = join(CONTENT_DIR, "principles");
var CONTENT_PATTERNS_DIR = join(CONTENT_DIR, "patterns");
var decisionGraphStore = new FsDecisionGraphStore(new LexicalEmbedder());
var RESEARCH_DIR = join(DATA_DIR, "research");
var RESEARCH_PRINCIPLES_DIR = join(RESEARCH_DIR, "principles");
var RESEARCH_METHODS_DIR = join(RESEARCH_DIR, "methods");
var RESEARCH_FRAMEWORKS_DIR = join(RESEARCH_DIR, "frameworks");
var SERVICE_DIR = join(DATA_DIR, "service-design");
var SERVICE_PRINCIPLES_DIR = join(SERVICE_DIR, "principles");
var SERVICE_PATTERNS_DIR = join(SERVICE_DIR, "patterns");
var SERVICE_FRAMEWORKS_DIR = join(SERVICE_DIR, "frameworks");
var BRAND_DIR = join(DATA_DIR, "brand");
var BRAND_PRINCIPLES_DIR = join(BRAND_DIR, "principles");
var BRAND_TRENDS_DIR = join(BRAND_DIR, "trends");

// ── Types ───────────────────────────────────────────────────────────

interface Principle {
  id: string;
  name: string;
  category: string;
  summary: string;
  description: string;
  implications: string[];
  violations: string[];
  applies_to: string[];
  sources: string[];
  templates?: any;
}

interface Pattern {
  id: string;
  name: string;
  category: string;
  summary: string;
  principles_referenced: string[];
  patterns: Array<{
    name: string;
    description: string;
    do: string[];
    dont: string[];
    evidence: string;
  }>;
  checklist: string[];
}

interface BusinessStrategy {
  id: string;
  name: string;
  category: string;
  summary: string;
  strategies: Array<{
    name: string;
    description: string;
    when_to_use: string;
    pitfalls: string[];
    examples: string[];
    metrics: string[];
  }>;
}

// ── Data loading ────────────────────────────────────────────────────

function loadJsonDir<T>(dir: string): T[] {
  if (!existsSync(dir)) return [];
  var files = readdirSync(dir).filter(f => f.endsWith(".json"));
  var results: T[] = [];
  for (var file of files) {
    var fullPath = join(dir, file);
    var raw: string;
    try {
      raw = readFileSync(fullPath, "utf-8");
    } catch (err) {
      console.error("[raven] skipped " + fullPath + " (read failed: " + (err as Error).message + ")");
      continue;
    }
    var parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.error("[raven] skipped " + fullPath + " (invalid JSON: " + (err as Error).message + ")");
      continue;
    }
    if (Array.isArray(parsed)) {
      results = results.concat(parsed);
    } else {
      results.push(parsed);
    }
  }
  return results;
}

var allPrinciples: Principle[] = [];
var allPatterns: Pattern[] = [];
var allBusiness: BusinessStrategy[] = [];

function loadAllData() {
  allPrinciples = loadJsonDir<Principle>(PRINCIPLES_DIR);
  allPatterns = loadJsonDir<Pattern>(PATTERNS_DIR);
  allBusiness = loadJsonDir<BusinessStrategy>(BUSINESS_DIR);

  // Content-layer principles and patterns share the schema of the others,
  // so they slot into the same arrays and are automatically searchable
  // through get_principles, get_pattern, and search_knowledge. Content
  // brand systems (voice & tone) live in a parallel registry and are
  // accessed via list_content_systems / get_content_system.
  allPrinciples = allPrinciples.concat(loadJsonDir<Principle>(CONTENT_PRINCIPLES_DIR));
  allPatterns = allPatterns.concat(loadJsonDir<Pattern>(CONTENT_PATTERNS_DIR));

  // Research / service-design / brand layers — principles follow the same
  // schema and merge into allPrinciples. Service-design also contributes
  // patterns. Research methods, research metrics frameworks, service
  // frameworks, and brand trends use domain-specific shapes and are
  // accessed through dedicated tools.
  allPrinciples = allPrinciples.concat(
    loadJsonDir<Principle>(RESEARCH_PRINCIPLES_DIR),
    loadJsonDir<Principle>(SERVICE_PRINCIPLES_DIR),
    loadJsonDir<Principle>(BRAND_PRINCIPLES_DIR)
  );
  allPatterns = allPatterns.concat(loadJsonDir<Pattern>(SERVICE_PATTERNS_DIR));
}

function isHighTrafficComponent(name: string): boolean {
  return /button|cta|form|input|navigation|nav\b/i.test(name);
}

function referenceComponents(systemIds?: string[]): { components: Array<{ name: string; source: string; traffic?: "high" | "normal" }>; unresolved: string[] } {
  var ids = systemIds === undefined
    ? allPatterns.slice().sort(function(a, b) { return a.id.localeCompare(b.id); }).slice(0, 5).map(function(pattern) { return pattern.id; })
    : systemIds;
  var components: Array<{ name: string; source: string; traffic?: "high" | "normal" }> = [];
  var unresolved: string[] = [];
  for (var id of ids) {
    var pattern = allPatterns.find(function(candidate) { return candidate.id === id; });
    if (pattern) {
      var names = pattern.patterns.length > 0 ? pattern.patterns.map(function(item) { return item.name; }) : [pattern.name];
      for (var name of names) {
        components.push({ name: name, source: pattern.id, traffic: isHighTrafficComponent(name) ? "high" : "normal" });
      }
      continue;
    }
    var system = loadSystem(id);
    if (system) {
      for (var group of Object.keys(system).filter(function(key) { return !key.startsWith("$"); })) {
        components.push({ name: group, source: id, traffic: isHighTrafficComponent(group) ? "high" : "normal" });
      }
      continue;
    }
    // A typo'd id silently scanning nothing would read as "healthy" — surface it.
    unresolved.push(id);
  }
  return { components: components, unresolved: unresolved };
}

loadAllData();

// ── Token helpers (from reference) ──────────────────────────────────

function loadRegistry() {
  var raw = readFileSync(join(TOKENS_DIR, "registry.json"), "utf-8");
  return JSON.parse(raw);
}

// A valid system/content id is a bare basename (e.g. "material-3", "gov-uk").
// Reject any id with a path separator or ".." so a caller cannot traverse out of
// the data dir and read arbitrary .json (defense-in-depth for the no-auth remote
// endpoint; provably no-op for every real id, which never contains "/" or "..").
function isSafeDataId(id: string): boolean {
  return typeof id === "string" && id.length > 0
    && !id.includes("/") && !id.includes("\\") && !id.includes("..") && id.charAt(0) !== ".";
}

function loadSystem(id: string) {
  if (!isSafeDataId(id)) return null;
  // Bundled first, then the user's saved systems (~/.raven/design-systems) —
  // src/user-systems.ts owns that rule; remote mode never sees the user dir.
  return loadStoredSystem(id);
}

function getAvailableSystemIds(): string[] {
  var bundled: string[] = existsSync(SYSTEMS_DIR)
    ? readdirSync(SYSTEMS_DIR).filter(f => f.endsWith(".json")).map(f => f.replace(".json", ""))
    : [];
  var user = listUserSystemIds().filter(id => bundled.indexOf(id) === -1);
  return bundled.concat(user);
}

function loadContentRegistry() {
  var raw = readFileSync(join(CONTENT_SYSTEMS_DIR, "registry.json"), "utf-8");
  return JSON.parse(raw);
}

function loadContentSystem(id: string) {
  if (!isSafeDataId(id)) return null;
  var filePath = join(CONTENT_SYSTEMS_DIR, id + ".json");
  if (!existsSync(filePath)) return null;
  var raw = readFileSync(filePath, "utf-8");
  return JSON.parse(raw);
}

function getAvailableContentSystemIds(): string[] {
  if (!existsSync(CONTENT_SYSTEMS_DIR)) return [];
  return readdirSync(CONTENT_SYSTEMS_DIR)
    .filter(f => f.endsWith(".json") && f !== "registry.json")
    .map(f => f.replace(".json", ""));
}

function loadResearchMethods() { return loadJsonDir<any>(RESEARCH_METHODS_DIR); }
function loadMetricsFrameworks() { return loadJsonDir<any>(RESEARCH_FRAMEWORKS_DIR); }
function loadServiceFrameworks() { return loadJsonDir<any>(SERVICE_FRAMEWORKS_DIR); }
function loadBrandTrends() { return loadJsonDir<any>(BRAND_TRENDS_DIR); }

function flattenTokens(obj: any, prefix: string): Array<{ path: string; value: any; type?: string; description?: string }> {
  var results: Array<{ path: string; value: any; type?: string; description?: string }> = [];
  var parentType = obj["$type"];
  for (var key of Object.keys(obj)) {
    if (key.startsWith("$")) continue;
    var val = obj[key];
    var currentPath = prefix ? prefix + "." + key : key;
    if (val && typeof val === "object" && "$value" in val) {
      results.push({
        path: currentPath,
        value: val["$value"],
        type: val["$type"] || parentType,
        description: val["$description"]
      });
    } else if (val && typeof val === "object") {
      results = results.concat(flattenTokens(val, currentPath));
    }
  }
  return results;
}

// Returns null when the group name matches no token group. That case must FAIL
// rather than yield an empty-but-successful token set: the $-prefixed metadata
// keys always pass through, so an unmatched group otherwise returns an object
// holding only $name/$description -- a wrong result reported as correct. The
// rule lives HERE, in the one function both call sites share, rather than being
// copied into each of them; the caller renders its own message.
function filterTokensByGroup(tokens: any, group: string): Record<string, any> | null {
  var filtered: Record<string, any> = {};
  var matched = 0;
  for (var key of Object.keys(tokens)) {
    if (key.startsWith("$")) {
      filtered[key] = tokens[key];
      continue;
    }
    var lk = key.toLowerCase();
    var lg = group.toLowerCase();
    if (lk === lg || lk.startsWith(lg + "-") || lk.startsWith(lg + "_")) {
      filtered[key] = tokens[key];
      matched++;
    }
  }
  return matched === 0 ? null : filtered;
}

function tokenGroupsAvailable(tokens: any): string[] {
  return Object.keys(tokens).filter(k => !k.startsWith("$"));
}

function tokensToCSS(tokens: any, prefix: string): string {
  var flat = flattenTokens(tokens, "");
  var lines = flat.map(t => {
    var varName = "--" + prefix + "-" + t.path.replace(/\./g, "-");
    var value = typeof t.value === "object" ? JSON.stringify(t.value) : t.value;
    return "  " + varName + ": " + value + ";";
  });
  return ":root {\n" + lines.join("\n") + "\n}";
}

function tokensToCSSByGroup(tokens: any, prefix: string): string {
  var sections: string[] = [];
  for (var key of Object.keys(tokens)) {
    if (key.startsWith("$")) continue;
    var val = tokens[key];
    if (val && typeof val === "object" && !("$value" in val)) {
      sections.push("  /* " + key + " */");
      var flat = flattenTokens(val, key);
      for (var t of flat) {
        var varName = "--" + prefix + "-" + t.path.replace(/\./g, "-");
        var value = typeof t.value === "object" ? JSON.stringify(t.value) : t.value;
        sections.push("  " + varName + ": " + value + ";");
      }
      sections.push("");
    }
  }
  return ":root {\n" + sections.join("\n") + "}";
}

// ── Color math (zero deps) ─────────────────────────────────────────

function hexToRGB(hex: string): { r: number; g: number; b: number } {
  var h = hex.replace("#", "");
  if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
  return {
    r: parseInt(h.substring(0, 2), 16),
    g: parseInt(h.substring(2, 4), 16),
    b: parseInt(h.substring(4, 6), 16)
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  var clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return "#" + [clamp(r), clamp(g), clamp(b)].map(v => v.toString(16).padStart(2, "0")).join("");
}

function hexToHSL(hex: string): { h: number; s: number; l: number } {
  var { r, g, b } = hexToRGB(hex);
  var rn = r / 255, gn = g / 255, bn = b / 255;
  var max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  var h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    var d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToHex(h: number, s: number, l: number): string {
  var sn = s / 100, ln = l / 100;
  var c = (1 - Math.abs(2 * ln - 1)) * sn;
  var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  var m = ln - c / 2;
  var r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

function hexToRGBNormalized(hex: string): { r: number; g: number; b: number; a: number } {
  var { r, g, b } = hexToRGB(hex);
  return { r: +(r / 255).toFixed(4), g: +(g / 255).toFixed(4), b: +(b / 255).toFixed(4), a: 1 };
}

// ── WCAG contrast ──────────────────────────────────────────────────

function getRelativeLuminance(hex: string): number {
  var { r, g, b } = hexToRGB(hex);
  var sRGB = [r, g, b].map(v => {
    var c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * sRGB[0] + 0.7152 * sRGB[1] + 0.0722 * sRGB[2];
}

function getContrastRatio(hex1: string, hex2: string): number {
  var l1 = getRelativeLuminance(hex1);
  var l2 = getRelativeLuminance(hex2);
  var lighter = Math.max(l1, l2), darker = Math.min(l1, l2);
  return +((lighter + 0.05) / (darker + 0.05)).toFixed(2);
}

function contrastGrade(ratio: number): string {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA-lg";
  return "Fail";
}

// ── Palette generation ─────────────────────────────────────────────

function generatePalette(brandHex: string, includeDark: boolean): { light: any; dark: any | null } {
  var hsl = hexToHSL(brandHex);
  var h = hsl.h, s = hsl.s, l = hsl.l;

  var light: Record<string, any> = {
    "$type": "color",
    "primary":       { "$value": brandHex, "$description": "Primary brand color" },
    "primary-light": { "$value": hslToHex(h, Math.max(s - 10, 0), Math.min(l + 15, 95)), "$description": "Lighter primary" },
    "primary-dark":  { "$value": hslToHex(h, Math.min(s + 5, 100), Math.max(l - 15, 10)), "$description": "Darker primary" },
    "secondary":     { "$value": hslToHex((h + 180) % 360, Math.max(s - 25, 10), 50), "$description": "Complementary secondary" },
    "accent":        { "$value": hslToHex((h + 30) % 360, Math.min(s, 90), 55), "$description": "Analogous accent" },
    "background":    { "$value": hslToHex(h, Math.max(s * 0.08, 2), 98), "$description": "Page background" },
    "background-offset": { "$value": hslToHex(h, Math.max(s * 0.1, 3), 96), "$description": "Offset background" },
    "surface":       { "$value": hslToHex(h, Math.max(s * 0.06, 2), 100), "$description": "Card/surface background" },
    "surface-elevated": { "$value": "#FFFFFF", "$description": "Elevated surface" },
    "border":        { "$value": hslToHex(h, Math.max(s * 0.1, 5), 88), "$description": "Default border" },
    "border-light":  { "$value": hslToHex(h, Math.max(s * 0.08, 3), 93), "$description": "Subtle border" },
    "text-primary":  { "$value": hslToHex(h, Math.min(s * 0.3, 15), 12), "$description": "Primary text" },
    "text-secondary": { "$value": hslToHex(h, Math.min(s * 0.15, 10), 40), "$description": "Secondary text" },
    "text-tertiary": { "$value": hslToHex(h, Math.min(s * 0.1, 8), 60), "$description": "Tertiary text" },
    "text-inverse":  { "$value": "#FFFFFF", "$description": "Inverse (on-primary) text" },
    "success":       { "$value": "#22C55E", "$description": "Success state" },
    "error":         { "$value": "#EF4444", "$description": "Error state" },
    "warning":       { "$value": "#F59E0B", "$description": "Warning state" },
    "info":          { "$value": brandHex, "$description": "Info state (matches primary)" }
  };

  var dark: Record<string, any> | null = null;
  if (includeDark) {
    dark = {
      "$type": "color",
      "primary":       { "$value": hslToHex(h, Math.min(s + 5, 100), Math.min(l + 10, 70)), "$description": "Primary brand color (dark)" },
      "primary-light": { "$value": hslToHex(h, Math.max(s - 5, 0), Math.min(l + 20, 80)), "$description": "Lighter primary (dark)" },
      "primary-dark":  { "$value": hslToHex(h, Math.min(s + 10, 100), Math.max(l - 5, 20)), "$description": "Darker primary (dark)" },
      "secondary":     { "$value": hslToHex((h + 180) % 360, Math.max(s - 20, 15), 60), "$description": "Complementary secondary (dark)" },
      "accent":        { "$value": hslToHex((h + 30) % 360, Math.min(s, 85), 65), "$description": "Analogous accent (dark)" },
      "background":    { "$value": hslToHex(h, Math.min(s * 0.2, 12), 8), "$description": "Page background (dark)" },
      "background-offset": { "$value": hslToHex(h, Math.min(s * 0.2, 12), 11), "$description": "Offset background (dark)" },
      "surface":       { "$value": hslToHex(h, Math.min(s * 0.15, 10), 14), "$description": "Card/surface (dark)" },
      "surface-elevated": { "$value": hslToHex(h, Math.min(s * 0.15, 10), 18), "$description": "Elevated surface (dark)" },
      "border":        { "$value": hslToHex(h, Math.min(s * 0.12, 8), 22), "$description": "Default border (dark)" },
      "border-light":  { "$value": hslToHex(h, Math.min(s * 0.1, 6), 18), "$description": "Subtle border (dark)" },
      "text-primary":  { "$value": hslToHex(h, Math.max(s * 0.08, 3), 93), "$description": "Primary text (dark)" },
      "text-secondary": { "$value": hslToHex(h, Math.max(s * 0.06, 3), 65), "$description": "Secondary text (dark)" },
      "text-tertiary": { "$value": hslToHex(h, Math.max(s * 0.05, 2), 45), "$description": "Tertiary text (dark)" },
      "text-inverse":  { "$value": hslToHex(h, Math.min(s * 0.3, 15), 12), "$description": "Inverse text (dark)" },
      "success":       { "$value": "#34D399", "$description": "Success (dark)" },
      "error":         { "$value": "#F87171", "$description": "Error (dark)" },
      "warning":       { "$value": "#FBBF24", "$description": "Warning (dark)" },
      "info":          { "$value": hslToHex(h, Math.min(s + 5, 100), Math.min(l + 10, 70)), "$description": "Info (dark)" }
    };
  }
  return { light, dark };
}

// ── Style presets ──────────────────────────────────────────────────

var STYLE_PRESETS: Record<string, { typography: any; spacing: any; radius: any; elevation: any; motion: any; defaultColor: string }> = {
  minimal: {
    defaultColor: "#3B82F6",
    typography: {
      "font-family": { "$type": "fontFamily", "display": { "$value": "\"Inter\", system-ui, sans-serif", "$description": "Display font" }, "body": { "$value": "\"Inter\", system-ui, sans-serif", "$description": "Body font" }, "mono": { "$value": "ui-monospace, \"SF Mono\", monospace", "$description": "Monospace font" } },
      "font-size": { "$type": "dimension", "h1": { "$value": "32px" }, "text-lg": { "$value": "20px" }, "text": { "$value": "16px" }, "text-sm": { "$value": "14px" } },
      "font-weight": { "$type": "fontWeight", "h1": { "$value": "700" }, "text-lg": { "$value": "600" }, "text": { "$value": "500" }, "text-sm": { "$value": "400" } },
      "line-height": { "$type": "number", "tight": { "$value": "1.25" }, "normal": { "$value": "1.5" }, "relaxed": { "$value": "1.75" } }
    },
    spacing: { "$type": "dimension", "0": { "$value": "0px" }, "1": { "$value": "4px" }, "2": { "$value": "8px" }, "3": { "$value": "12px" }, "4": { "$value": "16px" }, "5": { "$value": "20px" }, "6": { "$value": "24px" }, "8": { "$value": "32px" }, "10": { "$value": "40px" }, "12": { "$value": "48px" }, "16": { "$value": "64px" }, "20": { "$value": "80px" } },
    radius: { "$type": "dimension", "none": { "$value": "0px" }, "sm": { "$value": "4px" }, "md": { "$value": "6px" }, "lg": { "$value": "8px" }, "xl": { "$value": "12px" }, "2xl": { "$value": "16px" }, "full": { "$value": "9999px" } },
    elevation: { "sm": { "$type": "shadow", "$value": "0 1px 2px rgba(0,0,0,0.05)", "$description": "Subtle" }, "md": { "$type": "shadow", "$value": "0 4px 6px -1px rgba(0,0,0,0.1)", "$description": "Medium" }, "lg": { "$type": "shadow", "$value": "0 10px 15px -3px rgba(0,0,0,0.1)", "$description": "Large" }, "xl": { "$type": "shadow", "$value": "0 20px 25px -5px rgba(0,0,0,0.1)", "$description": "Extra large" } },
    motion: { "duration": { "$type": "duration", "fast": { "$value": "100ms" }, "normal": { "$value": "200ms" }, "slow": { "$value": "400ms" } }, "easing": { "$type": "cubicBezier", "default": { "$value": "cubic-bezier(0.4, 0, 0.2, 1)" }, "in": { "$value": "cubic-bezier(0.4, 0, 1, 1)" }, "out": { "$value": "cubic-bezier(0, 0, 0.2, 1)" }, "bounce": { "$value": "cubic-bezier(0.34, 1.56, 0.64, 1)" } } }
  },
  bold: {
    defaultColor: "#8B5CF6",
    typography: {
      "font-family": { "$type": "fontFamily", "display": { "$value": "\"Plus Jakarta Sans\", system-ui, sans-serif", "$description": "Display font" }, "body": { "$value": "\"Inter\", system-ui, sans-serif", "$description": "Body font" }, "mono": { "$value": "\"JetBrains Mono\", monospace", "$description": "Monospace font" } },
      "font-size": { "$type": "dimension", "h1": { "$value": "32px" }, "text-lg": { "$value": "20px" }, "text": { "$value": "16px" }, "text-sm": { "$value": "14px" } },
      "font-weight": { "$type": "fontWeight", "h1": { "$value": "700" }, "text-lg": { "$value": "600" }, "text": { "$value": "500" }, "text-sm": { "$value": "400" } },
      "line-height": { "$type": "number", "tight": { "$value": "1.2" }, "normal": { "$value": "1.5" }, "relaxed": { "$value": "1.7" } }
    },
    spacing: { "$type": "dimension", "0": { "$value": "0px" }, "1": { "$value": "4px" }, "2": { "$value": "8px" }, "3": { "$value": "12px" }, "4": { "$value": "16px" }, "6": { "$value": "24px" }, "8": { "$value": "32px" }, "10": { "$value": "40px" }, "12": { "$value": "48px" }, "16": { "$value": "64px" }, "20": { "$value": "80px" }, "24": { "$value": "96px" } },
    radius: { "$type": "dimension", "none": { "$value": "0px" }, "sm": { "$value": "8px" }, "md": { "$value": "12px" }, "lg": { "$value": "16px" }, "xl": { "$value": "20px" }, "2xl": { "$value": "24px" }, "full": { "$value": "9999px" } },
    elevation: { "sm": { "$type": "shadow", "$value": "0 2px 4px rgba(0,0,0,0.08)", "$description": "Subtle" }, "md": { "$type": "shadow", "$value": "0 8px 16px -2px rgba(0,0,0,0.12)", "$description": "Medium" }, "lg": { "$type": "shadow", "$value": "0 16px 32px -4px rgba(0,0,0,0.15)", "$description": "Large" }, "xl": { "$type": "shadow", "$value": "0 24px 48px -8px rgba(0,0,0,0.2)", "$description": "Extra large" } },
    motion: { "duration": { "$type": "duration", "fast": { "$value": "150ms" }, "normal": { "$value": "300ms" }, "slow": { "$value": "500ms" } }, "easing": { "$type": "cubicBezier", "default": { "$value": "cubic-bezier(0.16, 1, 0.3, 1)" }, "in": { "$value": "cubic-bezier(0.55, 0, 1, 0.45)" }, "out": { "$value": "cubic-bezier(0, 0.55, 0.45, 1)" }, "bounce": { "$value": "cubic-bezier(0.34, 1.56, 0.64, 1)" } } }
  },
  warm: {
    defaultColor: "#D97706",
    typography: {
      "font-family": { "$type": "fontFamily", "display": { "$value": "\"DM Serif Display\", Georgia, serif", "$description": "Display font" }, "body": { "$value": "\"DM Sans\", system-ui, sans-serif", "$description": "Body font" }, "mono": { "$value": "\"Fira Code\", monospace", "$description": "Monospace font" } },
      "font-size": { "$type": "dimension", "h1": { "$value": "32px" }, "text-lg": { "$value": "20px" }, "text": { "$value": "16px" }, "text-sm": { "$value": "14px" } },
      "font-weight": { "$type": "fontWeight", "h1": { "$value": "700" }, "text-lg": { "$value": "600" }, "text": { "$value": "500" }, "text-sm": { "$value": "400" } },
      "line-height": { "$type": "number", "tight": { "$value": "1.3" }, "normal": { "$value": "1.6" }, "relaxed": { "$value": "1.8" } }
    },
    spacing: { "$type": "dimension", "0": { "$value": "0px" }, "1": { "$value": "4px" }, "2": { "$value": "8px" }, "3": { "$value": "12px" }, "4": { "$value": "16px" }, "5": { "$value": "20px" }, "6": { "$value": "24px" }, "8": { "$value": "32px" }, "10": { "$value": "40px" }, "12": { "$value": "48px" }, "16": { "$value": "64px" }, "20": { "$value": "80px" } },
    radius: { "$type": "dimension", "none": { "$value": "0px" }, "sm": { "$value": "6px" }, "md": { "$value": "10px" }, "lg": { "$value": "14px" }, "xl": { "$value": "18px" }, "2xl": { "$value": "24px" }, "full": { "$value": "9999px" } },
    elevation: { "sm": { "$type": "shadow", "$value": "0 1px 3px rgba(0,0,0,0.06), 0 1px 2px rgba(0,0,0,0.04)", "$description": "Soft subtle" }, "md": { "$type": "shadow", "$value": "0 4px 12px rgba(0,0,0,0.08)", "$description": "Soft medium" }, "lg": { "$type": "shadow", "$value": "0 12px 24px rgba(0,0,0,0.1)", "$description": "Soft large" }, "xl": { "$type": "shadow", "$value": "0 20px 40px rgba(0,0,0,0.12)", "$description": "Soft extra large" } },
    motion: { "duration": { "$type": "duration", "fast": { "$value": "120ms" }, "normal": { "$value": "250ms" }, "slow": { "$value": "450ms" } }, "easing": { "$type": "cubicBezier", "default": { "$value": "cubic-bezier(0.25, 0.1, 0.25, 1)" }, "in": { "$value": "cubic-bezier(0.42, 0, 1, 1)" }, "out": { "$value": "cubic-bezier(0, 0, 0.58, 1)" }, "bounce": { "$value": "cubic-bezier(0.34, 1.4, 0.64, 1)" } } }
  },
  corporate: {
    defaultColor: "#1E40AF",
    typography: {
      "font-family": { "$type": "fontFamily", "display": { "$value": "\"Inter\", system-ui, sans-serif", "$description": "Display font" }, "body": { "$value": "\"Inter\", system-ui, sans-serif", "$description": "Body font" }, "mono": { "$value": "\"SF Mono\", monospace", "$description": "Monospace font" } },
      "font-size": { "$type": "dimension", "h1": { "$value": "32px" }, "text-lg": { "$value": "20px" }, "text": { "$value": "16px" }, "text-sm": { "$value": "14px" } },
      "font-weight": { "$type": "fontWeight", "h1": { "$value": "700" }, "text-lg": { "$value": "600" }, "text": { "$value": "500" }, "text-sm": { "$value": "400" } },
      "line-height": { "$type": "number", "tight": { "$value": "1.25" }, "normal": { "$value": "1.5" }, "relaxed": { "$value": "1.65" } }
    },
    spacing: { "$type": "dimension", "0": { "$value": "0px" }, "1": { "$value": "4px" }, "2": { "$value": "8px" }, "3": { "$value": "12px" }, "4": { "$value": "16px" }, "5": { "$value": "20px" }, "6": { "$value": "24px" }, "8": { "$value": "32px" }, "10": { "$value": "40px" }, "12": { "$value": "48px" }, "16": { "$value": "64px" } },
    radius: { "$type": "dimension", "none": { "$value": "0px" }, "sm": { "$value": "2px" }, "md": { "$value": "4px" }, "lg": { "$value": "6px" }, "xl": { "$value": "8px" }, "2xl": { "$value": "12px" }, "full": { "$value": "9999px" } },
    elevation: { "sm": { "$type": "shadow", "$value": "0 1px 2px rgba(0,0,0,0.06)", "$description": "Crisp subtle" }, "md": { "$type": "shadow", "$value": "0 2px 8px rgba(0,0,0,0.1)", "$description": "Crisp medium" }, "lg": { "$type": "shadow", "$value": "0 4px 16px rgba(0,0,0,0.12)", "$description": "Crisp large" }, "xl": { "$type": "shadow", "$value": "0 8px 24px rgba(0,0,0,0.15)", "$description": "Crisp extra large" } },
    motion: { "duration": { "$type": "duration", "fast": { "$value": "100ms" }, "normal": { "$value": "180ms" }, "slow": { "$value": "350ms" } }, "easing": { "$type": "cubicBezier", "default": { "$value": "cubic-bezier(0.4, 0, 0.2, 1)" }, "in": { "$value": "cubic-bezier(0.4, 0, 1, 1)" }, "out": { "$value": "cubic-bezier(0, 0, 0.2, 1)" }, "bounce": { "$value": "cubic-bezier(0.25, 1.5, 0.5, 1)" } } }
  },
  playful: {
    defaultColor: "#EC4899",
    typography: {
      "font-family": { "$type": "fontFamily", "display": { "$value": "\"Nunito\", system-ui, sans-serif", "$description": "Display font" }, "body": { "$value": "\"Nunito Sans\", system-ui, sans-serif", "$description": "Body font" }, "mono": { "$value": "\"Fira Code\", monospace", "$description": "Monospace font" } },
      "font-size": { "$type": "dimension", "h1": { "$value": "32px" }, "text-lg": { "$value": "20px" }, "text": { "$value": "16px" }, "text-sm": { "$value": "14px" } },
      "font-weight": { "$type": "fontWeight", "h1": { "$value": "700" }, "text-lg": { "$value": "600" }, "text": { "$value": "500" }, "text-sm": { "$value": "400" } },
      "line-height": { "$type": "number", "tight": { "$value": "1.2" }, "normal": { "$value": "1.55" }, "relaxed": { "$value": "1.75" } }
    },
    spacing: { "$type": "dimension", "0": { "$value": "0px" }, "1": { "$value": "4px" }, "2": { "$value": "8px" }, "3": { "$value": "12px" }, "4": { "$value": "16px" }, "6": { "$value": "24px" }, "8": { "$value": "32px" }, "10": { "$value": "40px" }, "12": { "$value": "48px" }, "16": { "$value": "64px" }, "20": { "$value": "80px" }, "24": { "$value": "96px" } },
    radius: { "$type": "dimension", "none": { "$value": "0px" }, "sm": { "$value": "10px" }, "md": { "$value": "16px" }, "lg": { "$value": "20px" }, "xl": { "$value": "24px" }, "2xl": { "$value": "32px" }, "full": { "$value": "9999px" } },
    elevation: { "sm": { "$type": "shadow", "$value": "0 2px 8px rgba(0,0,0,0.06)", "$description": "Playful subtle" }, "md": { "$type": "shadow", "$value": "0 8px 24px rgba(0,0,0,0.1)", "$description": "Playful medium" }, "lg": { "$type": "shadow", "$value": "0 16px 40px rgba(0,0,0,0.12)", "$description": "Playful large" }, "xl": { "$type": "shadow", "$value": "0 24px 48px rgba(0,0,0,0.16)", "$description": "Playful extra large" } },
    motion: { "duration": { "$type": "duration", "fast": { "$value": "150ms" }, "normal": { "$value": "350ms" }, "slow": { "$value": "600ms" } }, "easing": { "$type": "cubicBezier", "default": { "$value": "cubic-bezier(0.34, 1.56, 0.64, 1)" }, "in": { "$value": "cubic-bezier(0.55, 0, 1, 0.45)" }, "out": { "$value": "cubic-bezier(0, 0.55, 0.45, 1)" }, "bounce": { "$value": "cubic-bezier(0.175, 0.885, 0.32, 1.275)" } } }
  },
  dark: {
    defaultColor: "#00BFFF",
    typography: {
      "font-family": { "$type": "fontFamily", "display": { "$value": "\"Inter\", system-ui, sans-serif", "$description": "Display font" }, "body": { "$value": "\"Inter\", system-ui, sans-serif", "$description": "Body font" }, "mono": { "$value": "\"Cascadia Code\", ui-monospace, monospace", "$description": "Monospace font" } },
      "font-size": { "$type": "dimension", "h1": { "$value": "32px" }, "text-lg": { "$value": "20px" }, "text": { "$value": "16px" }, "text-sm": { "$value": "14px" } },
      "font-weight": { "$type": "fontWeight", "h1": { "$value": "700" }, "text-lg": { "$value": "600" }, "text": { "$value": "500" }, "text-sm": { "$value": "400" } },
      "line-height": { "$type": "number", "tight": { "$value": "1.25" }, "normal": { "$value": "1.5" }, "relaxed": { "$value": "1.75" } }
    },
    spacing: { "$type": "dimension", "0": { "$value": "0px" }, "1": { "$value": "4px" }, "2": { "$value": "8px" }, "3": { "$value": "12px" }, "4": { "$value": "16px" }, "5": { "$value": "20px" }, "6": { "$value": "24px" }, "8": { "$value": "32px" }, "10": { "$value": "40px" }, "12": { "$value": "48px" }, "16": { "$value": "64px" }, "20": { "$value": "80px" } },
    radius: { "$type": "dimension", "none": { "$value": "0px" }, "sm": { "$value": "6px" }, "md": { "$value": "8px" }, "lg": { "$value": "12px" }, "xl": { "$value": "16px" }, "2xl": { "$value": "20px" }, "full": { "$value": "9999px" } },
    elevation: { "sm": { "$type": "shadow", "$value": "0 0 8px rgba(0,191,255,0.06), 0 2px 4px rgba(0,0,0,0.2)", "$description": "Glow subtle" }, "md": { "$type": "shadow", "$value": "0 0 16px rgba(0,191,255,0.08), 0 4px 12px rgba(0,0,0,0.25)", "$description": "Glow medium" }, "lg": { "$type": "shadow", "$value": "0 0 24px rgba(0,191,255,0.1), 0 8px 24px rgba(0,0,0,0.3)", "$description": "Glow large" }, "xl": { "$type": "shadow", "$value": "0 0 40px rgba(0,191,255,0.12), 0 16px 40px rgba(0,0,0,0.35)", "$description": "Glow extra large" } },
    motion: { "duration": { "$type": "duration", "fast": { "$value": "100ms" }, "normal": { "$value": "250ms" }, "slow": { "$value": "450ms" } }, "easing": { "$type": "cubicBezier", "default": { "$value": "cubic-bezier(0.16, 1, 0.3, 1)" }, "in": { "$value": "cubic-bezier(0.4, 0, 1, 1)" }, "out": { "$value": "cubic-bezier(0, 0, 0.2, 1)" }, "bounce": { "$value": "cubic-bezier(0.34, 1.56, 0.64, 1)" } } }
  }
};

// ── Token set generation ───────────────────────────────────────────

interface GenerateOptions {
  name: string;
  base_system?: string;
  brand_color?: string;
  style?: string;
  dark_mode?: boolean;
}

function generateTokenSet(opts: GenerateOptions): any {
  var styleName = opts.style || "minimal";
  var preset = STYLE_PRESETS[styleName] || STYLE_PRESETS.minimal;
  var includeDark = opts.dark_mode !== false;
  var brandColor = opts.brand_color || preset.defaultColor;

  // Start from base system or preset
  var tokens: any;
  if (opts.base_system) {
    var base = loadSystem(opts.base_system);
    if (!base) {
      // Defensive only, and deliberately NOT the guard: the generate_design_system
      // tool seam resolves base_system through this same loadSystem() and refuses
      // an unknown id before reaching here, so no client input turns this branch
      // on. It stays for any future in-process caller; no test pretends to kill it.
      tokens = {};
    } else {
      tokens = JSON.parse(JSON.stringify(base)); // deep clone
    }
  } else {
    tokens = {};
  }

  tokens["$name"] = opts.name;
  tokens["$description"] = "Design system for " + opts.name + " — generated by Raven MCP";

  // Generate color palette from brand color
  var palette = generatePalette(brandColor, includeDark);
  tokens["color"] = palette.light;
  if (palette.dark) tokens["color-dark"] = palette.dark;

  // Apply preset for missing groups
  if (!tokens["typography"]) tokens["typography"] = preset.typography;
  if (!tokens["spacing"]) tokens["spacing"] = preset.spacing;
  if (!tokens["radius"]) tokens["radius"] = preset.radius;
  if (!tokens["elevation"]) tokens["elevation"] = preset.elevation;
  if (!tokens["motion"]) tokens["motion"] = preset.motion;

  return tokens;
}

// ── Search and matching helpers ─────────────────────────────────────

function matchesTags(tags: string[], query: string): boolean {
  var terms = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
  return terms.some(term =>
    tags.some(tag => tag.includes(term) || term.includes(tag))
  );
}

function textSearch(text: string, query: string): boolean {
  var lower = text.toLowerCase();
  var terms = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
  return terms.some(term => lower.includes(term));
}

function formatPrinciple(p: Principle, format: string): any {
  if (format === "brief") {
    return { id: p.id, name: p.name, summary: p.summary };
  }
  if (format === "checklist") {
    return {
      id: p.id,
      name: p.name,
      summary: p.summary,
      implications: p.implications,
      violations: p.violations
    };
  }
  return p;
}

// ── Service blueprint HTML generator ───────────────────────────────
// Renders a Stickdorn-style service blueprint as a self-contained HTML
// page. Rows: physical evidence, user actions, frontstage, line of
// visibility, backstage, support processes. Steps are the columns.
// Optionally renders current vs ideal state side-by-side.

interface BlueprintActorSide {
  action?: string;
  frontstage?: string;
  evidence?: string;
}

interface BlueprintStep {
  label: string;
  user_action?: string;
  frontstage?: string;
  backstage?: string;
  support?: string;
  evidence?: string;
  pain_point?: string;
  delight?: string;
  actor_b?: BlueprintActorSide;
}

interface BlueprintActors {
  a?: { label: string };
  b: { label: string };
}

interface BlueprintInput {
  service_name: string;
  subtitle?: string;
  state_label?: string; // "Current state", "Ideal state", etc.
  steps: BlueprintStep[];
  actors?: BlueprintActors;
}

function escapeHtml(s: string | undefined): string {
  if (!s) return "";
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderBlueprintSection(bp: BlueprintInput): string {
  var stepCount = bp.steps.length;
  var twoActor = !!(bp.actors && bp.actors.b);
  var labelA = (bp.actors && bp.actors.a && bp.actors.a.label) || "User";
  var labelB = twoActor ? bp.actors!.b.label : "";

  var cols = bp.steps.map(function (s) {
    return '<div class="step-header">' + escapeHtml(s.label) + '</div>';
  }).join("");

  function rowFromCells(title: string, accent: string, cells: string): string {
    return (
      '<div class="row">' +
      '<div class="row-label ' + accent + '">' + title + '</div>' +
      '<div class="row-cells" style="grid-template-columns: repeat(' + stepCount + ', minmax(0, 1fr));">' + cells + '</div>' +
      '</div>'
    );
  }

  function row(title: string, accent: string, field: keyof BlueprintStep): string {
    var cells = bp.steps.map(function (s) {
      var content = s[field];
      return content
        ? '<div class="cell">' + escapeHtml(content as string) + '</div>'
        : '<div class="cell cell-empty"></div>';
    }).join("");
    return rowFromCells(title, accent, cells);
  }

  function actorBRow(title: string, accent: string, field: keyof BlueprintActorSide): string {
    var cells = bp.steps.map(function (s) {
      var content = s.actor_b ? s.actor_b[field] : undefined;
      return content
        ? '<div class="cell">' + escapeHtml(content) + '</div>'
        : '<div class="cell cell-empty"></div>';
    }).join("");
    return rowFromCells(title, accent, cells);
  }

  // Pain/delight row is merged — one cell per step
  var pdCells = bp.steps.map(function (s) {
    if (s.pain_point) return '<div class="cell pain"><span class="tag tag-pain">Pain</span>' + escapeHtml(s.pain_point) + '</div>';
    if (s.delight) return '<div class="cell delight"><span class="tag tag-delight">Moment</span>' + escapeHtml(s.delight) + '</div>';
    return '<div class="cell cell-empty"></div>';
  }).join("");

  var body: string;
  if (twoActor) {
    // Simple person silhouette avatars — Actor A plain, Actor B with a
    // subtle collar/V to distinguish. Both tint to their lane color.
    // Distinct role icons: User = a person silhouette; Expert = a
    // briefcase (universal shorthand for professional work, reads
    // across law / medicine / finance / real estate / advising).
    var avatarA =
      '<span class="lane-avatar-wrap">' +
      '<svg class="lane-avatar" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<circle cx="12" cy="9" r="4"/>' +
      '<path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5v1H4z"/>' +
      '</svg>' +
      '</span>';
    var avatarB =
      '<span class="lane-avatar-wrap">' +
      '<svg class="lane-avatar" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M9 5h6a1 1 0 0 1 1 1v2h-8V6a1 1 0 0 1 1-1zm-5 5h16a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a1 1 0 0 1 1-1zm8 3a1 1 0 0 0-1 1v1h2v-1a1 1 0 0 0-1-1z"/>' +
      '</svg>' +
      '</span>';

    // Two-actor / HI-loop layout:
    // Actor A (above line of interaction), Actor B (below), then line of visibility, backstage, support.
    body =
      '<div class="swim-lane lane-a">' +
      '<div class="lane-label lane-label-a">' + avatarA + '<span>' + escapeHtml(labelA) + '</span></div>' +
      row("Physical evidence", "row-evidence", "evidence") +
      row("Actions", "row-user", "user_action") +
      row("Frontstage (sees)", "row-frontstage", "frontstage") +
      '</div>' +
      '<div class="line-of-interaction">Line of interaction</div>' +
      '<div class="swim-lane lane-b">' +
      '<div class="lane-label lane-label-b">' + avatarB + '<span>' + escapeHtml(labelB) + '</span></div>' +
      actorBRow("Physical evidence", "row-evidence", "evidence") +
      actorBRow("Actions", "row-user", "action") +
      actorBRow("Frontstage (sees)", "row-frontstage", "frontstage") +
      '</div>' +
      '<div class="line-of-visibility">Line of visibility</div>' +
      row("Backstage", "row-backstage", "backstage") +
      row("Support processes", "row-support", "support") +
      rowFromCells("Pain / moments", "row-pain", pdCells);
  } else {
    body =
      row("Physical evidence", "row-evidence", "evidence") +
      row("User actions", "row-user", "user_action") +
      row("Frontstage", "row-frontstage", "frontstage") +
      '<div class="line-of-visibility">Line of visibility</div>' +
      row("Backstage", "row-backstage", "backstage") +
      row("Support processes", "row-support", "support") +
      rowFromCells("Pain / moments", "row-pain", pdCells);
  }

  return (
    '<section class="blueprint' + (twoActor ? ' two-actor' : '') + '">' +
    (bp.state_label ? '<h2 class="state-label">' + escapeHtml(bp.state_label) + '</h2>' : '') +
    '<div class="steps-header" style="grid-template-columns: 180px repeat(' + stepCount + ', minmax(0, 1fr));">' +
    '<div class="row-label empty-label">Step</div>' +
    cols +
    '</div>' +
    body +
    '</section>'
  );
}

function generateServiceBlueprintHtml(current: BlueprintInput, ideal: BlueprintInput | null): string {
  var subtitle = current.subtitle ? '<p class="subtitle">' + escapeHtml(current.subtitle) + '</p>' : '';
  var currentBlueprint = renderBlueprintSection({
    ...current,
    state_label: current.state_label || (ideal ? "Current state" : undefined)
  });
  var idealBlueprint = ideal
    ? renderBlueprintSection({
        ...ideal,
        service_name: current.service_name,
        state_label: ideal.state_label || "Ideal state"
      })
    : "";

  var css =
    ':root {' +
    '--bg-base:#1a1a22;--bg-surface:#212129;--bg-raised:#2a2a33;--bg-alt:#16161e;' +
    '--border:rgba(255,255,255,0.08);--border-strong:rgba(255,255,255,0.12);' +
    '--text-primary:#F0F0F2;--text-secondary:#9498A0;--text-tertiary:#5C5F68;' +
    '--accent-blue:#00BFFF;--accent-green:#00E676;--accent-orange:#FFAB40;--accent-pink:#FF4081;--accent-purple:#B388FF;' +
    '--font-body:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
    '}' +
    '*{margin:0;padding:0;box-sizing:border-box}' +
    'body{font-family:var(--font-body);background:var(--bg-base);color:var(--text-primary);padding:48px 24px;line-height:1.5;font-size:14px;-webkit-font-smoothing:antialiased}' +
    '.container{max-width:1600px;margin:0 auto}' +
    'header{margin-bottom:48px;padding-bottom:24px;border-bottom:1px solid var(--border)}' +
    'header .eyebrow{font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:var(--accent-blue);font-weight:700;margin-bottom:8px}' +
    'header h1{font-size:32px;font-weight:800;letter-spacing:-0.02em;margin-bottom:8px}' +
    'header .subtitle{color:var(--text-secondary);font-size:16px;max-width:720px}' +
    '.blueprint{margin-bottom:64px}' +
    '.state-label{font-size:18px;font-weight:700;color:var(--text-primary);margin-bottom:16px;padding-bottom:8px;border-bottom:1px solid var(--border)}' +
    '.steps-header{display:grid;gap:8px;margin-bottom:12px}' +
    '.step-header{background:var(--bg-raised);padding:12px 14px;font-weight:700;font-size:13px;border-radius:10px;border:1px solid var(--border);text-align:center}' +
    '.row{display:grid;grid-template-columns:180px 1fr;gap:8px;margin-bottom:8px;align-items:stretch}' +
    '.row-label{padding:12px 14px;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;border-radius:10px;display:flex;align-items:center;min-height:72px}' +
    '.row-evidence{background:rgba(179,136,255,0.08);color:var(--accent-purple);border:1px solid rgba(179,136,255,0.18)}' +
    '.row-user{background:rgba(0,191,255,0.08);color:var(--accent-blue);border:1px solid rgba(0,191,255,0.18)}' +
    '.row-frontstage{background:rgba(0,230,118,0.08);color:var(--accent-green);border:1px solid rgba(0,230,118,0.18)}' +
    '.row-backstage{background:rgba(255,171,64,0.08);color:var(--accent-orange);border:1px solid rgba(255,171,64,0.18)}' +
    '.row-support{background:rgba(255,64,129,0.06);color:var(--accent-pink);border:1px solid rgba(255,64,129,0.14)}' +
    '.row-pain{background:rgba(255,255,255,0.04);color:var(--text-secondary);border:1px solid var(--border)}' +
    '.swim-lane{padding:18px 18px 14px;position:relative;border-radius:14px;margin-bottom:4px}' +
    '.lane-a{background:rgba(0,191,255,0.04);border:1px solid rgba(0,191,255,0.15);border-left:4px solid var(--accent-blue)}' +
    '.lane-b{background:rgba(255,171,64,0.04);border:1px solid rgba(255,171,64,0.15);border-left:4px solid var(--accent-orange)}' +
    '.lane-label{font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:var(--text-tertiary);margin-bottom:14px;display:inline-flex;align-items:center;gap:10px;padding:6px 16px 6px 6px;border-radius:9999px;background:rgba(255,255,255,0.05);border:1px solid var(--border)}' +
    '.lane-avatar-wrap{width:28px;height:28px;border-radius:9999px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}' +
    '.lane-avatar{width:20px;height:20px}' +
    '.lane-label-a .lane-avatar-wrap{background:var(--accent-blue)}' +
    '.lane-label-b .lane-avatar-wrap{background:var(--accent-orange)}' +
    '.lane-label-a .lane-avatar{color:var(--bg-base)}' +
    '.lane-label-b .lane-avatar{color:var(--bg-base)}' +
    '.lane-label-a{color:var(--accent-blue);background:rgba(0,191,255,0.12);border-color:rgba(0,191,255,0.28)}' +
    '.lane-label-b{color:var(--accent-orange);background:rgba(255,171,64,0.12);border-color:rgba(255,171,64,0.28)}' +
    '.line-of-interaction{text-align:center;font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:var(--text-primary);padding:14px 0;border-top:2px solid var(--border-strong);border-bottom:2px solid var(--border-strong);margin:10px 0;background:linear-gradient(90deg,rgba(0,191,255,0.10),rgba(255,171,64,0.10))}' +
    '.empty-label{background:transparent;border:1px dashed var(--border);color:var(--text-tertiary)}' +
    '.row-cells{display:grid;gap:8px}' +
    '.cell{background:var(--bg-surface);border:1px solid var(--border);border-radius:10px;padding:12px 14px;font-size:13px;color:var(--text-primary);min-height:72px;display:flex;flex-direction:column;gap:6px}' +
    '.cell.pain{background:rgba(255,64,129,0.08);border-color:rgba(255,64,129,0.22)}' +
    '.cell.delight{background:rgba(0,230,118,0.08);border-color:rgba(0,230,118,0.22)}' +
    '.cell.cell-empty{background:transparent;border:none;padding:0;min-height:72px}' +
    '.tag{display:inline-block;font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;padding:2px 8px;border-radius:9999px;width:fit-content}' +
    '.tag-pain{background:rgba(255,64,129,0.18);color:var(--accent-pink)}' +
    '.tag-delight{background:rgba(0,230,118,0.18);color:var(--accent-green)}' +
    '.line-of-visibility{text-align:center;font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:var(--text-tertiary);padding:14px 0;border-top:2px dashed var(--border-strong);border-bottom:2px dashed var(--border-strong);margin:14px 0}' +
    'footer{margin-top:48px;padding-top:24px;border-top:1px solid var(--border);color:var(--text-tertiary);font-size:12px;text-align:center}';

  var html =
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">' +
    '<title>Service blueprint &mdash; ' + escapeHtml(current.service_name) + '</title>' +
    '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
    '<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">' +
    '<style>' + css + '</style>' +
    '</head><body><div class="container">' +
    '<header>' +
    '<div class="eyebrow">Service blueprint</div>' +
    '<h1>' + escapeHtml(current.service_name) + '</h1>' +
    subtitle +
    '</header>' +
    currentBlueprint +
    idealBlueprint +
    '<footer>Generated by Raven &middot; frontstage / line of visibility / backstage &middot; Shostack-Stickdorn</footer>' +
    '</div></body></html>';

  return html;
}

// ── Update check ────────────────────────────────────────────────────
// On startup, fetch the latest published version from npm and compare against
// our own. Minor/major bumps get surfaced via stderr + injected into the first
// tool response. Patch releases stay silent. Never blocks. Never throws. Can
// be disabled with RAVEN_NO_UPDATE_CHECK=1.

var PKG_VERSION: string = "0.0.0";
try {
  var pkgPath = join(PKG_ROOT, "package.json");
  if (existsSync(pkgPath)) {
    PKG_VERSION = JSON.parse(readFileSync(pkgPath, "utf-8")).version || "0.0.0";
  }
} catch (_err) {
  // Best-effort version read; falls back to "0.0.0" if package.json is unavailable.
}

var pendingUpdateNotice: string | null = null;
var noticeShown: boolean = false;

function cmpVersions(a: string, b: string): "older" | "same" | "newer-patch" | "newer-minor" | "newer-major" {
  var pa = a.split(".").map(function (n) { return parseInt(n, 10) || 0; });
  var pb = b.split(".").map(function (n) { return parseInt(n, 10) || 0; });
  if (pa[0] < pb[0]) return "newer-major";
  if (pa[0] > pb[0]) return "older";
  if (pa[1] < pb[1]) return "newer-minor";
  if (pa[1] > pb[1]) return "older";
  if (pa[2] < pb[2]) return "newer-patch";
  if (pa[2] > pb[2]) return "older";
  return "same";
}

async function checkForUpdate(): Promise<void> {
  if (process.env.RAVEN_NO_UPDATE_CHECK === "1") return;
  try {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 3000);
    var res = await fetch("https://registry.npmjs.org/raven-mcp/latest", {
      signal: controller.signal,
      headers: { accept: "application/json" }
    });
    clearTimeout(timer);
    if (!res.ok) return;
    var body: any = await res.json();
    var latest = String(body.version || "");
    if (!latest) return;
    var cmp = cmpVersions(PKG_VERSION, latest);
    if (cmp === "newer-minor" || cmp === "newer-major") {
      var installHint = "npx -y raven-mcp@latest  •  https://ravenmcp.ai/raven.mcpb  •  https://ravenmcp.ai/changelog.html";
      pendingUpdateNotice =
        "⬆ Raven update available: you're on v" + PKG_VERSION + ", v" + latest + " is out (" +
        (cmp === "newer-major" ? "major" : "minor") + " bump). " + installHint;
      console.error(pendingUpdateNotice);
    }
  } catch (_err) {
    // Offline, blocked, rate-limited, anything — stay silent.
  }
}

// ── Usage log ───────────────────────────────────────────────────────
// Local-only, insight-only passive capture of every tool call so Andrew can
// ask Raven "what have I been using you for?" and get real signal back.
//
// What gets written: tool name, timestamp, elapsed ms, a small summary of the
// INPUT (no raw content), and the INSIGHT from the output (audit score, rule
// names that fired, pattern IDs returned, etc).
//
// What NEVER gets written: HTML bodies, prompt text, brand names, client copy,
// anything that could leak proprietary work.
//
// Location: $RAVEN_USAGE_LOG or ~/.raven/usage.jsonl. Opt out: RAVEN_NO_USAGE_LOG=1.

import { appendFileSync, mkdirSync, readFileSync as fsReadFile, existsSync as fsExists, statSync, writeFileSync } from "fs";
import { homedir } from "os";
import { spawnSync } from "child_process";

// Disabled on Vercel (process.env.VERCEL is set on every Vercel function
// invocation, never in stdio contexts) so the per-request update/digest banner
// module-state can't leak across concurrent requests on Fluid Compute, and so
// no write is attempted against a read-only serverless home. This is purely
// additive: locally (stdio) VERCEL is unset, so USAGE_LOG_ENABLED is unchanged
// and the stdio wire contract stays byte-for-byte identical.
var USAGE_LOG_ENABLED = process.env.RAVEN_NO_USAGE_LOG !== "1";
var USAGE_LOG_PATH = process.env.RAVEN_USAGE_LOG || join(homedir(), ".raven", "usage.jsonl");

function safeStr(s: any, max: number = 64): string {
  if (typeof s !== "string") return "";
  var t = s.trim();
  if (t.length > max) t = t.slice(0, max);
  return t.replace(/\s+/g, " ");
}

function extractInsight(toolName: string, input: any, output: any): any {
  var insight: any = {};
  try {
    switch (toolName) {
      case "audit_page": {
        var text = output?.content?.[0]?.text || "";
        var parsed = JSON.parse(text);
        insight = {
          score: parsed.score,
          grade: parsed.grade,
          warnings: (parsed.warnings || []).map((w: any) => w.rule),
          errors: (parsed.errors || []).map((e: any) => e.rule)
        };
        break;
      }
      case "audit_layout": {
        var text2 = output?.content?.[0]?.text || "";
        var p2 = JSON.parse(text2);
        insight = {
          alignment: p2.alignment?.score,
          gap_rhythm: p2.gap_rhythm?.score,
          optical_balance: p2.optical_balance?.score
        };
        break;
      }
      case "audit_swiftui":
      case "audit_ios_screen":
      case "audit_ios_privacy": {
        var textIos = output?.content?.[0]?.text || "";
        var pIos = JSON.parse(textIos);
        insight = {
          platform: "ios",
          score: pIos.score,
          grade: pIos.grade,
          warnings: (pIos.warnings || []).map(function (w: any) { return w.rule; }),
          errors: (pIos.errors || []).map(function (e: any) { return e.rule; })
        };
        break;
      }
      case "evaluate_design": {
        insight = { goals: input?.goals || [] };
        break;
      }
      case "get_principles":
        insight = { category: input?.category || "auto", format: input?.format };
        break;
      case "get_pattern":
      case "get_business_strategy":
      case "get_checklist":
        insight = { type: input?.type };
        break;
      case "search_knowledge":
        insight = { layer: input?.layer || "all", query_len: (input?.query || "").length };
        break;
      case "get_d4d_framework":
        insight = { stage: input?.stage || "full" };
        break;
      case "list_design_systems":
        insight = { category: input?.category, search: !!input?.search };
        break;
      case "get_design_system":
        insight = { system: input?.id, format: input?.format };
        break;
      case "compose_system":
        insight = { parts: (input?.compositions || []).length };
        break;
      case "get_brand_system":
        insight = { company: safeStr(input?.company, 32), mode: input?.mode };
        break;
      case "list_content_systems":
        insight = { category: input?.category, search: !!input?.search };
        break;
      case "get_content_system":
        insight = { system: input?.id, section: input?.section };
        break;
      case "get_content_principles":
        insight = { context: safeStr(input?.context, 48), format: input?.format };
        break;
      case "get_content_pattern":
        insight = { type: input?.type };
        break;
      case "get_research_method":
        insight = { category: input?.category, search: !!input?.search };
        break;
      case "get_metrics_framework":
        insight = { id: input?.id, search: !!input?.search };
        break;
      case "get_service_pattern":
        insight = { type: input?.type };
        break;
      case "get_service_standard":
        insight = { action: "service-standard" };
        break;
      case "generate_service_blueprint":
        insight = {
          has_ideal: Array.isArray(input?.ideal),
          current_steps: Array.isArray(input?.current) ? input.current.length : 0,
          ideal_steps: Array.isArray(input?.ideal) ? input.ideal.length : 0,
          two_actor: !!(input?.actors && input.actors.b)
        };
        break;
      case "get_brand_principles":
        insight = { topic: safeStr(input?.topic, 32), format: input?.format };
        break;
      case "get_brand_trends":
        insight = { action: "trends" };
        break;
      case "list_creative_models":
        insight = { media_type: input?.media_type, capability: safeStr(input?.capability, 32) };
        break;
      case "list_creative_presets":
        insight = { media_type: input?.media_type, search: !!input?.search };
        break;
      case "create_brand_profile":
      case "get_brand_profile":
        insight = { brand: safeStr(input?.id || input?.name, 32) };
        break;
      case "list_brand_profiles":
        insight = { action: "list-brands" };
        break;
      case "register_creative_asset":
        insight = { asset_type: input?.type, tags: Array.isArray(input?.tags) ? input.tags.length : 0 };
        break;
      case "create_character_profile":
        insight = { refs: Array.isArray(input?.reference_asset_ids) ? input.reference_asset_ids.length : 0 };
        break;
      case "create_generation_job":
        insight = { media_type: input?.media_type, preset: input?.preset, execute: !!input?.execute };
        break;
      case "get_generation_job":
        insight = { action: "get-job" };
        break;
      case "list_generation_jobs":
        insight = { status: input?.status, media_type: input?.media_type };
        break;
      case "plan_creative_campaign":
        insight = {
          goal: input?.goal,
          channels: Array.isArray(input?.channels) ? input.channels.length : 0,
          create_jobs: input?.create_jobs !== false
        };
        break;
      case "score_creative":
        insight = { channel: safeStr(input?.channel, 32), has_brand: !!input?.brand_profile_id };
        break;
      case "generate_design_system":
        insight = { style: input?.style, has_brand_color: !!input?.brand_color, format: input?.format };
        break;
      case "raven_register":
      case "raven_reflect":
        insight = { action: toolName };
        break;
      case "create_taste_profile": {
        var tasteText = output?.content?.[0]?.text || "";
        var tasteOut = JSON.parse(tasteText);
        insight = { name: safeStr(input?.name, 32), rules: tasteOut.rules, corpus: tasteOut.corpus };
        break;
      }
      case "get_taste_profile":
      case "list_taste_profiles":
        insight = { action: toolName, name: safeStr(input?.name, 32) };
        break;
      case "label_finding":
        insight = { profile: safeStr(input?.profile, 32), verdict: input?.verdict, rule: safeStr(input?.violated_rule, 48) };
        break;
      case "audit_taste": {
        var atText = output?.content?.[0]?.text || "";
        var atOut = JSON.parse(atText);
        insight = {
          profile: safeStr(input?.profile, 32),
          verdict: atOut.verdict,
          findings: (atOut.findings || []).map(function (f: any) { return f.rule_id; }),
          suppressed: (atOut.suppressed || []).length,
          not_assessed: (atOut.not_assessed || []).length
        };
        break;
      }
      default:
        insight = {};
    }
  } catch (_err) {
    insight = { extract_failed: true };
  }
  return insight;
}

function logUsage(toolName: string, input: any, output: any, elapsedMs: number): void {
  if (!USAGE_LOG_ENABLED) return;
  try {
    var entry = {
      t: new Date().toISOString(),
      tool: toolName,
      ms: elapsedMs,
      insight: extractInsight(toolName, input, output)
    };
    mkdirSync(dirname(USAGE_LOG_PATH), { recursive: true });
    appendFileSync(USAGE_LOG_PATH, JSON.stringify(entry) + "\n", "utf-8");
  } catch (_err) {
    // Never let logging disrupt a real tool call.
  }
}

function readUsageSince(daysBack: number): any[] {
  if (!fsExists(USAGE_LOG_PATH)) return [];
  try {
    var cutoff = Date.now() - daysBack * 24 * 60 * 60 * 1000;
    var size = statSync(USAGE_LOG_PATH).size;
    // Cap read at 5 MB to stay cheap. Log grows slowly enough this is a decade.
    var start = Math.max(0, size - 5 * 1024 * 1024);
    var slice = fsReadFile(USAGE_LOG_PATH, "utf-8");
    if (start > 0) slice = slice.slice(slice.indexOf("\n", start) + 1);
    var out: any[] = [];
    for (var line of slice.split("\n")) {
      if (!line) continue;
      try {
        var e = JSON.parse(line);
        if (new Date(e.t).getTime() >= cutoff) out.push(e);
      } catch (_parseErr) {
        // Corrupt single line — skip and continue reading the rest of the log.
      }
    }
    return out;
  } catch (_err) {
    return [];
  }
}

// ── Creative studio orchestration ───────────────────────────────────
// Provider-agnostic creative production records. Raven does not ship API
// keys or call a media vendor by default; it prepares brand-aware payloads
// and can hand them to a local runner if RAVEN_CREATIVE_RUNNER is configured.

var CREATIVE_HOME = process.env.RAVEN_CREATIVE_HOME || join(homedir(), ".raven", "creative");

var CREATIVE_MODEL_CATALOG: any[] = [
  {
    id: "raven-image-fast",
    media_type: "image",
    role: "Fast concept image",
    capabilities: ["text-to-image", "reference-image", "brand-kit", "variant-batch"],
    best_for: ["concepts", "social stills", "blog heroes", "moodboards"],
    typical_inputs: ["prompt", "brand_profile_id", "reference_asset_ids"],
    output: "image"
  },
  {
    id: "raven-image-photoreal",
    media_type: "image",
    role: "Photoreal product and lifestyle image",
    capabilities: ["product-photoshoot", "lifestyle-scene", "background-swap", "marketplace-card"],
    best_for: ["product photography", "launch assets", "D2C stores", "ads"],
    typical_inputs: ["prompt", "brand_profile_id", "reference_asset_ids", "aspect_ratio"],
    output: "image"
  },
  {
    id: "raven-video-cinematic",
    media_type: "video",
    role: "Cinematic short video",
    capabilities: ["text-to-video", "image-to-video", "storyboard-to-video", "camera-direction"],
    best_for: ["product reveals", "brand films", "launch reels", "storyboards"],
    typical_inputs: ["prompt", "reference_asset_ids", "duration_seconds", "aspect_ratio"],
    output: "video"
  },
  {
    id: "raven-video-social",
    media_type: "video",
    role: "Short-form social and UGC video",
    capabilities: ["ugc-ad", "hook-testing", "platform-cutdowns", "caption-briefs"],
    best_for: ["TikTok", "Reels", "Shorts", "Meta ads", "UGC testing"],
    typical_inputs: ["prompt", "brand_profile_id", "character_profile_id", "channel"],
    output: "video"
  },
  {
    id: "raven-character-consistency",
    media_type: "image",
    role: "Character-consistent generation profile",
    capabilities: ["reference-set", "identity-notes", "provider-training-payload"],
    best_for: ["recurring avatars", "founder-led content", "fictional spokespersons"],
    typical_inputs: ["character_profile_id", "prompt", "reference_asset_ids"],
    output: "image-or-video"
  },
  {
    id: "raven-3d-asset",
    media_type: "3d",
    role: "3D object or scene brief",
    capabilities: ["text-to-3d", "product-turntable", "environment-brief"],
    best_for: ["product visualization", "game assets", "interactive prototypes"],
    typical_inputs: ["prompt", "reference_asset_ids", "format"],
    output: "3d"
  },
  {
    id: "raven-audio-voiceover",
    media_type: "audio",
    role: "Audio or voiceover production brief",
    capabilities: ["voiceover-script", "music-brief", "sound-design-brief"],
    best_for: ["video scripts", "ads", "podcast cuts", "launch trailers"],
    typical_inputs: ["prompt", "tone", "duration_seconds"],
    output: "audio"
  },
  {
    id: "raven-creative-analysis",
    media_type: "analysis",
    role: "Creative performance heuristic",
    capabilities: ["hook-score", "channel-fit", "brand-fit", "risk-review"],
    best_for: ["ad reviews", "variant selection", "launch readiness"],
    typical_inputs: ["creative_text", "channel", "brand_profile_id"],
    output: "analysis"
  }
];

var CREATIVE_PRESETS: any[] = [
  {
    id: "product-photoshoot",
    media_type: "image",
    description: "Studio and lifestyle product stills with clear pack-shot, use-context, and detail variants.",
    default_outputs: ["pack shot", "lifestyle scene", "detail macro", "hero banner"],
    prompt_frame: "Show the product clearly, preserve brand colors, make the purchase benefit obvious, and avoid fake labels or claims."
  },
  {
    id: "marketplace-cards",
    media_type: "image",
    description: "E-commerce marketplace card set for hero image, feature proof, comparison, and social proof.",
    default_outputs: ["hero card", "feature card", "comparison card", "proof card"],
    prompt_frame: "Use scannable hierarchy, large product signal, restrained copy areas, and platform-safe composition."
  },
  {
    id: "ugc-ad",
    media_type: "video",
    description: "Short-form user-generated-style ad with hook, proof, product moment, and call to action.",
    default_outputs: ["hook variant", "problem-solution variant", "testimonial variant"],
    prompt_frame: "Start with a concrete pain or surprising outcome, show the product early, and keep scenes short."
  },
  {
    id: "tv-spot",
    media_type: "video",
    description: "Polished brand spot with cinematic pacing, product benefit, and memorable closing frame.",
    default_outputs: ["15-second spot", "30-second spot", "end card"],
    prompt_frame: "Use a clean narrative arc: context, tension, reveal, benefit, brand lockup."
  },
  {
    id: "cinematic-reveal",
    media_type: "video",
    description: "Premium product or logo reveal with controlled camera language and motion direction.",
    default_outputs: ["wide reveal", "detail reveal", "closing pack shot"],
    prompt_frame: "Specify camera move, material behavior, lighting, and final locked composition."
  },
  {
    id: "social-pack",
    media_type: "campaign",
    description: "Cross-channel launch pack for LinkedIn, X, TikTok/Reels, YouTube Shorts, and blog/OG imagery.",
    default_outputs: ["blog hero", "OG card", "short video", "launch post visual", "retargeting ad"],
    prompt_frame: "Keep one campaign idea consistent while adapting format, pacing, and crop for each channel."
  },
  {
    id: "storyboard",
    media_type: "image",
    description: "Sequential storyboard frames for a short video, ad, or product walkthrough.",
    default_outputs: ["establishing frame", "problem frame", "product frame", "proof frame", "CTA frame"],
    prompt_frame: "Each frame must communicate one beat and preserve visual continuity across the sequence."
  },
  {
    id: "infographic",
    media_type: "image",
    description: "Visual data or explainable concept graphic for reports, posts, and product education.",
    default_outputs: ["data hero", "process diagram", "comparison graphic"],
    prompt_frame: "Make the information hierarchy legible first; decoration must support comprehension."
  }
];

function creativeKindDir(kind: string): string {
  var dir = join(CREATIVE_HOME, kind);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function safeRecordId(id: string): string {
  return id.toLowerCase().trim().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "record";
}

function makeRecordId(prefix: string, name?: string): string {
  var stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  var rand = Math.random().toString(36).slice(2, 8);
  var base = name ? "-" + safeRecordId(name).slice(0, 36) : "";
  return safeRecordId(prefix + "-" + stamp + base + "-" + rand);
}

function recordPath(kind: string, id: string): string {
  return join(creativeKindDir(kind), safeRecordId(id) + ".json");
}

function writeCreativeRecord(kind: string, record: any): any {
  // Hosted (remote) runtime: never write the local creative store. Fail closed.
  // (All callers are already remote-gated tools; this is defense-in-depth so a
  // future un-gated tool cannot mutate ~/.raven or the ephemeral serverless fs.)
  if (isRemoteRuntime()) throw new Error("Creative records cannot be written on the hosted endpoint.");
  var id = safeRecordId(record.id || makeRecordId(kind));
  var now = new Date().toISOString();
  var existing = readCreativeRecord(kind, id, true);
  var saved = {
    ...record,
    id: id,
    created_at: record.created_at || (existing && existing.created_at) || now,
    updated_at: now
  };
  writeFileSync(recordPath(kind, id), JSON.stringify(saved, null, 2) + "\n", "utf-8");
  return saved;
}

function readCreativeRecord(kind: string, id: string, optional?: boolean): any {
  // Hosted (remote) runtime: the local creative store is per-machine state the
  // no-auth endpoint must never read (it would be a store existence/data oracle).
  // Fail closed as "not found" — guard BEFORE recordPath() so its creativeKindDir
  // mkdirSync never touches the ephemeral serverless fs. Mirrors the not-found
  // semantics below exactly, so optional callers get null and required ones throw.
  if (isRemoteRuntime()) {
    if (optional) return null;
    throw new Error(kind + " record '" + id + "' not found");
  }
  var path = recordPath(kind, id);
  if (!fsExists(path)) {
    if (optional) return null;
    throw new Error(kind + " record '" + id + "' not found");
  }
  return JSON.parse(fsReadFile(path, "utf-8"));
}

function listCreativeRecords(kind: string): any[] {
  // Hosted (remote) runtime: fail empty — never enumerate the local store (guard
  // BEFORE creativeKindDir() so its mkdirSync never runs on the serverless fs).
  if (isRemoteRuntime()) return [];
  var dir = creativeKindDir(kind);
  var files = readdirSync(dir).filter(function (f) { return f.endsWith(".json"); }).sort();
  var out: any[] = [];
  for (var file of files) {
    try {
      out.push(JSON.parse(fsReadFile(join(dir, file), "utf-8")));
    } catch (_err) {
      // Skip one corrupt local record; do not block the rest of the local library.
    }
  }
  return out;
}

function summarizeCreativeRecord(r: any): any {
  return {
    id: r.id,
    name: r.name,
    type: r.type || r.media_type || r.status,
    updated_at: r.updated_at,
    tags: r.tags
  };
}

function getCreativePreset(id?: string): any | null {
  if (!id) return null;
  var safe = safeRecordId(id);
  return CREATIVE_PRESETS.find(function (p) { return p.id === safe; }) || null;
}

function getCreativeModel(id?: string): any | null {
  if (!id) return null;
  var safe = safeRecordId(id);
  return CREATIVE_MODEL_CATALOG.find(function (m) { return m.id === safe; }) || null;
}

function loadOptionalCreativeRefs(kind: string, ids?: string[]): any[] {
  if (!ids || ids.length === 0) return [];
  var out: any[] = [];
  for (var id of ids) {
    var rec = readCreativeRecord(kind, id, true);
    if (rec) out.push(rec);
  }
  return out;
}

function buildCreativePrompt(params: any, brand: any, character: any, preset: any): string {
  var parts: string[] = [];
  if (preset && preset.prompt_frame) parts.push("Preset guidance: " + preset.prompt_frame);
  parts.push("Creative request: " + params.prompt);
  if (params.objective) parts.push("Objective: " + params.objective);
  if (brand) {
    parts.push("Brand: " + brand.name);
    if (brand.tone) parts.push("Tone: " + brand.tone);
    if (brand.audience) parts.push("Audience: " + brand.audience);
    if (Array.isArray(brand.colors) && brand.colors.length) parts.push("Brand colors: " + brand.colors.join(", "));
    if (Array.isArray(brand.fonts) && brand.fonts.length) parts.push("Fonts: " + brand.fonts.join(", "));
    if (Array.isArray(brand.constraints) && brand.constraints.length) parts.push("Brand constraints: " + brand.constraints.join("; "));
  }
  if (character) {
    parts.push("Character profile: " + character.name);
    if (character.description) parts.push("Character description: " + character.description);
    if (character.consistency_notes) parts.push("Consistency notes: " + character.consistency_notes);
  }
  if (params.channel) parts.push("Channel: " + params.channel);
  if (params.aspect_ratio) parts.push("Aspect ratio: " + params.aspect_ratio);
  if (params.duration_seconds) parts.push("Duration: " + params.duration_seconds + " seconds");
  return parts.join("\n");
}

function buildGenerationPayload(params: any): any {
  var brand = params.brand_profile_id ? readCreativeRecord("brands", params.brand_profile_id, true) : null;
  var character = params.character_profile_id ? readCreativeRecord("characters", params.character_profile_id, true) : null;
  var assets = loadOptionalCreativeRefs("assets", params.reference_asset_ids);
  var preset = getCreativePreset(params.preset);
  var model = getCreativeModel(params.model);
  var requestedModel = params.model || (preset ? "raven-" + preset.media_type : "raven-image-fast");

  return {
    media_type: params.media_type,
    model: model ? model.id : requestedModel,
    provider: params.provider || "configured-runner",
    preset: preset ? preset.id : params.preset || null,
    prompt: buildCreativePrompt(params, brand, character, preset),
    raw_prompt: params.prompt,
    objective: params.objective || null,
    brand_profile: brand ? { id: brand.id, name: brand.name, colors: brand.colors, fonts: brand.fonts, tone: brand.tone } : null,
    character_profile: character ? { id: character.id, name: character.name, reference_asset_ids: character.reference_asset_ids } : null,
    references: assets.map(function (a) { return { id: a.id, name: a.name, type: a.type, uri: a.uri, tags: a.tags || [] }; }),
    parameters: {
      aspect_ratio: params.aspect_ratio || null,
      duration_seconds: params.duration_seconds || null,
      output_count: params.output_count || 1,
      quality: params.quality || "standard",
      channel: params.channel || null
    }
  };
}

function runCreativeRunner(job: any): any {
  var runner = process.env.RAVEN_CREATIVE_RUNNER;
  if (!runner) {
    return {
      status: "needs_runner",
      runner_configured: false,
      message: "Set RAVEN_CREATIVE_RUNNER to an executable that reads a job JSON object from stdin and returns JSON on stdout."
    };
  }
  var timeoutMs = parseInt(process.env.RAVEN_CREATIVE_RUNNER_TIMEOUT_MS || "300000", 10);
  var result = spawnSync(runner, [], {
    input: JSON.stringify(job, null, 2),
    encoding: "utf-8",
    timeout: timeoutMs,
    maxBuffer: 10 * 1024 * 1024,
    env: process.env
  });
  if (result.error) {
    return { status: "failed", runner_configured: true, error: result.error.message };
  }
  if (result.status !== 0) {
    return {
      status: "failed",
      runner_configured: true,
      exit_code: result.status,
      stderr: safeStr(result.stderr, 2000)
    };
  }
  var stdout = (result.stdout || "").trim();
  if (!stdout) {
    return { status: "submitted", runner_configured: true, result: null };
  }
  try {
    var parsed = JSON.parse(stdout);
    return { status: parsed.status || "submitted", runner_configured: true, result: parsed };
  } catch (_err) {
    return { status: "submitted", runner_configured: true, result_text: safeStr(stdout, 4000) };
  }
}

function channelFormats(channels: string[]): string[] {
  var formats: string[] = [];
  for (var channel of channels) {
    var c = channel.toLowerCase();
    if (c.includes("tik") || c.includes("reel") || c.includes("short") || c.includes("youtube")) formats.push("ugc-ad");
    if (c.includes("meta") || c.includes("facebook") || c.includes("instagram")) formats.push("social-pack");
    if (c.includes("shop") || c.includes("amazon") || c.includes("marketplace")) formats.push("marketplace-cards");
    if (c.includes("web") || c.includes("site") || c.includes("blog")) formats.push("product-photoshoot");
    if (c.includes("tv") || c.includes("brand")) formats.push("tv-spot");
  }
  if (formats.length === 0) formats = ["product-photoshoot", "ugc-ad", "marketplace-cards"];
  return Array.from(new Set(formats)).slice(0, 8);
}

function scoreCreativeText(text: string, channel?: string, brand?: any, audience?: string): any {
  var lower = text.toLowerCase();
  var words = text.trim().split(/\s+/).filter(Boolean);
  var score = 40;
  var components: any[] = [];

  function add(name: string, points: number, passed: boolean, note: string) {
    if (passed) score += points;
    components.push({ name: name, points: passed ? points : 0, max: points, passed: passed, note: note });
  }

  add("hook clarity", 15, words.length > 0 && words.slice(0, 18).join(" ").length < 140 && /you|your|why|how|stop|before|after|without|finally|new|mistake|problem/.test(lower), "Lead with a concrete viewer-facing hook.");
  add("specific benefit", 15, /\d|faster|save|reduce|increase|without|from|to|because|so that|for /.test(lower), "Make the benefit measurable or concrete.");
  add("product signal", 10, /product|app|tool|service|brand|feature|demo|show|use/.test(lower), "Show what is being sold or explained early.");
  add("action", 10, /try|buy|sign up|download|watch|learn|book|start|get|join|visit/.test(lower), "Include a clear next action.");
  add("channel fit", 10, !channel || (channel.toLowerCase().includes("tik") ? words.length <= 120 : true), "Match length and pacing to the channel.");
  add("audience fit", 10, !audience || lower.includes(audience.toLowerCase().split(/\s+/)[0]), "Name or imply the audience directly.");
  add("brand fit", 10, !brand || !brand.tone || lower.includes(String(brand.tone).toLowerCase().split(/\s+/)[0]), "Use the saved brand voice cues.");

  score = Math.max(0, Math.min(100, score));
  return {
    score: score,
    grade: score >= 85 ? "A" : score >= 72 ? "B" : score >= 60 ? "C" : "D",
    components: components,
    recommendations: components.filter(function (c) { return !c.passed; }).map(function (c) { return c.note; }).slice(0, 5)
  };
}

// ── Daily digest ────────────────────────────────────────────────────
// Once per calendar day (user's local time), the first tool response gets a
// one-line digest of yesterday's usage prepended. Skipped if yesterday had
// no activity, if logging is off, or if RAVEN_NO_DAILY_DIGEST=1.

var pendingDailyDigest: string | null = null;
var digestComputedForDay: string | null = null;

function localDateKey(d: Date): string {
  return d.getFullYear() + "-" +
    String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
}

function maybeComputeDailyDigest(): void {
  if (!USAGE_LOG_ENABLED) return;
  if (process.env.RAVEN_NO_DAILY_DIGEST === "1") return;
  var todayKey = localDateKey(new Date());
  if (digestComputedForDay === todayKey) return;
  digestComputedForDay = todayKey; // guard even if we decide not to emit
  try {
    var now = new Date();
    var startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
    var yesterdayKey = localDateKey(new Date(startOfYesterday));

    var entries = readUsageSince(2).filter(function (e: any) {
      var t = new Date(e.t).getTime();
      return t >= startOfYesterday && t < startOfToday;
    });
    if (entries.length === 0) return;

    var toolCounts: Record<string, number> = {};
    var warningCounts: Record<string, number> = {};
    for (var e of entries) {
      toolCounts[e.tool] = (toolCounts[e.tool] || 0) + 1;
      var ins = e.insight || {};
      if (Array.isArray(ins.warnings)) {
        for (var w of ins.warnings) warningCounts[w] = (warningCounts[w] || 0) + 1;
      }
    }
    var topTool = Object.entries(toolCounts).sort(function (a: any, b: any) {
      return b[1] - a[1];
    })[0];
    var topWarnings = Object.entries(warningCounts)
      .sort(function (a: any, b: any) { return b[1] - a[1]; })
      .slice(0, 3)
      .map(function (w) { return w[0] + " (" + w[1] + "×)"; });

    var parts: string[] = [];
    parts.push("☕ Raven daily digest — " + yesterdayKey + ": " + entries.length + " calls");
    if (topTool) parts.push("top tool " + topTool[0] + " (" + topTool[1] + ")");
    if (topWarnings.length) parts.push("recurring " + topWarnings.join(", "));
    parts.push('ask "raven_reflect" for full breakdown');
    pendingDailyDigest = parts.join(" · ");
  } catch (_err) {
    // Silent — digest is best-effort and never blocks tool calls.
  }
}

// ── Server ──────────────────────────────────────────────────────────

var DEFAULT_DECISION_IMPORT_GLOBS = [
  "docs/adr/**/*.md",
  "docs/decisions/**/*.md",
  "docs/decision*/*.md",
  "DECISIONS.md",
  "DESIGN.md",
  "figma-comments-archive/**/*.md",
];

type ImportMaterialItem = { ref: string; text: string };
type ImportGitResult = { items: ImportMaterialItem[]; note: string | null; malformed: number };
type ImportDocResult = { content: string | null; reason: string | null; truncated: boolean };

function importGlobRegex(glob: string): RegExp {
  var normalized = glob.replace(/\\/g, "/");
  var pattern = "^";
  for (var i = 0; i < normalized.length; i += 1) {
    var character = normalized.charAt(i);
    if (character === "*" && normalized.charAt(i + 1) === "*") {
      i += 1;
      if (normalized.charAt(i + 1) === "/") {
        i += 1;
        pattern += "(?:.*/)?";
      } else {
        pattern += ".*";
      }
    } else if (character === "*") {
      pattern += "[^/]*";
    } else {
      pattern += character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(pattern + "$");
}

function decisionImportFiles(repo: string, globs: string[]): string[] {
  var matchers = globs.map(importGlobRegex);
  var matches: string[] = [];
  function walk(directory: string): void {
    var entries = listAllowedDir(directory);
    for (var entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      var absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
      } else if (entry.isFile()) {
        var repoRelative = relative(repo, absolute).replace(/\\/g, "/");
        matches.push(repoRelative);
      }
    }
  }
  walk(repo);
  return runWithTimeout("Matching doc_globs", function() {
    return matches.filter(function(file) { return matchers.some(function(matcher) { return matcher.test(file); }); });
  }).sort();
}

function readDecisionImportDoc(repo: string, repoRelative: string): ImportDocResult {
  var read: { bytes: Buffer; size: number };
  try {
    read = readAllowedPrefix(join(repo, repoRelative), 100 * 1024);
  } catch (error) {
    return { content: null, reason: "could not read document: " + (error as Error).message, truncated: false };
  }
  var fileSize = read.size;
  var size = read.bytes.length;
  try {
    var content = read.bytes;
    if (content.indexOf(0) !== -1) return { content: null, reason: "binary document contains NUL bytes", truncated: fileSize > size };
    var maxTrim = fileSize > size ? Math.min(3, content.length) : 0;
    for (var trim = 0; trim <= maxTrim; trim += 1) {
      try {
        return {
          content: new TextDecoder("utf-8", { fatal: true }).decode(content.subarray(0, content.length - trim)),
          reason: null,
          truncated: fileSize > size,
        };
      } catch (_error) {
        // A truncated UTF-8 code point is at most three trailing bytes beyond its lead byte.
      }
    }
    return { content: null, reason: "document is not valid UTF-8", truncated: fileSize > size };
  } catch (error) {
    return { content: null, reason: "could not read document: " + (error as Error).message, truncated: fileSize > size };
  }
}

// The git directory for repo, found and checked here so that git does no search of
// its own: it may not climb above the allowed folders or be led out of them.
function allowedGitDir(repo: string): string {
  var directory = repo;
  for (;;) {
    var dotGit = join(directory, ".git");
    if (allowedEntry(dotGit)) return checkGitDir(dotGit);
    if (allowedEntry(join(directory, "HEAD")) && allowedEntry(join(directory, "objects"))) return checkGitDir(directory);
    var parent = dirname(directory);
    if (parent === directory) throw new Error("no git repository here");
    try { allowedPath(parent); } catch (_error) { throw new Error("no git repository inside the allowed folders; a repository in a parent folder is not used; add the repository's top folder to RAVEN_ALLOWED_DIRS (or to \"Folders Raven may open\")"); }
    directory = parent;
  }
}

function checkGitDir(dotGit: string): string {
  var gitDir = allowedPath(dotGit);
  var linkedWorktree = false;
  if (statAllowed(gitDir).isFile()) {
    var pointer = /^gitdir: (.+)/.exec(readAllowedFile(gitDir, 4096).toString("utf8"));
    if (!pointer) throw new Error(dotGit + " is not a git pointer file");
    var target = resolve(dirname(gitDir), pointer[1].trim());
    // A linked worktree keeps its git directory in the main repository. It is
    // accepted only when that directory points back to this very file.
    linkedWorktree = gitWorktreePointsBack(target, gitDir);
    gitDir = linkedWorktree ? target : allowedPath(target);
  }
  if (!linkedWorktree) {
    // Both of these send git to another directory.
    for (var name of ["commondir", join("objects", "info", "alternates")]) {
      var redirect = join(gitDir, name);
      if (!allowedEntry(redirect)) continue;
      var base = name === "commondir" ? gitDir : join(gitDir, "objects");
      for (var line of readAllowedFile(redirect, 4096).toString("utf8").split("\n")) {
        if (line.trim()) allowedPath(resolve(base, line.trim()));
      }
    }
  }
  return gitDir;
}

function execGitImport(gitDir: string, args: string[]): Promise<{ error: Error | null; stdout: string }> {
  var env = { ...process.env };
  for (var name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete env[name];
  return new Promise(function(resolveResult) {
    execFile(
      "git",
      ["--git-dir=" + gitDir].concat(args),
      { timeout: 10000, maxBuffer: 10 * 1024 * 1024, encoding: "utf8", env: env },
      function(error, stdout) {
        resolveResult({ error: error, stdout: stdout || "" });
      }
    );
  });
}

async function gitDecisionImportItems(repoPath: string, maxCommits: number): Promise<ImportGitResult> {
  var repo: string;
  try {
    repo = allowedGitDir(repoPath);
  } catch (error) {
    return { items: [], note: "Git history unavailable; continuing with decision documents only (" + (error as Error).message + ").", malformed: 0 };
  }
  var revList = await execGitImport(repo, ["rev-list", "--max-count=" + maxCommits, "HEAD"]);
  if (revList.error !== null) {
    return { items: [], note: "Git history unavailable; continuing with decision documents only (" + revList.error.message + ").", malformed: 0 };
  }
  var importedHashes = new Set(revList.stdout.trim().split(/\r?\n/).filter(function(hash) { return /^[0-9a-f]{40}$/.test(hash); }));
  var log = await execGitImport(repo, ["log", "--no-color", "-n" + maxCommits, "--pretty=format:%H%x1f%aI%x1f%s%x1f%b%x1e"]);
  if (log.error !== null) {
    return { items: [], note: "Git history unavailable; continuing with decision documents only (" + log.error.message + ").", malformed: 0 };
  }
  var items: ImportMaterialItem[] = [];
  var malformed = 0;
  for (var rawRecord of log.stdout.split("\x1e")) {
    var record = rawRecord.trim();
    if (record.length === 0) continue;
    var fields = record.split("\x1f");
    var hash = fields[0] || "";
    if (fields.length !== 4 || !/^[0-9a-f]{40}$/.test(hash) || !importedHashes.has(hash)) {
      malformed += 1;
      continue;
    }
    var date = fields[1];
    var subject = fields[2];
    var body = fields[3].trim();
    items.push({
      ref: hash,
      text: "commit " + hash + " (" + date + "): " + subject + (body.length > 0 ? "\n" + body : ""),
    });
  }
  return { items: items, note: null, malformed: malformed };
}

function chunkImportItems(items: ImportMaterialItem[], maxChunkChars: number): string[] {
  var chunks: string[] = [];
  var current = "";
  for (var item of items) {
    if (item.text.length > maxChunkChars) {
      if (current.length > 0) {
        chunks.push(current);
        current = "";
      }
      var estimatedTotal = Math.max(2, Math.ceil(item.text.length / Math.max(1, maxChunkChars - 32)));
      var labelLength = ("[continuation " + estimatedTotal + "/" + estimatedTotal + "]\n").length;
      var payloadSize = Math.max(1, maxChunkChars - labelLength);
      var total = Math.ceil(item.text.length / payloadSize);
      labelLength = ("[continuation " + total + "/" + total + "]\n").length;
      payloadSize = Math.max(1, maxChunkChars - labelLength);
      total = Math.ceil(item.text.length / payloadSize);
      for (var continuation = 0; continuation < total; continuation += 1) {
        var label = "[continuation " + (continuation + 1) + "/" + total + "]\n";
        chunks.push(label + item.text.slice(continuation * payloadSize, (continuation + 1) * payloadSize));
      }
      continue;
    }
    var joined = current.length === 0 ? item.text : current + "\n\n" + item.text;
    if (current.length > 0 && joined.length > maxChunkChars) {
      chunks.push(current);
      current = item.text;
    } else {
      current = joined;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function validatedImportedSourceRef(source: SourceNode, sourceRef: string | null): { accepted: string | null; reason: string | null } {
  if (sourceRef === null) return { accepted: null, reason: null };
  if (source.kind === "git-history") {
    var hashes = source.commit_hashes || [];
    var normalized = sourceRef.toLowerCase();
    var matches = /^[0-9a-f]{1,40}$/.test(normalized)
      ? hashes.filter(function(hash) { return hash.startsWith(normalized); })
      : [];
    if (matches.length === 1) return { accepted: matches[0], reason: null };
    return { accepted: null, reason: matches.length > 1 ? "source_ref is an ambiguous imported commit prefix" : "source_ref is not an imported commit hash" };
  }
  if (source.kind === "doc") {
    var validDocRef = new RegExp("^" + escapeRegExp(source.ref) + "(?:#L[0-9]+|#[^\\r\\n]+)?$");
    if (validDocRef.test(sourceRef)) return { accepted: sourceRef, reason: null };
    return { accepted: null, reason: "source_ref does not match imported document " + source.ref };
  }
  if (source.kind === "figma-comments") {
    var figmaCommentRefMatch = new RegExp("^" + escapeRegExp(source.ref) + "#Thread ([1-9][0-9]*)$").exec(sourceRef);
    if (figmaCommentRefMatch !== null) {
      var threadNumber = parseInt(figmaCommentRefMatch[1], 10);
      if (typeof source.thread_count !== "number" || threadNumber <= source.thread_count) return { accepted: sourceRef, reason: null };
      return { accepted: null, reason: "source_ref names Thread " + threadNumber + " but " + source.ref + " has only " + source.thread_count + " thread(s)" };
    }
    return { accepted: null, reason: "source_ref does not match imported Figma comment archive " + source.ref };
  }
  return { accepted: sourceRef, reason: null };
}

function numberedDocMaterial(repoRelative: string, content: string): string {
  return "document " + repoRelative + "\n" + content.split(/\r?\n/).map(function(line, index) {
    return "L" + (index + 1) + ": " + line;
  }).join("\n");
}

// The 71 gated tools are NOT served on a shared remote server (buildServer({remote:true})).
// They are the ones that are stateful/local (per-user ~/.raven files, or the
// create_generation_job subprocess), reach the filesystem/network, have an
// external side effect, or are pending a remote-safety pass — DESIGN.md,
// review, grab-bridge, design-system diff, pattern-library and local-audit
// tools among them. Everything else (45 stateless tools, including the 5
// guarded browser URL audits added in Phase 3) is remote-safe, from 114 local
// tools. The per-category split that used to sit here decayed silently against
// several releases and summed to 63 against a stated 64, so only the totals —
// which the count-asserting suites actually enforce — are claimed here.
// Traced to docs/remote-mcp-scope.md §2; asserted at build time.
function readSource(path: string): string {
  return readAllowedFile(path, MAX_SOURCE_BYTES).toString("utf8");
}

function readAllowedSourceConfig(projectDir: string) {
  // The folder itself first, so a refusal suggests it and not its .raven folder.
  allowedPath(projectDir);
  return readSourceConfig(projectDir, readSource);
}

function resolveDesignSystemPath(projectDir?: string, designFilePath?: string): string {
  if (!designFilePath && !projectDir) throw new Error("Provide project_dir or design_file_path");
  if (!designFilePath) allowedPath(projectDir!);
  var path = designFilePath ? resolve(designFilePath) : resolve(projectDir!, readAllowedSourceConfig(projectDir!).source.path);
  allowedFile(path, MAX_SOURCE_BYTES);
  return path;
}

const REMOTE_GATED_TOOLS = new Set<string>([
  // design-system diff (4): all four resolve a local project dir / DESIGN.md
  // path, so they are meaningless on the hosted endpoint. Gating them here is
  // also what keeps the anonymous set frozen at the golden 45.
  "configure_design_system_source", "inventory_design_system",
  "diff_design_system", "list_design_system_components",
  // stateful / local (39)
  "create_taste_profile", "get_taste_profile", "list_taste_profiles",
  "get_taste_interview", "bind_taste_surface", "record_taste_decision",
  "list_taste_decisions", "generate_taste_portrait", "generate_mood_board", "create_motion_playground", "open_motion_playground", "get_motion_sends", "suggest_motion", "label_finding", "audit_taste",
  "delete_taste_data",
  "create_brand_profile", "get_brand_profile", "list_brand_profiles",
  "register_creative_asset", "create_character_profile", "create_generation_job",
  "get_generation_job", "list_generation_jobs", "plan_creative_campaign", "raven_reflect",
  "decision_add", "decision_evidence", "decision_get", "decision_list", "decision_draft", "decision_commit",
  "decision_supersede", "decision_contest", "decision_scope", "decision_history",
  "ingest_transcript", "ingest_transcript_results",
  "gap_scan",
  // filesystem/network/side-effect capability tools (6) — read caller-supplied
  // local paths (readFileSync), fetch caller-supplied URLs (SSRF), or trigger an
  // external side effect. A no-auth remote endpoint must not expose a file-read
  // oracle, an outbound-request proxy, or an unauthenticated action, so these are
  // gated off entirely in remote mode. (audit_contract → readFileSync(file_paths);
  // audit_asset_integrity → readFileSync(image_paths); audit_device_frame →
  // readFileSync(frame paths); audit_api_contract → fetch(endpoint_url);
  // raven_register → POSTs caller-controlled email/name to the welcome endpoint,
  // which sends mail + subscribes via Resend with no rate limit/CAPTCHA/auth — a
  // no-auth spam/abuse amplifier if left remote-exposed.)
  "audit_contract", "audit_asset_integrity", "audit_device_frame", "audit_api_contract", "decision_import",
  "raven_register",
  // Talon detector engine (P1, parity-roadmap Gap 1) — talon_scan takes the
  // same url → capturePage() fetch surface as audit_api_contract; gate both
  // it and talon_rules off remote entirely for now to keep the frozen
  // anonymous 45-tool golden hash unchanged. Revisit if/when Talon gets its
  // own remote-safety pass (URL-guard like audit_page, or an authed lane).
  "talon_scan", "talon_rules",
  // Design gauntlet — takes TWO caller-supplied URLs and drives a real browser
  // against each (same class of fetch surface as talon_scan/audit_url); gated
  // off remote to keep the frozen anonymous 45-tool golden hash unchanged.
  "design_gauntlet",
  // DESIGN.md, design review, and grab bridge stateful tools.
  "read_design_md", "init_design_md", "update_design_md",
  "start_grab_session", "get_grabbed_elements", "stop_grab_session",
  "get_page_template", "set_template_slot", "list_templates",
  "get_grab_layers", "move_grab_layer", "get_grab_operation",
  "review_diff", "polish_diff",
  // Pattern library. All three read or write ~/.raven/references, which is
  // per-machine state with no hosted equivalent yet — same reason the grab
  // bridge tools above are gated, and it keeps the frozen anonymous 45 intact.
  "capture_reference", "search_references", "map_reference_to_tokens", "forget_references",
  // Local orchestration over existing tool handlers; excluded to preserve the
  // frozen anonymous 45-tool surface and hash.
  "audit"
]);

// Structured-output tools consumed by CI must stay byte-deterministic.
const DIGEST_EXEMPT_TOOLS = new Set<string>(["review_diff", "polish_diff"]);

// Taste tools served to AUTHENTICATED remote users when a per-user store is
// injected into buildServer (P4.2+: api/mcp-user.js passes a
// RedisTasteStore(sub) per request). Gating is store-PRESENCE-based: the
// anonymous endpoint never injects a store, so its 45-tool surface is
// unchanged by construction. P4.2 un-gated the profile trio; P4.3 un-gates
// the remaining 7 taste tools. Remote-safety deltas for the 7 (all runtime
// branches on the authed path — schemas/descriptions shared with stdio stay
// byte-identical): generate_taste_portrait returns HTML inline (no fs);
// bind_taste_surface refuses local .png reference paths and public-URL-guards
// reference captures; audit_taste's url mode gets the Phase-3 public-URL
// guard via REMOTE_URL_GUARDED_TOOLS.
const AUTHED_USER_TASTE_TOOLS = new Set<string>([
  "create_taste_profile", "get_taste_profile", "list_taste_profiles",
  "get_taste_interview", "bind_taste_surface", "record_taste_decision",
  "list_taste_decisions", "generate_taste_portrait", "label_finding", "audit_taste",
  "delete_taste_data"
]);

// Local Raven only: suggest_motion is not on the remote endpoints, whose instructions stay pinned.
const LOCAL_MOTION_INSTRUCTIONS =
  "\n\nMOTION — once a project is bound and its pages exist, offer suggest_motion when the person asks about motion, polish, or making a page feel alive, or after the first full page is built. It finds the places where motion would help, builds a playground for each from the page's own content, and writes a map of the page. Ask before running it unprompted, and never add motion against a design_notes.motion of none or instant.";

const AUTHED_USER_TASTE_STARTUP_INSTRUCTIONS =
  "\n\nAUTHENTICATED STARTUP: this remote endpoint is connected to a per-user taste store. At project kickoff or the first real design/copy/UI work for a project, call get_taste_interview for the connected user's taste profile and project name before choosing direction. Ask the returned questions, then persist the user's answers with bind_taste_surface before generating design work. If the profile name is not known yet, call list_taste_profiles first.";

const AUTHED_USER_TASTE_INTERVIEW_DESCRIPTION_SUFFIX =
  " AUTHENTICATED STARTUP: on the remote authed endpoint, use this as the first taste step for the connected user's per-user store at project kickoff; if you do not know the profile name, call list_taste_profiles first, then call get_taste_interview with that profile and project name before design/copy/UI decisions.";

// Tools KEPT in remote mode for their safe pasted-content path, but whose `url`
// argument reaches the local filesystem / network via headless capture (incl.
// file:// → server-file oracle). In remote mode we reject the capture param so the
// safe path (html / nodes snapshot) stays available with no local-surface exposure.
// Browser url-capture for the 5 Phase-3 tools gets the public-URL guard below.
// Do NOT lift the audit_page/audit_typography url guards here; those tools are
// outside Phase 3's declared 5-tool browser scope.
//
// Also here: tools that accept a `project`/`profile`/`brand_profile_id` param
// which resolves LOCAL per-machine store state (taste bindings / creative
// records under ~/.raven). Per-user state on the hosted endpoint is a later
// phase, so on the no-auth remote we reject those params with an explicit
// message rather than silently returning an uncalibrated result that looks
// calibrated-attempted. The store-layer latch (isRemoteRuntime) is the actual
// security invariant that makes this arg-guard non-load-bearing; this layer is
// honest API UX on top of it. The stateless audit runs when the param is omitted.
//
// Also here: evaluate_design's before/after screenshot params. Both flow into
// diffScreenshots, which base64-decodes two PNGs and runs a per-pixel loop with
// NO byte or dimension cap — an unbounded compute/memory sink on a no-auth
// endpoint. Unlike the store guards, there is NO deeper latch behind this one, so
// this arg-guard IS the only defense and must reject before the handler runs (the
// wrapper below returns isError pre-handler). evaluate_design's description-based
// principle-matching path is CPU-bounded and stays available when the screenshots
// are omitted. A cap in diffScreenshots would also change the stdio path, so we
// scope the block to remote via the guard rather than touch shared decode code.
//
// Also here, and for a DIFFERENT reason than every other entry: audit_url. Nothing
// about it is unsafe -- it is simply too slow to finish. 95s at its cheapest
// configuration and past 120s at its defaults is longer than any hosted MCP client
// waits, so on the endpoint it produced timeouts rather than results, which is the
// "did not produce correct results" half of OpenAI's 2026-08-19 rejection. `url` is
// REQUIRED by its schema, so guarding that one param turns it into a tool that is
// still REGISTERED (the anonymous 45-name surface is frozen) and always DECLINES,
// with the two working routes named in the refusal. A decline in 200ms is a true
// answer; a timeout at 120s is not an answer at all.
const REMOTE_ARG_GUARDS: { [tool: string]: { params: string[]; message: string } } = {
  audit_url: { params: ["url"], message: "audit_url is disabled on the hosted (remote) endpoint: one run drives a real browser through every requested viewport and theme, and was MEASURED at 95s in its cheapest single-viewport single-theme configuration and past 120s with defaults, which exceeds the per-call budget of the hosted clients that call it. Run it locally instead (npx raven-mcp) where there is no request deadline, or pass the page HTML to audit_page here for a static grade." },
  audit_page: { params: ["url"], message: "audit_page url-capture is disabled on the hosted (remote) endpoint. Pass the page HTML via the 'html' argument instead." },
  score_page: { params: ["url"], message: "score_page url-capture is disabled on the hosted (remote) endpoint. Pass the page HTML via the 'html' argument instead." },
  audit_typography: { params: ["url"], message: "audit_typography url-capture is disabled on the hosted (remote) endpoint. Pass a 'nodes' snapshot instead of 'url'." },
  audit_swiftui: { params: ["project", "profile"], message: "Taste-profile bindings are not available on the hosted (remote) endpoint (per-user state is a later phase). Omit 'project'/'profile' to run the stateless SwiftUI audit." },
  audit_rn: { params: ["project", "profile"], message: "Taste-profile bindings are not available on the hosted (remote) endpoint (per-user state is a later phase). Omit 'project'/'profile' to run the stateless React Native audit." },
  audit_screen: { params: ["project", "profile"], message: "Taste-profile bindings are not available on the hosted (remote) endpoint (per-user state is a later phase). Omit 'project'/'profile' to run the stateless screen audit." },
  audit_ios_screen: { params: ["project", "profile"], message: "Taste-profile bindings are not available on the hosted (remote) endpoint (per-user state is a later phase). Omit 'project'/'profile' to run the stateless iOS screen audit." },
  score_creative: { params: ["brand_profile_id"], message: "Local brand profiles are not available on the hosted (remote) endpoint (per-user state is a later phase). Omit 'brand_profile_id' to score the pasted creative statelessly." },
  evaluate_design: { params: ["before_screenshot", "after_screenshot"], message: "Screenshot pixel-diff is disabled on the hosted (remote) endpoint (unbounded image decode). Omit 'before_screenshot'/'after_screenshot' and pass a 'description' to evaluate the design against UX principles statelessly." }
};

const REMOTE_URL_GUARDED_TOOLS: { [tool: string]: string } = {
  // UNREACHABLE on the hosted endpoint as of the audit_url arg-guard above, which
  // runs first in the same wrapper and refuses every remote call. Kept as
  // belt-and-braces so lifting that guard cannot silently reopen the private-URL
  // path, and stated rather than left for a reader to discover: no input reaches
  // this entry today. It is not dead on stdio -- the guard only runs when remote.
  audit_url: "url",
  audit_contrast: "url",
  audit_tap_targets: "url",
  audit_responsive_visibility: "url",
  audit_video_playback: "url",
  // P4.3: audit_taste is only REACHABLE remotely on the authed store-injected
  // path; when it is, its url-capture mode gets the same public-URL guard as
  // the Phase-3 browser tools. No-op for stdio (guard runs only when remote).
  audit_taste: "url"
};

// Which tools accept a caller-supplied interaction list that DRIVES a real browser
// against a third-party page. A CLICK can submit a form, place an order, or delete a
// record on a host the caller does not own, which is a blast radius worth refusing on
// an endpoint anyone can call anonymously — so this guard stays, and it refuses only
// the click, since hover and focus are what the hover white-wash detection the tool
// exists for is built on.
//
// What this guard is NOT is an annotation fix, and reading it as one was the defect.
// The first version of this comment said every tool here is published readOnlyHint:true
// and idempotentHint:true and that refusing the click "makes the annotation true BY
// CONSTRUCTION". It does not: Playwright hover and focus dispatch real events, so the
// page runs its own mouseenter/focus handlers (src/capture.ts:499) and those can mutate
// state on the remote host too. The annotation is fixed where an annotation belongs —
// toolFiresCallerInteractions() publishes audit_url as neither read-only nor idempotent
// — and this guard is a separate, narrower safety decision. Both come out of OpenAI's
// 2026-08-19 rejection (see conversations/2026-08-19-openai-rejection.md); only the
// second one answers its "annotations do not appear to match the tool's behavior" half.
// Local stdio is UNCHANGED: a local caller drives their own pages deliberately.
//
// AS OF THE audit_url ARG-GUARD ABOVE THIS GUARD HAS NO REACHABLE TRIGGER on the
// hosted endpoint: the arg guard runs first in the same wrapper and refuses every
// remote call before an interaction list is ever inspected. It stays as
// belt-and-braces for the day that guard is lifted, and this paragraph exists
// because a clause with no reachable trigger must SAY SO rather than read as a
// live defence. Nothing asserts the click refusal on the hosted build any more,
// for the same reason: no test can construct an input that reaches it.
const REMOTE_NO_CLICK_TOOLS: { [tool: string]: string } = {
  audit_url: "interactions"
};

// An EMPTY or BLANK input is never a clean bill of health. A schema can only
// say a field is present; it cannot say there is anything IN it, and every
// tool below computes its grade from a denominator that is zero when the
// input is empty — which is what manufactured 100/A on an empty snapshot,
// 77/C on empty markup and 70/C on empty creative. Refusing is the only
// answer that is not an affirmative false claim about work nobody did. This
// is the "test cases did not produce correct results" half of OpenAI's
// 2026-08-19 rejection (see conversations/2026-08-19-openai-rejection.md).
// Whitespace counts as empty: {source:"   \n  "} was MEASURED at 100/A.
function refuseEmptyInput(error: string, extra?: { [k: string]: any }) {
  return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: error, ...(extra || {}) }, null, 2) }] };
}
function isBlankString(v: any) {
  return typeof v !== "string" || v.trim().length === 0;
}

// MCP annotations are injected at the shared registration boundary below.
// Classifications come from each handler and its called helpers, not name prefixes.
const TOOL_ACCESS: Record<string, "readOnly" | "destructive"> = {
  configure_design_system_source: "destructive",
  inventory_design_system: "readOnly",
  diff_design_system: "readOnly",
  list_design_system_components: "readOnly",
  get_principles: "readOnly",
  get_pattern: "readOnly",
  get_business_strategy: "readOnly",
  evaluate_design: "readOnly",
  search_knowledge: "readOnly",
  get_checklist: "readOnly",
  get_d4d_framework: "readOnly",
  list_design_systems: "readOnly",
  get_design_system: "readOnly",
  read_design_md: "readOnly",
  review_diff: "readOnly",
  polish_diff: "readOnly",
  init_design_md: "destructive",
  update_design_md: "destructive",
  start_grab_session: "destructive",
  get_grabbed_elements: "destructive",
  stop_grab_session: "destructive",
  get_page_template: "readOnly",
  set_template_slot: "destructive",
  list_templates: "readOnly",
  get_grab_layers: "readOnly",
  move_grab_layer: "destructive",
  get_grab_operation: "destructive",
  compose_system: "readOnly",
  audit_page: "readOnly",
  score_page: "readOnly",
  audit_asset_integrity: "readOnly",
  audit_device_frame: "readOnly",
  audit_contract: "readOnly",
  audit_api_contract: "readOnly",
  audit_parity: "readOnly",
  audit_ios_a11y: "readOnly",
  audit_responsive_visibility: "readOnly",
  audit_contrast: "readOnly",
  suggest_contrast_fix: "readOnly",
  audit_url: "readOnly",
  audit_content: "readOnly",
  audit_typography: "readOnly",
  audit_tap_targets: "readOnly",
  get_brand_system: "readOnly",
  generate_design_system: "readOnly",
  audit_layout: "readOnly",
  audit_swiftui: "readOnly",
  audit_screen: "readOnly",
  audit_ios_screen: "readOnly",
  audit_ios_privacy: "readOnly",
  audit_rn: "readOnly",
  list_content_systems: "readOnly",
  get_content_system: "readOnly",
  get_content_principles: "readOnly",
  get_content_pattern: "readOnly",
  get_research_method: "readOnly",
  get_metrics_framework: "readOnly",
  get_service_pattern: "readOnly",
  get_service_standard: "readOnly",
  generate_service_blueprint: "readOnly",
  get_brand_principles: "readOnly",
  get_brand_trends: "readOnly",
  list_creative_models: "readOnly",
  list_creative_presets: "readOnly",
  create_brand_profile: "destructive",
  get_brand_profile: "readOnly",
  list_brand_profiles: "readOnly",
  register_creative_asset: "destructive",
  create_character_profile: "destructive",
  create_generation_job: "destructive",
  get_generation_job: "readOnly",
  list_generation_jobs: "readOnly",
  plan_creative_campaign: "destructive",
  score_creative: "readOnly",
  audit_consistency: "readOnly",
  raven_reflect: "readOnly",
  raven_register: "destructive",
  audit_video_playback: "readOnly",
  decision_add: "destructive",
  decision_evidence: "destructive",
  decision_draft: "destructive",
  decision_commit: "destructive",
  decision_supersede: "destructive",
  decision_contest: "destructive",
  decision_scope: "destructive",
  decision_history: "readOnly",
  decision_get: "destructive",
  decision_list: "destructive",
  gap_scan: "readOnly",
  decision_import: "destructive",
  ingest_transcript: "destructive",
  ingest_transcript_results: "destructive",
  create_taste_profile: "destructive",
  get_taste_profile: "readOnly",
  get_taste_interview: "readOnly",
  bind_taste_surface: "destructive",
  record_taste_decision: "destructive",
  // Authed-remote only (P4.5): erases a user's whole taste namespace in Redis.
  delete_taste_data: "destructive",
  list_taste_decisions: "readOnly",
  generate_taste_portrait: "destructive",
  generate_mood_board: "destructive",
  create_motion_playground: "destructive",
  // Starts the local motion session server and registers a file with it.
  open_motion_playground: "destructive",
  // Drains the motion send queue.
  get_motion_sends: "destructive",
  // Captures a page and writes playgrounds and a map under the taste home.
  suggest_motion: "destructive",
  list_taste_profiles: "readOnly",
  label_finding: "destructive",
  audit_taste: "readOnly",
  talon_scan: "readOnly",
  talon_rules: "readOnly",
  // Measures two live pages and compares them; writes nothing anywhere.
  design_gauntlet: "readOnly",
  // Pattern library. capture_reference writes a record under ~/.raven/references;
  // the other two only read. None of them fetches the captured URL — it is stored
  // for provenance — so none is open-world.
  capture_reference: "destructive",
  forget_references: "destructive",
  search_references: "readOnly",
  map_reference_to_tokens: "readOnly",
  audit: "readOnly"
};

function toolTitle(toolName: string): string {
  var terms: Record<string, string> = {
    api: "API",
    d4d: "D4D",
    ios: "iOS",
    rn: "React Native",
    url: "URL",
    a11y: "Accessibility"
  };
  return toolName.replace("design_md", "DESIGN.md").split("_").map(function (word) {
    return terms[word] || word.charAt(0).toUpperCase() + word.slice(1);
  }).join(" ");
}

// openWorldHint defaults to TRUE in the MCP spec, so the interesting statement is
// the explicit `false` on every other tool: they read bundled knowledge, local
// ~/.raven state, or caller-pasted markup and never reach an unpredictable host.
// These 12 take a caller-supplied URL/endpoint and drive a real browser or fetch
// against it. `audit` is a dispatcher that fans out to this same set.
// init_design_md is deliberately absent — its fetch targets one fixed starter
// base URL, a closed set, not an open world.
//
// THIS LIST IS THE STDIO TRUTH. The hosted endpoint answers the same REACH question,
// narrowed by what the hosted wrapper actually blocks — see the derivation in
// toolAnnotations() and `remoteBlocksNetwork` below.
//
// HISTORY, because this line has now been drawn in three different places and the
// reasoning matters more than the current answer:
//
//   1. Before 2026-08-21 both surfaces published the MCP spec's REACH meaning — does
//      this tool INTERACT with an unpredictable external host — which meant the hosted
//      endpoint advertised `openWorldHint: true` on four tools it had ALREADY blocked
//      at the arg guard. That was a real claim-vs-behaviour defect and it is fixed.
//   2. On 2026-08-21 the hosted surface was switched to OpenAI's plugin-review meaning,
//      quoted from their own page: set it true "if it can write to or change publicly
//      visible internet state (for example, posting to social media, blogs, or forums;
//      sending emails, SMS, or messages to external recipients; creating public tickets
//      or issues; publishing pages; pushing code or content to public endpoints;
//      submitting forms to third parties)". Every example there is a WRITE, and Raven
//      writes nothing, so that read published `false` on all 45 anonymous tools.
//   3. REVERSED 2026-08-22 for the four tools that still RENDER a caller-supplied URL
//      on the hosted endpoint (audit_contrast, audit_tap_targets,
//      audit_responsive_visibility, audit_video_playback). The write-only reading is
//      defensible and it is not the reading a reviewer will apply: OpenAI's own
//      one-line summary of the field is whether the tool can "affect public or external
//      systems", and a tool that loads an arbitrary caller-supplied URL in a real
//      browser — firing the page's own hover and focus handlers, which then do whatever
//      they do over the network (src/capture.ts:499) — meets that sentence plainly.
//      R2 was "annotations that do not match behaviour". Publishing `false` there and
//      arguing the definition in the dossier is the same shape that drew R2 in the
//      first place, so the annotation over-declares reach instead. Over-declaring is
//      the safe direction: it can cost a client an extra confirmation prompt, where
//      under-declaring costs a rejection.
//
// The contradiction step 2 was written to remove is removed a different way and is
// still removed: `readOnlyHint: true` beside `openWorldHint: true` is only a
// contradiction under a WRITE reading of open-world. Under the REACH reading both
// surfaces now publish, they are orthogonal and both true — the tool reaches an
// unpredictable host and writes nothing to it. That is exactly what these four do.
// See conversations/2026-08-20-openai-resubmission.md and the 2026-08-22 round in
// conversations/2026-08-21-release-autonomy.md.
const TOOL_OPEN_WORLD: string[] = [
  "audit_url",
  "audit_contrast",
  "audit_tap_targets",
  "audit_responsive_visibility",
  "audit_video_playback",
  "audit_taste",
  "audit_page",
  "score_page",
  "audit_typography",
  "audit_api_contract",
  "audit",
  "design_gauntlet",
  "bind_taste_surface",
  "talon_scan"
];

// Which tools can WRITE TO or CHANGE publicly visible internet state — OpenAI's
// definition of openWorldHint, and the one the hosted endpoint answers to. It is EMPTY
// and that is the finding, not an oversight: every hosted tool fetches, renders, parses
// and measures, and not one of them posts, publishes, sends, files or submits anything
// anywhere. A reader who believes a Raven tool writes to the public internet should add
// it here rather than reason about the constant below — the list exists so the claim has
// somewhere to live and so a future write-capable tool is a one-line edit at the point
// where it is introduced.
//
// Do NOT collapse this to `false` because the array is empty today. The array is the
// RULE; false is only its current answer, and a rule that reads as a constant is exactly
// what nobody can audit later.
const TOOL_WRITES_PUBLIC_STATE: string[] = [];

// True when the hosted endpoint blocks this tool's only route to the open web.
// Reads the guard table itself, so it cannot disagree with what the wrapper enforces.
function remoteBlocksNetwork(toolName: string): boolean {
  var guard = REMOTE_ARG_GUARDS[toolName];
  return !!guard && guard.params.indexOf("url") !== -1;
}

// Which of the 39 destructive tools are IDEMPOTENT — calling twice with identical
// arguments leaves the same end state as calling once. The map is explicit and its
// DEFAULT IS FALSE: under-claiming idempotency costs a client one retry it chose not
// to make, while over-claiming is precisely the annotation-does-not-match-behaviour
// finding this file now exists to prevent. A tool minting a fresh id, appending to a
// log, draining a queue, or applying a RELATIVE change is not idempotent; one that
// writes a value the caller supplied, or removes something by name, is.
// None of these 40 is on the anonymous 45 — every one is in REMOTE_GATED_TOOLS — so
// this table describes the stdio surface only.
const TOOL_IDEMPOTENT: { [tool: string]: boolean } = {
  configure_design_system_source: true,   // writes the config the caller passed
  init_design_md: true,
  update_design_md: true,
  stop_grab_session: true,                // stopping a stopped session is stopped
  set_template_slot: true,                // sets slots TO the given values
  create_brand_profile: false,            // writeCreativeRecord rewrites updated_at on EVERY call, so a repeat differs
  raven_register: false,                  // each call POSTs REGISTER_API - a repeat sends a SECOND welcome email
  decision_commit: true,                  // updateNode to one fixed committed state
  decision_get: false,                    // a read, but recordConsultation APPENDS a consultations.jsonl line per call
  decision_list: false,                   // ditto - appends its own consultation trace on every call
  bind_taste_surface: false,              // persists a FRESH bound_at timestamp on every bind (src/taste.ts)
  delete_taste_data: true,                // deleting twice is deleted
  forget_references: true,                // ditto
  start_grab_session: false,              // mints a session
  get_grabbed_elements: false,            // DRAINS the queue — second call differs
  move_grab_layer: false,                 // relative move
  get_grab_operation: false,              // mark/batch mutate as they read
  register_creative_asset: false,
  create_character_profile: false,
  create_generation_job: false,
  plan_creative_campaign: false,          // creates jobs per call
  decision_add: false,
  decision_evidence: false,
  decision_draft: false,
  decision_supersede: false,              // addEdge mints an id from Date.now + random
  decision_contest: false,
  decision_scope: false,                  // ditto
  decision_import: false,
  ingest_transcript: false,
  ingest_transcript_results: false,
  create_taste_profile: false,
  record_taste_decision: false,           // appends a decision
  generate_taste_portrait: false,
  generate_mood_board: false,
  create_motion_playground: false,         // each call mints a fresh playground id unless output_path is given
  open_motion_playground: false,           // each call mints a fresh playground id and url
  get_motion_sends: false,                 // DRAINS the queue — second call differs
  suggest_motion: false,                   // captures the live page and mints fresh playground ids
  label_finding: false,                   // appends a label
  capture_reference: false                // each capture mints a fresh ref_id
};

// A tool that fires CALLER-SUPPLIED interactions at a live third-party URL is not
// read-only and is not idempotent, whatever the rest of its behaviour looks like.
// Playwright's hover and focus dispatch real events, so a page's own mouseenter /
// focus handlers run — and those handlers can submit a same-origin request, call
// .click() themselves, or otherwise mutate state on a host the caller does not own
// (src/capture.ts:499 is where they execute). Refusing the literal `click` event on
// the hosted endpoint narrows the blast radius; it does not make the remaining two
// events side-effect-free, so publishing readOnlyHint:true was an annotation that
// did not match behaviour - the exact half of OpenAI's 2026-08-19 rejection this
// remediation is for. The hints are the honest ones now: NOT read-only, NOT
// idempotent (firing an interaction twice need not land the same state), and NOT
// destructive, because nothing here is destructive BY DESIGN - the side effect
// belongs to the third-party page, not to the tool.
//
// The boundary is deliberately the caller-supplied INTERACTION LIST and not "renders
// a URL". audit_contrast, audit_tap_targets, audit_responsive_visibility and
// audit_video_playback navigate and read; a plain navigation is what a browser does
// when anyone visits a page, and treating that as a write would make every fetching
// tool non-read-only. Synthesising user events at a selector the caller chose is a
// different act.
//
// That boundary has a SECOND EDGE and it is stated here because a reviewer will find
// it: these tools are not passive readers of whatever the page happened to render.
// `scroll_settle` drives the document to the bottom, and audit_video_playback's probe
// calls video.play() on every <video> it locates (src/capture.ts:1954). Both fire the
// page's own handlers - IntersectionObserver reveals, lazy loads, autoplay analytics,
// a view counter - so "it only reads" is not literally true of them either.
//
// They are read-only anyway, and the reason is CALLER CONTROL, which is the unit an
// annotation is denominated in: it answers what a CALLER can make the tool do. A
// caller aims a hover at any selector on any page - unbounded, caller-chosen, and
// whatever that page's handler then does is reach the caller bought. Nobody can aim
// scroll_settle or the video probe. They are fixed internal steps of rendering, byte
// for byte the same on every call, and a page reacting to being rendered is that
// page's own behaviour on any visit. Widening the line to cover them makes every tool
// that opens a browser non-read-only, which over-claims in exactly the direction
// OpenAI's own examples (post, send, publish, push, submit) rule out.
//
// It is per SURFACE for the same reason toolAnnotations takes `remote` at all:
// audit_page accepts an interaction list too, but its interactions run only inside
// the `url` branch (src/index.ts:4136) and the hosted build REJECTS `url` outright,
// so remotely it cannot reach a browser at all while locally it can click.
//
// BOTH members are now derived from the SAME guard table, because both reach a
// browser only through a `url` the hosted endpoint refuses. audit_url used to be
// an unconditional true; once its url was guarded that made the endpoint publish
// readOnly:false / destructive:true / idempotent:false for a tool that can only
// decline -- the identical annotation-does-not-match-behaviour finding this whole
// remediation exists to remove, reintroduced by the fix for it. Reading the guard
// table means it cannot happen again: lift a guard and the hints follow it in the
// same edit.
function toolFiresCallerInteractions(toolName: string, remote: boolean): boolean {
  if (toolName !== "audit_url" && toolName !== "audit_page") return false;
  return !(remote && remoteBlocksNetwork(toolName));
}

// All FOUR hints are stated explicitly rather than left to their spec defaults.
// The MCP spec says destructiveHint and idempotentHint apply only when readOnlyHint
// is false, so omitting the inapplicable ones is legal — but a consumer that reads
// the annotations as a flat capability record (OpenAI's plugin scanner is one, and it
// asks for every hint "explicitly set to true or false, not null") sees an omission as
// unanswered rather than as the default. Every value is the honest one: a readOnly tool
// destroys nothing and repeating it changes nothing, a destructive tool is not
// read-only, and its idempotency comes from TOOL_IDEMPOTENT above.
//
// `remote` is load-bearing, not decoration: annotations are published per SURFACE and
// the hosted endpoint is a strictly smaller machine than stdio. Pass the same flag the
// registration wrapper gates on, or the endpoint advertises capabilities it refuses.
// Tools classified readOnly whose ONLY write path is gated off on the hosted
// endpoint. Membership alone is not the verdict - see the derivation below.
// Keep this list to tools where the gate is enforced in the ENGINE (schema key
// omitted AND the store refuses), never merely by description.
const TOOL_LOCAL_ONLY_WRITE: string[] = [
  "generate_design_system"   // save:true -> saveUserSystem(); key absent + store throws when remote
];

function toolAnnotations(toolName: string, remote: boolean): {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
} {
  var access = TOOL_ACCESS[toolName];
  if (!access) throw new Error("Missing MCP tool classification: " + toolName);
  // Both surfaces answer the REACH question; the hosted one is that answer NARROWED by
  // what the hosted wrapper actually blocks. See the TOOL_OPEN_WORLD header for why
  // this was reversed on 2026-08-22.
  //
  // The narrowing is what keeps the annotation honest in the other direction: the
  // hosted endpoint refuses audit_url / audit_page / score_page / audit_typography at
  // the arg guard, so on that surface they can only decline and `true` would be the
  // false claim. `remoteBlocksNetwork` reads REMOTE_ARG_GUARDS itself rather than
  // restating the list, so it cannot disagree with what the wrapper enforces.
  //
  // TOOL_WRITES_PUBLIC_STATE stays in the disjunction even though it is empty: it is
  // the RULE for "writes to the public internet", and a tool added there must publish
  // open-world on the hosted surface whether or not the reach clause already catches it.
  var openWorld = remote
    ? TOOL_WRITES_PUBLIC_STATE.indexOf(toolName) !== -1
      || (TOOL_OPEN_WORLD.indexOf(toolName) !== -1 && !remoteBlocksNetwork(toolName))
    : TOOL_OPEN_WORLD.indexOf(toolName) !== -1;
  // Same gate the registration wrapper uses: !remote && !isRemoteRuntime().
  // The latch is one-way per process, so both halves are load-bearing.
  var writesLocally = TOOL_LOCAL_ONLY_WRITE.indexOf(toolName) !== -1
    && !remote && !isRemoteRuntime();
  return access === "destructive"
    ? {
        title: toolTitle(toolName),
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: TOOL_IDEMPOTENT[toolName] === true,
        openWorldHint: openWorld
      }
    : toolFiresCallerInteractions(toolName, remote)
    ? {
        // destructiveHint is TRUE here, and the reason is the same one that makes
        // readOnlyHint false (Sol round 5, P1-2 -- the first version published
        // `false` on the grounds that "the side effect belongs to the page, not
        // the tool", which is the exact argument already REFUSED one line up for
        // readOnlyHint). A hover or focus dispatched at a caller-named selector
        // runs the third-party page's own handler, and nothing here can know what
        // that handler does -- a focus handler that deletes a record is a
        // destructive update this tool caused. `false` is a positive claim that
        // updates are only additive, which cannot be made about arbitrary
        // third-party code; `true` is the spec's own default and the honest
        // reading of "MAY perform destructive updates".
        title: toolTitle(toolName),
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: openWorld
      }
    : {
        title: toolTitle(toolName),
        // DERIVED per surface, not written out as a second table, because two
        // copies of one rule drift. `writesLocally` is true only where the write
        // is actually reachable; on the hosted endpoint these tools genuinely are
        // read-only. destructiveHint follows readOnlyHint because the reachable
        // write is an OVERWRITE (saveUserSystem writeFileSync's an existing id),
        // which is a destructive update. idempotentHint stays true either way:
        // the same arguments write the same bytes, so the end state repeats.
        readOnlyHint: !writesLocally,
        destructiveHint: writesLocally,
        idempotentHint: true,
        openWorldHint: openWorld
      };
}

// buildServer() returns a FRESH McpServer with all 115 local tools + the usage-log/
// update-banner wrapper registered. A new instance is required per transport
// connection (SDK #961: one McpServer connects to exactly one transport, ever).
// The stdio entry calls this once; a future HTTP entry calls it per request.
// NOTE: importing this module does NOT start a server — only calling buildServer()
// registers the tools, and only main() (guarded to direct-run) connects stdio.
export function buildServer(opts?: { remote?: boolean; tasteStore?: TasteStore }): McpServer {
// remote = serve only the 45 stateless remote-safe tools (gate off the 71 gated tools
// as appropriate; authenticated stores selectively restore taste tools). evaluate_design
// stays but its screenshot pixel-diff is arg-guarded off).
// Defaults from RAVEN_REMOTE env so a serverless entry can set it
// without threading opts. stdio callers pass nothing → remote=false → all 115.
var remote: boolean = (opts && typeof opts.remote === "boolean")
  ? opts.remote
  : (process.env.RAVEN_REMOTE === "1" || process.env.RAVEN_REMOTE === "true");
// Latch the process as remote at the store-access choke point. One-way: stdio
// (remote=false) never sets it, so the local store stays reachable and the
// stdio wire contract is byte-for-byte unchanged; the hosted endpoint sets it
// once (idempotent under Fluid-Compute instance reuse) and every ~/.raven read/
// write below fails closed regardless of which tool or param reached it.
if (remote) setRemoteRuntime();
// A caller-injected store (the authed endpoint's per-user RedisTasteStore)
// un-gates the authed taste subset below. The anonymous endpoint and stdio
// never inject one, so their tool surfaces are unchanged by construction.
var hasUserStore: boolean = !!(opts && opts.tasteStore);
var tasteStore: TasteStore = opts && opts.tasteStore
  ? opts.tasteStore
  : remote ? new ClosedTasteStore() : new FsTasteStore();
var server = new McpServer({
  name: "raven-mcp",
  version: PKG_VERSION
}, {
  instructions: "Raven is a design-intelligence server: audits (page/layout/screen/contrast/tap-targets/typography/consistency), design systems and tokens, brand/content/service-design knowledge, creative scoring, and a Taste Engine that makes a person's design judgment portable and growable.\n\nPROJECT KICKOFF — calibrate taste BEFORE the first design work. Taste is per-surface: the same person wants different rules on a monochrome portfolio than on a product site, and a different voice on each. At the START of a new project (or the first design/copy/UI work in any project), if a taste profile exists (list_taste_profiles), call get_taste_interview with the profile and a project name (mode defaults to 'kickoff', depth defaults to 'first_run'). If it returns existing_binding: null, ask the user just its 6 core `questions` conversationally — identity, customer (who it is for, what they are trying to do when they arrive, what would make them leave — stored as design_notes.customer), genesis (kickoff is when a project comes into existence: what already exists — a brand, a design system, brand assets — and what should be generated), aesthetic (how it should read here — multiple-choice options given), voice (three register examples so the user can pick by ear), and matchers (which URL hosts identify the project) — then persist with bind_taste_surface and proceed; when genesis says the user has no design system, the generation route is generate_mood_board (an approval stop — pass their own images via image_paths), then generate_design_system with save:true, then init_design_md, and an existing system is consumed via configure_design_system_source or base_system instead; offer the returned `more_questions` (typography/spacing/color/layout/motion/imagery/entrance/loading/navigation/libraries, references, per-rule overrides, the open-ended special question) as OPTIONAL deeper calibration rather than asking them all upfront, or re-run with depth:'full' if the user wants the complete interview at once. Dimension answers go in design_notes and are echoed in every audit. A cold-start project with no profile at all can start from create_taste_profile({ name, template: 'portfolio'|'saas-marketing'|'app' }) for a small sensible starter ruleset before the first interview even runs. The interview is a blocking gate: collect the user's answers before committing any design direction, palette, type choice, or name — never answer its questions yourself or start design work while it is pending. Every question carries skippable + priority (core|extended); skipping is fine but leaves that item uncalibrated. A 'references' question takes example links/screenshots and interviews what specifically the person likes about each. The interview ends with an open-ended 'special' question (textures, signature details, motifs — stored as design_notes.special) that suggests the person's choices from their other bound surfaces once it has them. From then on pass project:'<name>' on every audit_taste — bindings also auto-match by URL hostname in url mode. When the surface is a website to be built, suggest building it as a Next.js app by default; if the user prefers another stack, record it in design_notes.libraries. Do NOT wait for an audit to return a calibration_hint; that is the reactive backstop, not the intended flow.\n\nWhen a user dislikes generated/designed output on an ALREADY-calibrated project, that dissatisfaction is a calibration signal, not a dead end — re-run get_taste_interview with mode:'refine' (it re-interviews against the stored binding: what fell short, then each stored design_notes value to keep/tighten/replace, then voice, then an optional reject precedent) and re-bind with bind_taste_surface.\n\nLEARNING LOOP — whenever the user makes, approves, or corrects a taste, direction, or design decision during work (not just at interview time), record it with record_taste_decision: the project, a short dimension name, what was chosen, what was rejected, why, and whether it was user-directed, user-approved, or user-corrected (a user overriding a generated choice is the highest-signal record). Recorded decisions evolve future kickoff interviews — recurring choices return as suggested defaults on their dimension's question, and decision categories no standard question covers become NEW interview questions. Record liberally; every committed decision is calibration data.\n\nJudging work: prefer audit_taste (with the profile + project) for matters of the owner's taste, and the mechanical audits (audit_page, audit_contrast, audit_tap_targets, audit_layout) for objective quality. design_notes are ACCEPTANCE CRITERIA for any build, not mood words: audit_taste verifies each note against the rendered page (note_assessments: present/partial/missing/unverifiable, each with trait-number evidence), compares the target against the binding's captured references, and flags sparse-and-empty pages whose restraint is deletion rather than craft — a build is not done until every note is visibly present or the user is told exactly which notes were dropped and why. When a note names an expensive technique (three.js/WebGL, GSAP scroll choreography, anime.js staggered motion, glassmorphism, a branded loader, lottie, kinetic display type…), bind_taste_surface and audit_taste return build_hints — a concrete recipe + canonical public example sources (threejs.org, gsap.com, animejs.com, Codrops…). The public corpus for these is vast, so an expensive note is NEVER license to drop it: consult the attached build_hints and their sources, and if a technique is genuinely infeasible, tell the user before shipping without it. Prefer url mode for verification: live traits (WebGL, animations, scroll effects) cannot be measured from static html. When a human accepts or rejects a finding, record it with label_finding — accept-verdicts suppress that exact pattern in future audits, which is how the profile learns.\n\nGRAB — click-to-change is ON BY DEFAULT for local servers. Any time you start, restart, or serve a local web page/dev server for the user (a demo, a preview, a dev build, a static file server), automatically start a grab session first (start_grab_session with the project's DESIGN.md if one exists) and make the overlay present WITHOUT the user asking or pasting anything: for a server you are starting anyway, pass proxy_target and give the user the BRIDGE url instead of the raw server url — the overlay is injected into every HTML response; for HTML files you are writing yourself, include the returned script_tag directly. Never hand the user a script tag or console snippet to paste. Mention in one line that the grab overlay is active (Alt+G or the on-page pill). The user clicks elements, swaps DESIGN.md tokens with live preview, edits computed styles inline, and sends instructions; drain them with get_grabbed_elements — while a grab session is active, drain whenever control returns to you (and before ending any turn). Sends arrive and are held. On a plain drain, acknowledge each change in one line and wait; do not implement or offer to implement until a batchCommit marker arrives. When batchCommit arrives, implement batch.pending from that same drain payload in one sweep. Apply approved token changes with update_design_md. Stop the session (stop_grab_session) when the server comes down. Skip only when the user explicitly asks for a clean page or the server is production."
});
if (remote && hasUserStore) {
  (server as any).server._options.instructions += AUTHED_USER_TASTE_STARTUP_INSTRUCTIONS;
}
if (!remote) {
  (server as any).server._options.instructions += LOCAL_MOTION_INSTRUCTIONS;
}
// The standing GRAB instruction above tells the agent to wait for a batchCommit
// on every plain drain, and in proxy mode that commit can never arrive — the
// bridge withholds the route that produces one. get_grabbed_elements says so in
// its own result, but a server-level instruction outranks per-call prose in
// practice, so the exception has to live at the same level as the rule. Local
// only: grab is a stdio feature, the remote endpoints register none of its
// tools, and the anonymous instructions are a hash-frozen surface.
if (!remote) {
  (server as any).server._options.instructions += "\n\nGRAB, CAPTURE-ONLY PROXY — the exception to waiting for batchCommit. When a drain returns captureOnly true the session is proxying a third-party site: the authoring routes are withheld, no batchCommit will ever arrive, and waiting for one strands the capture. Keep each selection with capture_reference and map it onto this project's tokens with map_reference_to_tokens. The grab itself is the outcome; do not try to apply anything to the page. A proxy of the user's own loopback server is proxyMode true but captureOnly FALSE: it keeps the full authoring surface, so wait for batchCommit exactly as in a local session.";
}
// The SDK copies instructions when the server is built, so text appended above reaches a client only if the
// copy is refreshed. Local only for now: the remote endpoints' instructions are left as they are.
if (!remote) {
  (server as any).server._instructions = (server as any).server._options.instructions;
}

// Wrap every tool handler: log the call to the local usage log, then inject
// the one-time update banner if one is pending.
var originalTool: any = server.tool.bind(server);
(server as any).tool = function () {
  var args = Array.prototype.slice.call(arguments);
  var toolName: string = args[0];
  // Remote mode: silently skip registration of the stateful/local + fs/network/
  // side-effect tools. No registration statement uses the return value, so
  // undefined is safe. Exception (P4.2+): when a per-user store was injected
  // (authenticated endpoint), the authed taste subset registers and runs
  // against that store.
  if (remote && REMOTE_GATED_TOOLS.has(toolName) && !(hasUserStore && AUTHED_USER_TASTE_TOOLS.has(toolName))) {
    return undefined;
  }
  if (remote && hasUserStore && toolName === "get_taste_interview" && typeof args[1] === "string") {
    args[1] += AUTHED_USER_TASTE_INTERVIEW_DESCRIPTION_SUFFIX;
  }
  // The remote description carries the guard's OWN message verbatim, never a second
  // sentence written to describe it: a description that advertises what the wrapper
  // refuses is the drift this whole rejection was about, and two strings saying one
  // thing drift the moment one of them is edited. Lift a guard and its sentence goes
  // with it in the same edit, because it IS the guard. The earlier version of this
  // block keyed on REMOTE_NO_CLICK_TOOLS and described clicks; that sentence became
  // false the moment audit_url stopped running remotely at all.
  if (remote && REMOTE_ARG_GUARDS[toolName] && typeof args[1] === "string") {
    args[1] += " " + REMOTE_ARG_GUARDS[toolName].message;
  }
  var handler = args[args.length - 1];
  if (typeof handler === "function") {
    args[args.length - 1] = async function () {
      var start = Date.now();
      var input = arguments[0];
      // Remote arg-guard: reject filesystem/network-reaching params (e.g. url →
      // headless capture, incl. file://) for tools kept in remote mode only for
      // their safe pasted-content path. Prevents a file/SSRF oracle without
      // dropping the tool. No-op for stdio (remote=false).
      if (remote) {
        var guard = REMOTE_ARG_GUARDS[toolName];
        if (guard && input) {
          for (var gi = 0; gi < guard.params.length; gi++) {
            var gv = input[guard.params[gi]];
            if (gv !== undefined && gv !== null) {
              return { content: [{ type: "text" as const, text: guard.message }], isError: true };
            }
          }
        }
        // Click guard — see REMOTE_NO_CLICK_TOOLS. Runs at this one wrapper so it
        // cannot be bypassed by a future second registration path, and so the
        // annotation and the enforcement can never drift apart.
        var clickParam = REMOTE_NO_CLICK_TOOLS[toolName];
        if (clickParam && input && Array.isArray(input[clickParam])) {
          var list = input[clickParam];
          for (var ci = 0; ci < list.length; ci++) {
            if (list[ci] && list[ci].event === "click") {
              return {
                content: [{
                  type: "text" as const,
                  text: "Click interactions are disabled on the hosted (remote) endpoint: a click can submit a form, place an order, or delete a record on a page you do not own. Hover and focus still run. Use event 'hover' or 'focus', or run the local server (npx raven-mcp) to drive clicks on pages you control."
                }],
                isError: true
              };
            }
          }
        }
        var urlParam = REMOTE_URL_GUARDED_TOOLS[toolName];
        if (urlParam && input && typeof input[urlParam] === "string" && input[urlParam] !== "") {
          var urlGuardMessage = await remoteUrlGuardError(input[urlParam]);
          if (urlGuardMessage !== null) {
            return { content: [{ type: "text" as const, text: urlGuardMessage }], isError: true };
          }
        }
      }
      var result = await handler.apply(null, arguments);
      // Usage log + daily digest + update banner mutate module-global state and
      // touch the local filesystem — stdio/local-only. Skipped entirely in remote
      // mode so (a) concurrent Fluid-Compute requests never race on shared banner
      // state and (b) stdio stays byte-for-byte identical without depending on any
      // ambient env (VERCEL/RAVEN_NO_USAGE_LOG). remote=false → runs exactly as before.
      if (!remote) {
        logUsage(toolName, input, result, Date.now() - start);
        maybeComputeDailyDigest();
        if (!DIGEST_EXEMPT_TOOLS.has(toolName)) {
          // Collect notices to append as a separate content block — daily digest
          // first, then update. The first block must stay parseable JSON for
          // machine consumers.
          var notices: string[] = [];
          if (pendingDailyDigest) {
            notices.push(pendingDailyDigest);
            pendingDailyDigest = null;
          }
          if (pendingUpdateNotice && !noticeShown) {
            notices.push(pendingUpdateNotice);
            noticeShown = true;
          }
          if (notices.length > 0 && result && Array.isArray(result.content)) {
            result.content.push({ type: "text", text: notices.join("\n") });
          }
        }
      }
      return result;
    };
  }
  args.splice(args.length - 1, 0, toolAnnotations(toolName, remote));
  return originalTool.apply(null, args);
};

// ── Tool 1: get_principles ──────────────────────────────────────────

server.tool(
  "get_principles",
  "Get design principles relevant to a UI context. Returns usability heuristics, laws of UX, Gestalt principles, accessibility requirements, typography rules, and color theory — matched to what you're designing.",
  {
    context: z.string().describe("What you're designing (e.g. 'signup form', 'pricing page', 'mobile nav', 'dark dashboard')"),
    category: z.string().optional().describe("Filter to category: accessibility, brand, color-systems, color-theory, component-architecture, d4d, gestalt, laws-of-ux, mobile-ux, nielsen-heuristics, research, responsive-layout, service-design, spacing-systems, typography, ux-writing"),
    platform: z.enum(["web", "ios", "react-native"]).optional().describe("Platform context. 'ios' returns Apple HIG principles (Dynamic Type, 44pt targets, SF Symbols, safe areas, dark-mode, haptics, App Review privacy); 'react-native' returns RN principles (44/48pt+hitSlop, accessibilityLabel/Role, font scaling, SafeAreaView, dark mode, iOS+Android parity, secrets). Both replace the web/CSS-oriented set. Default: web."),
    format: z.enum(["full", "checklist", "brief"]).optional().describe("Output format: full (all details), checklist (implications + violations), brief (just summary). Default: full")
  },
  async ({ context, category, platform, format }) => {
    var fmt = format || "full";

    // Native platforms: return the curated principle set only. The generic
    // principle bank is web/CSS-oriented, so we don't run its matcher here —
    // keeps web artifacts out of native guidance entirely.
    if (platform === "ios" || platform === "react-native") {
      var nativeBank = platform === "react-native" ? RN_HIG_PRINCIPLES : IOS_HIG_PRINCIPLES;
      var nativeSource = platform === "react-native" ? "iOS HIG + Android Material (React Native)" : "Apple Human Interface Guidelines";
      var nativeResults = nativeBank.filter(function (p) {
        return textSearch(p.id + " " + p.name + " " + p.summary + " " + p.verify.join(" "), context);
      });
      if (nativeResults.length === 0) nativeResults = nativeBank.slice();
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            context: context,
            platform: platform,
            source: nativeSource,
            count: nativeResults.length,
            principles: nativeResults.map(function (p) {
              return fmt === "brief"
                ? { id: p.id, name: p.name, summary: p.summary }
                : { id: p.id, name: p.name, summary: p.summary, what_to_verify: p.verify };
            }),
            note: "Universal heuristics (Nielsen, Gestalt, Fitts's/Hick's laws) still apply — call get_principles without a native platform for those."
          }, null, 2)
        }]
      };
    }

    // A category naming no real category must FAIL. Every fallback below widens
    // the search and DROPS the category filter, so an unknown value silently
    // returned the entire principle bank -- the caller asked to narrow and got
    // everything, reported as a success. The valid set is derived from the bank
    // itself rather than transcribed, so it cannot drift from the data.
    if (category) {
      var knownCategories = Array.from(new Set(allPrinciples.map(p => p.category))).sort();
      if (knownCategories.indexOf(category) === -1) {
        return {
          isError: true,
          content: [{
            type: "text" as const,
            text: "Unknown principle category '" + category + "'. Available categories: " +
              knownCategories.join(", ")
          }]
        };
      }
    }

    var results = allPrinciples.filter(p => {
      if (category && p.category !== category) return false;
      // Match on applies_to tags or text search across fields
      var tagMatch = p.applies_to ? matchesTags(p.applies_to, context) : false;
      var textMatch = textSearch(p.name + " " + p.summary + " " + p.description, context);
      return tagMatch || textMatch;
    });

    // If no specific matches, return all in the category (if specified)
    if (results.length === 0 && category) {
      results = allPrinciples.filter(p => p.category === category);
    }

    // If still nothing, do a broader search
    if (results.length === 0) {
      results = allPrinciples.filter(p =>
        textSearch(
          p.name + " " + p.summary + " " + p.description + " " + (p.applies_to || []).join(" "),
          context
        )
      );
    }

    var formatted = results.map(p => formatPrinciple(p, fmt));

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          context,
          category: category || null,
          count: formatted.length,
          principles: formatted
        }, null, 2)
      }]
    };
  }
);

// ── Tool 2: get_pattern ─────────────────────────────────────────────

server.tool(
  "get_pattern",
  "Get proven UI/UX patterns for a specific design type. Returns do's, don'ts, evidence, and checklists for signup flows, pricing pages, navigation, forms, landing pages, dashboards, modals, empty states, error states, loading states, CTAs, social proof, and mobile conversion.",
  {
    type: z.string().describe("Pattern type (e.g. 'signup-flow', 'pricing-page', 'navigation', 'forms', 'landing-page', 'dashboard', 'modals-dialogs', 'empty-states', 'error-states', 'loading-states', 'cta', 'social-proof', 'mobile-conversion')"),
    platform: z.enum(["desktop", "mobile", "responsive"]).optional().describe("Filter patterns by platform context"),
    goal: z.enum(["conversion", "usability", "accessibility", "delight"]).optional().describe("Filter by primary goal")
  },
  async ({ type, platform, goal }) => {
    // Direct ID match first
    var pattern = allPatterns.find(p => p.id === type);

    // Fuzzy match on name/summary
    if (!pattern) {
      pattern = allPatterns.find(p =>
        textSearch(p.id + " " + p.name + " " + p.summary, type)
      );
    }

    if (!pattern) {
      var available = allPatterns.map(p => p.id);
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            error: "Pattern '" + type + "' not found.",
            available_patterns: available,
            hint: "Try one of the available pattern IDs listed above."
          }, null, 2)
        }],
        isError: true as const
      };
    }

    // Filter patterns by goal if specified
    var result: any = { ...pattern };
    if (goal) {
      result.filtered_by_goal = goal;
    }

    // Add platform-specific notes
    if (platform === "mobile") {
      result.platform_note = "Mobile context: prioritize thumb zones, 44px+ touch targets, bottom sheet patterns, and single-column layouts.";
    } else if (platform === "desktop") {
      result.platform_note = "Desktop context: leverage hover states, keyboard shortcuts, multi-column layouts where appropriate, and command palettes.";
    }

    // Cross-reference principles
    if (pattern.principles_referenced && pattern.principles_referenced.length > 0) {
      result.related_principles = allPrinciples
        .filter(p => pattern!.principles_referenced.includes(p.id))
        .map(p => ({ id: p.id, name: p.name, summary: p.summary }));
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(result, null, 2)
      }]
    };
  }
);

// ── Tool 3: get_business_strategy ───────────────────────────────────

server.tool(
  "get_business_strategy",
  "Get business and monetization strategies for digital products. Covers monetization models, retention strategies, onboarding optimization, growth mechanics, and product metrics frameworks.",
  {
    type: z.string().describe("Strategy type: monetization, retention, onboarding, growth, metrics"),
    stage: z.enum(["startup", "growth", "mature"]).optional().describe("Company stage for contextual filtering")
  },
  async ({ type, stage }) => {
    var strategy = allBusiness.find(b => b.id === type);

    if (!strategy) {
      strategy = allBusiness.find(b =>
        textSearch(b.id + " " + b.name + " " + b.summary, type)
      );
    }

    if (!strategy) {
      var available = allBusiness.map(b => b.id);
      return { isError: true,
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            error: "Strategy type '" + type + "' not found.",
            available_types: available
          }, null, 2)
        }]
      };
    }

    var result: any = { ...strategy };

    if (stage) {
      result.stage_context = stage;
      var stageNotes: Record<string, string> = {
        startup: "Focus on finding product-market fit. Prioritize speed to value, user activation, and finding your aha moment. Don't over-optimize monetization yet.",
        growth: "Focus on scalable acquisition channels, retention optimization, and expansion revenue. Build the systems that compound.",
        mature: "Focus on efficiency, net dollar retention, reducing churn, and finding new growth vectors. Optimize unit economics."
      };
      result.stage_guidance = stageNotes[stage] || "";
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(result, null, 2)
      }]
    };
  }
);

// ── Tool 4: evaluate_design ─────────────────────────────────────────

server.tool(
  "evaluate_design",
  "Evaluate a design description against UX principles. Returns relevant principles, potential violations, and improvement suggestions.",
  {
    description: z.string().optional().describe("Description of the design to evaluate"),
    before_screenshot: z.string().optional().describe("Base64 PNG of the BEFORE state"),
    after_screenshot: z.string().optional().describe("Base64 PNG of the AFTER state. When both before+after are provided, returns a structured pixel diff with fix_confirmed."),
    goals: z.array(z.string()).optional().describe("What to evaluate for (e.g. ['conversion', 'accessibility', 'mobile-usability'])"),
    context: z.string().optional().describe("What the design is (e.g. 'pricing page for SaaS product')"),
    compact: z.boolean().optional().describe("Return only ids+names for matched principles/patterns (drop their full bodies) plus counts and any before/after diff. Default false. Use when the full principle library payload would blow the tool-result budget.")
  },
  async function({ description, before_screenshot, after_screenshot, goals, context, compact }) {
    // A description that was SUPPLIED and is blank is a request to evaluate a
    // design nobody described - the caller gets principles and patterns matched
    // against "" and reads them as an evaluation. It is refused rather than
    // treated as absent, because falling through would answer the same call
    // with a generic plan and hide the mistake. A caller who genuinely has no
    // description simply omits the field.
    if (description !== undefined && description !== null && description.trim().length === 0) {
      return refuseEmptyInput("description is blank \u2014 there is nothing to evaluate. Describe the design, or omit description and pass before_screenshot + after_screenshot for a pixel diff.", { tool: "evaluate_design" });
    }
    var hasDescription = description !== undefined && description !== null;
    var hasBeforeAfterScreenshots = before_screenshot !== undefined && before_screenshot !== null && after_screenshot !== undefined && after_screenshot !== null;
    // Neither a description nor a before+after pair is a call that can produce
    // nothing by construction: principle/pattern matching is gated on
    // hasDescription below, and the pixel diff on hasBeforeAfterScreenshots.
    // Falling through returned a scaffold with zero principles, zero patterns
    // and evaluation_guidance instructing the caller to "review the design
    // against each principle" - guidance about an empty set, which reads as an
    // evaluation that happened. Refused instead. This can never fire on a
    // legitimate call, because every call that CAN produce output satisfies one
    // of the two conditions. Note goals/context do NOT rescue it: they only
    // widen the search text INSIDE the hasDescription branch, so a call with
    // real goals and no description matches zero principles too (measured).
    if (!hasDescription && !hasBeforeAfterScreenshots) {
      return refuseEmptyInput("nothing to evaluate \u2014 no description and no before/after screenshot pair. Pass a description of the design, or pass before_screenshot + after_screenshot for a pixel diff. goals and context refine a description; they are not an evaluation on their own.", { tool: "evaluate_design" });
    }
    var designDescription = description;
    var relevant: Principle[] = [];
    var relevantPatterns: Pattern[] = [];

    if (!hasDescription && hasBeforeAfterScreenshots) {
      designDescription = "(screenshot diff only)";
    }

    if (hasDescription) {
      var searchText = description + " " + (context || "") + " " + (goals || []).join(" ");

      // Find relevant principles
      relevant = allPrinciples.filter(function(p) {
        var tagMatch = p.applies_to ? matchesTags(p.applies_to, searchText) : false;
        var textMatch = textSearch(
          p.name + " " + p.summary + " " + p.description + " " + p.violations.join(" "),
          searchText
        );
        return tagMatch || textMatch;
      });

      // Find relevant patterns
      relevantPatterns = allPatterns.filter(function(p) {
        return textSearch(p.id + " " + p.name + " " + p.summary, searchText);
      });
    }

    // Build evaluation
    var evaluation: any = {
      design_description: designDescription,
      context: context || "Not specified",
      goals: goals || ["general usability"],
      principles_to_check: relevant.map(function(p) { return {
        id: p.id,
        name: p.name,
        summary: p.summary,
        common_violations: p.violations,
        what_to_verify: p.implications
      }; }),
      applicable_patterns: relevantPatterns.map(function(p) { return {
        id: p.id,
        name: p.name,
        checklist: p.checklist
      }; }),
      evaluation_guidance: "Review the design against each principle's common violations and each pattern's checklist. Flag any items that the current design may violate.",
      total_principles: relevant.length,
      total_patterns: relevantPatterns.length
    };

    if (hasBeforeAfterScreenshots) {
      var diffResult = await diffScreenshots(before_screenshot as string, after_screenshot as string);
      evaluation.before_after_diff = diffResult;
      evaluation.fix_confirmed = diffResult.fix_confirmed;
    }

    var evalPayload = compact === true ? compactEvaluation(evaluation) : evaluation;
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(evalPayload, null, 2)
      }]
    };
  }
);

// ── Tool 5: search_knowledge ────────────────────────────────────────

server.tool(
  "search_knowledge",
  "Search across all design principles, UI patterns, and business strategies. Use when you need to find specific guidance or don't know which category to look in.",
  {
    query: z.string().describe("Search term (e.g. 'touch targets', 'pricing psychology', 'color contrast')"),
    layer: z.enum(["principles", "patterns", "business", "all"]).optional().describe("Which layer to search: principles, patterns, business, or all (default)")
  },
  async ({ query, layer }) => {
    var searchLayer = layer || "all";
    var results: any[] = [];

    if (searchLayer === "all" || searchLayer === "principles") {
      var matchedPrinciples = allPrinciples.filter(p =>
        textSearch(
          [p.id, p.name, p.category, p.summary, p.description, ...p.applies_to, ...p.implications, ...p.violations].join(" "),
          query
        )
      );
      results = results.concat(matchedPrinciples.map(p => ({
        layer: "principles",
        id: p.id,
        name: p.name,
        category: p.category,
        summary: p.summary,
        relevance: "principle"
      })));
    }

    if (searchLayer === "all" || searchLayer === "patterns") {
      var matchedPatterns = allPatterns.filter(p => {
        var allText = [p.id, p.name, p.summary, ...p.checklist,
          ...p.patterns.map(pp => pp.name + " " + pp.description + " " + pp.do.join(" ") + " " + pp.dont.join(" "))
        ].join(" ");
        return textSearch(allText, query);
      });
      results = results.concat(matchedPatterns.map(p => ({
        layer: "patterns",
        id: p.id,
        name: p.name,
        category: p.category,
        summary: p.summary,
        relevance: "pattern"
      })));
    }

    if (searchLayer === "all" || searchLayer === "business") {
      var matchedBusiness = allBusiness.filter(b => {
        var allText = [b.id, b.name, b.summary,
          ...b.strategies.map(s => s.name + " " + s.description + " " + s.when_to_use)
        ].join(" ");
        return textSearch(allText, query);
      });
      results = results.concat(matchedBusiness.map(b => ({
        layer: "business",
        id: b.id,
        name: b.name,
        category: b.category,
        summary: b.summary,
        relevance: "strategy"
      })));
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          query,
          layer: searchLayer,
          count: results.length,
          results
        }, null, 2)
      }]
    };
  }
);

// ── Tool 6: get_checklist ───────────────────────────────────────────

server.tool(
  "get_checklist",
  "Get a pre-publish checklist for a specific UI type. Returns actionable yes/no items to verify before shipping.",
  {
    type: z.string().describe("What you're shipping (e.g. 'signup form', 'pricing page', 'dashboard', 'landing page', 'modal')"),
    platform: z.enum(["desktop", "mobile", "responsive", "ios", "react-native"]).optional().describe("Platform context for platform-specific checks. 'ios' = native SwiftUI/iOS (Apple HIG); 'react-native' = RN/Expo (iOS HIG + Android Material: 44/48pt+hitSlop, accessibilityLabel/Role, font scaling, SafeAreaView, dark mode, platform parity, secrets). Both replace the web/mobile-web checks.")
  },
  async ({ type, platform }) => {
    // Gather checklists from matching patterns
    var matchedPatterns = allPatterns.filter(p =>
      textSearch(p.id + " " + p.name + " " + p.summary, type)
    );

    var checklists: Array<{ source: string; items: string[] }> = [];

    // Web idioms that are meaningless on native iOS/RN (px sizing, Mobile-
    // Safari auto-zoom, hover, CSS grid/media queries). Pattern checklists are
    // mostly platform-agnostic conversion/usability guidance, so we keep them
    // but strip the web-only items for native platforms.
    var isNative = platform === "ios" || platform === "react-native";
    var WEB_IDIOM = /\bpx\b|auto-zoom|grid-template|:hover|hover state|\bviewport\b|\bCSS\b|media quer|\bem\b|browser/i;

    for (var pattern of matchedPatterns) {
      var items = pattern.checklist;
      if (isNative) items = items.filter(function (it: string) { return !WEB_IDIOM.test(it); });
      if (items.length > 0) {
        checklists.push({
          source: pattern.name,
          items: items
        });
      }
    }

    // Add universal accessibility checks (native platforms get a VoiceOver/
    // TalkBack-flavored set so no web terms — alt text, focus rings, keyboard
    // nav — leak into a native checklist).
    var accessibilityChecklist = platform === "react-native" ? [
      "Text meets WCAG AA contrast (4.5:1 normal, 3:1 large) in both light and dark?",
      "Every touchable and meaningful image has accessibilityLabel + accessibilityRole?",
      "Decorative imagery sets accessible={false}?",
      "accessibilityState reflects disabled/selected/expanded?",
      "Reduce Motion is honored for non-essential animation?",
      "Touch targets are at least 44pt (iOS) / 48dp (Android)?"
    ] : platform === "ios" ? [
      "Text meets WCAG AA contrast (4.5:1 normal, 3:1 large) in both light and dark?",
      "All interactive and image elements have a VoiceOver accessibilityLabel?",
      "Decorative imagery is hidden from VoiceOver (.accessibilityHidden)?",
      "Controls expose the right traits (.isButton, .isHeader) and grouped sensibly?",
      "Reduce Motion is honored for non-essential animation?",
      "Touch targets are at least 44×44 pt?"
    ] : [
      "Text meets WCAG AA contrast ratio (4.5:1 for normal text, 3:1 for large text)?",
      "All interactive elements are keyboard accessible?",
      "All images have appropriate alt text?",
      "Form inputs have associated labels?",
      "Focus indicators are visible?",
      "Touch targets are at least 44x44px on mobile?"
    ];

    // Add platform-specific checks
    var platformChecklist: string[] = [];
    if (platform === "ios") {
      // Native iOS: return HIG items only — none of the web/mobile-web checks
      // (16px iOS-zoom, CSS responsiveness) apply to a SwiftUI app.
      platformChecklist = IOS_HIG_CHECKLIST.slice();
    } else if (platform === "react-native") {
      // RN/Expo: iOS HIG + Android Material items, no web/mobile-web checks.
      platformChecklist = RN_CHECKLIST.slice();
    } else if (platform === "mobile" || platform === "responsive") {
      platformChecklist = [
        "Font size is at least 16px to prevent iOS auto-zoom?",
        "Touch targets are at least 44x44px?",
        "Primary actions are in the thumb zone (bottom half)?",
        "Forms use appropriate input modes (email, tel, number)?",
        "Layout is single-column on small screens?",
        "Page loads in under 3 seconds on mobile?"
      ];
    }
    if (platform === "desktop" || platform === "responsive") {
      platformChecklist = platformChecklist.concat([
        "Hover states on all interactive elements?",
        "Keyboard shortcuts for primary actions?",
        "Responsive at common desktop widths (1024, 1280, 1440, 1920)?",
        "Command palette or search available (Cmd+K)?"
      ]);
    }

    // `type` is freeform ("signup form", "pricing page"), so a value matching no
    // pattern is NOT an error -- the accessibility and platform checklists below
    // are real, applicable output. What WOULD be wrong is returning an empty
    // pattern_checklists with no statement that the type matched nothing, which
    // reads as "this UI type has no pattern guidance" rather than "your term did
    // not match". State it, and name what can be matched.
    var patternMatched = checklists.length > 0;
    var result = {
      type,
      platform: platform || "responsive",
      pattern_match: patternMatched ? "matched" : "none",
      pattern_match_note: patternMatched
        ? undefined
        : "No UI pattern matched '" + type + "', so pattern_checklists is empty and only the " +
          "universal accessibility and platform checks are returned. Pattern types available: " +
          allPatterns.map(p => p.id).join(", "),
      pattern_checklists: checklists,
      accessibility_checklist: accessibilityChecklist,
      platform_checklist: platformChecklist.length > 0 ? platformChecklist : undefined,
      total_items: checklists.reduce((sum, c) => sum + c.items.length, 0) + accessibilityChecklist.length + platformChecklist.length
    };

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(result, null, 2)
      }]
    };
  }
);

// ── Tool 7: get_d4d_framework ───────────────────────────────────────

server.tool(
  "get_d4d_framework",
  "Get the Design for Delight (D4D) framework templates. Returns customer problem statement, ideal state, hypothesis, LOFA, and experiment templates for structured product thinking.",
  {
    stage: z.enum(["frame", "empathy", "broad", "narrow", "experiment", "recommendation", "full"]).optional().describe("Which stage of the D4D loop to return. Default: full (all stages)")
  },
  async ({ stage }) => {
    var stageFilter = stage || "full";

    var d4dPrinciple = allPrinciples.find(p => p.id === "d4d-framework");

    if (!d4dPrinciple || !d4dPrinciple.templates) {
      return { isError: true,
        content: [{
          type: "text" as const,
          text: JSON.stringify({ error: "D4D framework data not found." }, null, 2)
        }]
      };
    }

    var templates = d4dPrinciple.templates;

    if (stageFilter === "full") {
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            framework: "Design for Delight (D4D)",
            description: d4dPrinciple.description,
            templates: {
              customer_problem_statement: templates.customer_problem_statement,
              ideal_state: templates.ideal_state,
              hypothesis_statement: templates.hypothesis_statement,
              lofa: templates.lofa,
              scrappy_experiment: templates.scrappy_experiment
            },
            operating_loop: templates.operating_loop
          }, null, 2)
        }]
      };
    }

    // Return specific stage
    var loopStages = templates.operating_loop?.stages || [];
    var matchedStage = loopStages.find((s: any) => s.stage === stageFilter);

    var stageTemplates: any = {};
    if (stageFilter === "frame") {
      stageTemplates = {
        customer_problem_statement: templates.customer_problem_statement,
        ideal_state: templates.ideal_state
      };
    } else if (stageFilter === "experiment") {
      stageTemplates = {
        hypothesis_statement: templates.hypothesis_statement,
        lofa: templates.lofa,
        scrappy_experiment: templates.scrappy_experiment
      };
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          framework: "Design for Delight (D4D)",
          stage: matchedStage || { stage: stageFilter, name: stageFilter },
          templates: Object.keys(stageTemplates).length > 0 ? stageTemplates : undefined,
          all_stages: loopStages.map((s: any) => s.stage)
        }, null, 2)
      }]
    };
  }
);

// ── Tool 8: list_design_systems ─────────────────────────────────────

server.tool(
  "list_design_systems",
  "Browse available design systems for tokens. Filter by category (component-library, consumer, developer, fintech, framework, platform, productivity) or search by name.",
  {
    category: z.string().optional().describe("Filter by category: component-library, consumer, developer, fintech, framework, platform, productivity. Saved user systems list under 'user'."),
    search: z.string().optional().describe("Search by name or description")
  },
  async ({ category, search }) => {
    var registry = loadRegistry();
    var available = getAvailableSystemIds();
    // The user's saved systems (generate_design_system save:true) are not in
    // the curated registry, so they are appended as entries with category
    // "user" BEFORE the filters run — same search/category semantics as the
    // bundled ones, and concat (not push) so a cached registry is never
    // mutated. Empty in remote mode by construction (listUserSystemIds).
    // Two guards on the way in, both because the user dir is hand-editable
    // input, not trusted state:
    // - an id that is curated or bundled is skipped — bundled wins on load,
    //   so a user stripe.json would list as a "user" system that can never
    //   load as itself (the load answers the bundled one);
    // - a per-entry unreadable file (corrupt JSON) is still LISTED, marked
    //   unreadable, rather than throwing — one bad entry must not kill the
    //   whole listing for every caller, and silently omitting it would hide
    //   the file that needs fixing.
    var curatedIds = registry.systems.map(function (s: any) { return s.id; });
    var userEntries = listUserSystemIds()
      .filter(function (id) { return curatedIds.indexOf(id) === -1 && !bundledSystemPath(id); })
      .map(function (id) {
        var sys: any = null;
        var unreadable: string | null = null;
        try {
          sys = loadStoredSystem(id);
        } catch (err: any) {
          unreadable = err && err.message ? err.message : String(err);
        }
        // loadStoredSystem returns null (no throw) when the file stopped
        // resolving between the listing and this load — the dir is hand-
        // editable, so that window is real. Unmarked, the entry renders
        // HEALTHY (default description, clean tags) while get_design_system
        // answers not-found: the listing would assert an id the lookup denies.
        if (!sys && !unreadable) {
          unreadable = "the stored file disappeared or stopped being a regular file between listing and load — retry, or check the dir";
        }
        return {
          id: id,
          name: (sys && typeof sys.$name === "string" && sys.$name) || id,
          description: unreadable
            ? "Stored file could not be read (" + unreadable + ") — fix or remove it in " + userSystemsDir()
            : (sys && typeof sys.$description === "string" && sys.$description) || "User-generated design system",
          category: "user",
          tags: unreadable ? ["user-generated", "unreadable"] : ["user-generated"]
        };
      });
    var systems = registry.systems.concat(userEntries);

    // The category set is derived from the entries themselves rather than
    // transcribed from the description, so it cannot drift from the data.
    var knownCategories = Array.from(new Set(systems.map((s: any) => s.category).filter(Boolean))).sort();
    var categoryMatched = true;
    if (category) {
      categoryMatched = knownCategories.indexOf(category) !== -1;
      systems = systems.filter((s: any) => s.category === category);
    }
    if (search) {
      var q = search.toLowerCase();
      systems = systems.filter((s: any) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        (s.tags && s.tags.some((t: string) => t.includes(q)))
      );
    }

    // An unreadable entry is in `available` (the id listing never parses the
    // file), so ungated it ships tokens_available: true on a file that cannot
    // load — and that flag is the one field a caller pipelines on. The tag is
    // the single unreadable marker set where the failure was seen; read it,
    // do not re-derive readability here.
    systems = systems.map((s: any) => ({
      ...s,
      tokens_available: available.includes(s.id)
        && !(s.tags && s.tags.indexOf("unreadable") !== -1)
    }));

    // The user DIR itself can be unusable (RAVEN_SYSTEMS_HOME at a regular
    // file, an unreadable dir) — listing then degrades to curated-only, and
    // without this note the user's saved systems look silently vanished.
    // Naming the dir and the error is deliberate: this output is local-only
    // by construction (remote lists no user systems), and the path IS the fix
    // instruction — same stance as the per-entry unreadable description above.
    // A category naming no real category returns an honest count: 0 and says
    // NOTHING about why -- "no systems in this category" and "that category
    // does not exist" read identically to a caller. State which it was, and
    // name what can be asked for. A note rather than an isError, because a
    // browse returning zero rows is a legitimate empty result; what would be
    // wrong is leaving the caller unable to tell the two cases apart.
    var dirProblem = userSystemsDirProblem();
    var payload: any = { count: systems.length, systems };
    if (category && !categoryMatched) {
      payload.category_note = "No category named '" + category + "' exists, so nothing could match. Categories available: " + knownCategories.join(", ");
    }
    if (dirProblem) {
      payload.user_systems_note = "Saved user design systems could not be listed (" + dirProblem + ") — fix " + userSystemsDir() + " to see them again.";
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(payload, null, 2)
      }]
    };
  }
);

// ── Tool 9: get_design_system ───────────────────────────────────────

server.tool(
  "get_design_system",
  "Get design tokens for a specific design system. Returns colors, typography, spacing, radii, elevation, and motion tokens in W3C DTCG, CSS custom properties, or flat format.",
  {
    id: z.string().describe("Design system ID (e.g. 'stripe', 'linear')"),
    group: z.string().optional().describe("Filter to a token group: color, color-dark, color-light, typography, spacing, radius, elevation, motion"),
    format: z.enum(["dtcg", "css", "flat"]).optional().describe("Output format: dtcg (W3C standard), css (custom properties), flat (key-value). Default: dtcg")
  },
  async ({ id, group, format }) => {
    var tokens = loadSystem(id);
    if (!tokens) {
      return { isError: true,
        content: [{
          type: "text" as const,
          text: "Design system '" + id + "' not found. Use list_design_systems to see available systems."
        }]
      };
    }

    var output = tokens;
    if (group) {
      var grouped = filterTokensByGroup(tokens, group);
      if (!grouped) {
        return {
          isError: true,
          content: [{
            type: "text" as const,
            text: "Token group '" + group + "' not found in system '" + id +
              "'. Groups available: " + tokenGroupsAvailable(tokens).join(", ")
          }]
        };
      }
      output = grouped;
    }

    var fmt = format || "dtcg";
    var text: string;

    if (fmt === "css") {
      text = group
        ? tokensToCSS(output, id)
        : tokensToCSSByGroup(output, id);
    } else if (fmt === "flat") {
      var flat = flattenTokens(output, "");
      text = JSON.stringify(flat, null, 2);
    } else {
      text = JSON.stringify(output, null, 2);
    }

    return {
      content: [{
        type: "text" as const,
        text
      }]
    };
  }
);

// ── DESIGN.md / grab bridge tools ──────────────────────────────────

server.tool(
  "read_design_md",
  "Parse a DESIGN.md file and return its frontmatter, Markdown body, and flattened token index.",
  {
    path: z.string().describe("Path to DESIGN.md")
  },
  async ({ path }) => {
    try {
      var doc = readDesignMd(path, readSource);
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            path: doc.path,
            frontmatter: doc.frontmatter,
            body: doc.body,
            tokens: doc.tokens
          }, null, 2)
        }]
      };
    } catch (err) {
      return {
        content: [{
          type: "text" as const,
          text: (err as Error).message
        }],
        isError: true
      };
    }
  }
);

server.tool(
  "review_diff",
  "Review added UI-code lines in a unified diff against the project's own DESIGN.md tokens and active recorded design decisions. Returns a structured CI verdict with file/line findings and nearest-token suggestions. Agents should call this on every PR or diff that touches UI code before merge.",
  {
    diff: z.string().max(409600).describe("Unified diff to review (maximum 400KB)."),
    project: z.string().optional().describe("Project directory used to resolve DESIGN.md and match decision scopes. Omit when design_md is supplied and no project hint is needed."),
    design_md: z.string().optional().describe("Inline DESIGN.md content. Overrides project file lookup when supplied."),
    fail_on: z.array(z.string()).optional().describe("Rule names to escalate to a failing CI verdict. Valid values: important, bare-hex-color, hardcoded-font-size, hardcoded-font-family, hardcoded-spacing. Diff-scoped: only newly added lines can fail. Default: advisory-only (verdict caps at warn)."),
    fail_on_governed: z.boolean().optional().describe("When true, findings a recorded decision governs become fail-eligible (severity error → verdict fail). Governance is a lexical scope+category association, NOT a verified contradiction of the decision — opt in as a team strict-mode signal, not a turnkey safe blocker. Combines with fail_on. Default: advisory-only."),
  },
  async function ({ diff, project, design_md, fail_on, fail_on_governed }) {
    try {
      if (Buffer.byteLength(diff, "utf8") > 400 * 1024) {
        return { content: [{ type: "text" as const, text: "diff exceeds maximum size of 400KB (409600 bytes)" }], isError: true };
      }
      var invalidFailOn = fail_on && fail_on.find(function(rule) {
        return (FAIL_ON_RULES as readonly string[]).indexOf(rule) === -1;
      });
      if (invalidFailOn !== undefined) {
        return { content: [{ type: "text" as const, text: "invalid fail_on rule \"" + invalidFailOn + "\"; valid rules: " + FAIL_ON_RULES.join(", ") }], isError: true };
      }
      var designContent: string | null = design_md === undefined ? null : design_md;
      if (design_md === undefined && project !== undefined) {
        var designPath = /(?:^|[\\/])DESIGN\.md$/i.test(project) ? project : join(project, "DESIGN.md");
        if (hasDesignFile(project, designPath)) {
          var designDoc = readDesignMd(designPath, readSource);
          designContent = serializeDesignMd({ frontmatter: designDoc.frontmatter, body: designDoc.body });
        }
      }
      var decisions = await decisionGraphStore.listActiveDecisions();
      var result = reviewDiff(diff, designContent, decisions, project, { failOn: fail_on, failOnGoverned: fail_on_governed });
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "polish_diff",
  "Review added UI-code lines and propose deterministic DESIGN.md token substitutions without writing files. The returned unified patch applies on top of the reviewed diff's post-image; applying it is an explicit, separate step by the caller. Re-verifies the hypothetical polished lines and leaves judgment-heavy findings in manual.",
  {
    diff: z.string().max(409600).describe("Unified diff to review and polish (maximum 400KB)."),
    project: z.string().optional().describe("Project directory used to resolve DESIGN.md and match decision scopes. Omit when design_md is supplied and no project hint is needed."),
    design_md: z.string().optional().describe("Inline DESIGN.md content. Overrides project file lookup when supplied."),
  },
  async function ({ diff, project, design_md }) {
    try {
      if (Buffer.byteLength(diff, "utf8") > 400 * 1024) {
        return { content: [{ type: "text" as const, text: "diff exceeds maximum size of 400KB (409600 bytes)" }], isError: true };
      }
      var designContent: string | null = design_md === undefined ? null : design_md;
      if (design_md === undefined && project !== undefined) {
        var designPath = /(?:^|[\\/])DESIGN\.md$/i.test(project) ? project : join(project, "DESIGN.md");
        if (hasDesignFile(project, designPath)) {
          var designDoc = readDesignMd(designPath, readSource);
          designContent = serializeDesignMd({ frontmatter: designDoc.frontmatter, body: designDoc.body });
        }
      }
      var decisions = await decisionGraphStore.listActiveDecisions();
      var result = proposePolish(diff, designContent, decisions, project);
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "init_design_md",
  "Initialize a DESIGN.md file from a stored Raven token system, a getdesign.md starter slug, or a blank template.",
  {
    path: z.string().describe("Path to DESIGN.md to create"),
    from: z.any().describe("Source selector: blank, stored system, or starter slug")
  },
  async ({ path, from }) => {
    try {
      var doc = await initDesignMd(path, from, designIo);
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            path: doc.path,
            source: doc.source,
            frontmatter: doc.frontmatter,
            body: doc.body,
            tokens: doc.tokens
          }, null, 2)
        }]
      };
    } catch (err) {
      return {
        content: [{
          type: "text" as const,
          text: (err as Error).message
        }],
        isError: true
      };
    }
  }
);

server.tool(
  "update_design_md",
  "Update one DESIGN.md token surgically while preserving the Markdown body.",
  {
    path: z.string().describe("Path to DESIGN.md"),
    set: z.object({
      group: z.string().describe("Top-level group name"),
      name: z.string().describe("Token name or dotted nested path"),
      value: z.any().describe("New scalar or {group.name} reference")
    }).optional(),
    rename: z.object({
      group: z.string().describe("Top-level group name"),
      from: z.string().optional().describe("Old token name or dotted nested path"),
      name: z.string().optional().describe("Alias for from"),
      to: z.string().optional().describe("New token name or dotted nested path"),
      new_name: z.string().optional().describe("Alias for to")
    }).optional(),
    remove: z.object({
      group: z.string().describe("Top-level group name"),
      name: z.string().optional().describe("Token name or dotted nested path"),
      path: z.string().optional().describe("Alias for name")
    }).optional()
  },
  async ({ path, set, rename, remove }) => {
    try {
      var doc = updateDesignMd(path, { set: set as DesignMdUpdateSet | undefined, rename: rename, remove: remove }, readSource, designIo);
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            path: doc.path,
            operation: doc.operation,
            frontmatter: doc.frontmatter,
            body: doc.body,
            tokens: doc.tokens
          }, null, 2)
        }]
      };
    } catch (err) {
      return {
        content: [{
          type: "text" as const,
          text: (err as Error).message
        }],
        isError: true
      };
    }
  }
);

server.tool(
  "start_grab_session",
  "Start a capability-keyed Raven grab bridge on loopback. Proxy mode is the preferred zero-paste path: it serves a running local app with the overlay injected into HTML; the manual script tag remains available when needed. When proxying the designer's own local dev server, Grab's Motion tab finds motion for the page and builds playgrounds itself; pass profile and project when the project has a taste binding so those suggestions follow the designer's notes and earlier motion decisions.",
  {
    path: z.string().optional().describe("Path to DESIGN.md to expose over /tokens. Optional when proxy_target is set — a minimal temp DESIGN.md is created automatically. Required (and must exist) when proxy_target is omitted."),
    port: z.number().int().positive().optional().describe("Optional port; defaults to an ephemeral loopback port"),
    proxy_target: z.string().optional().describe("URL of a running local dev server; the bridge will serve that app with the grab overlay auto-injected into every HTML page — user opens the bridge URL, zero setup"),
    role: z.enum(["consumer", "maintainer"]).optional().default("consumer").describe("Overlay role; consumer preserves the component-request flow, maintainer enables direct design-system component creation"),
    profile: z.string().optional().describe("Taste profile for the Motion tab's suggestions. Pass with project, or omit both."),
    project: z.string().optional().describe("Bound project for the Motion tab's suggestions. Pass with profile, or omit both.")
  },
  async ({ path, port, proxy_target, role, profile, project }) => {
    try {
      var motionProfile = typeof profile === "string" ? profile.trim() : "";
      var motionProject = typeof project === "string" ? project.trim() : "";
      if ((motionProfile === "") !== (motionProject === "")) throw new Error("profile and project go together: pass both or neither");
      if (motionProject && !/^[a-z0-9][a-z0-9-_.]{0,63}$/i.test(motionProject)) throw new Error("project must match /^[a-z0-9][a-z0-9-_.]{0,63}$/i");
      if (motionProfile) await getTasteProfile(tasteStore, motionProfile);
      // Refuses with the folder message; the session pins the checked file.
      var checked = path ? allowedFile(path, MAX_SOURCE_BYTES) : path;
      var session = await startGrabSession(path, port, proxy_target, role, {
        motion: { store: tasteStore, ...(motionProfile ? { profile: motionProfile, project: motionProject } : {}) },
        checkedFile: checked
      });
      var payload: Record<string, unknown> = { ...session };
      var protocol = "Tell the user in ONE line that sends and component requests from the overlay arrive in this agent session and are held until Apply commits the batch; for teams, briefly mention GitHub routing with COMPONENT_REQUEST_GITHUB_REPO and optional COMPONENT_REQUEST_GITHUB_TOKEN.";
      if (session.watch_command) {
        protocol += " Now run watch_command as a background Bash task. Sends may arrive before a commit: acknowledge them without implementing and re-launch watch_command. When batchCommit appears, use the batch field already present in the watch_command output; it is pinned to the committed batchId. Do not re-fetch via batch:true. Resolve every target against the pre-reorder baseline, then implement batch.pending in ascending sequence in one patch.";
        protocol += " Sends can carry image attachments (absolute paths under ~/.raven/grab-inbox) alongside an imageTarget describing the image to replace; treat the instruction text as authoritative. When imageTarget.kind is background and backgroundHasUrl is false the carrier is a generated image (a gradient); replacing it means setting background-image to a url() of the copied asset.";
      } else if (proxy_target) {
        // watch_command comes back empty for two unrelated reasons, and naming
        // the wrong one changes what the agent does next. A capture-only proxy
        // withholds the watcher route on purpose (a LOOPBACK proxy keeps it and
        // takes the watch_command branch above), and nothing gets applied to
        // someone else's page — so no batchCommit will ever arrive, and an
        // agent told to wait for one waits forever. Here the grab IS the outcome.
        protocol = "Tell the user in ONE line that the overlay is capture-only on this proxied site: they can measure and grab, and nothing will be written to the page. Drain sends with get_grabbed_elements whenever control returns to you, keep each selection with capture_reference, and map it onto this project's tokens with map_reference_to_tokens. Do not wait for a batchCommit marker — none is coming.";
        protocol += " Sends can carry image attachments (file drops only on a third-party site) alongside an imageTarget describing the image to replace. When imageTarget.kind is background and backgroundHasUrl is false the carrier is a generated image (a gradient); replacing it means setting background-image to a url() of the copied asset.";
      } else {
        protocol += " This environment has no HTTP listener for a watcher to poll, so drain sends by calling get_grabbed_elements whenever control returns to you.";
        protocol += " Sends can carry image attachments (absolute paths under ~/.raven/grab-inbox) alongside an imageTarget describing the image to replace; treat the instruction text as authoritative. When imageTarget.kind is background and backgroundHasUrl is false the carrier is a generated image (a gradient); replacing it means setting background-image to a url() of the copied asset.";
      }
      payload.agent_protocol = protocol;
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify(payload, null, 2)
        }]
      };
    } catch (err) {
      return {
        content: [{
          type: "text" as const,
          text: (err as Error).message
        }],
        isError: true
      };
    }
  }
);

server.tool(
  "get_grabbed_elements",
  "Read newly sent grab selections without deleting their durable change records, optionally waiting up to timeout_ms. A batchCommit marker is the deterministic signal to implement the unified pending batch.",
  {
    timeout_ms: z.number().int().positive().optional().describe("Optional wait timeout in milliseconds")
  },
  async ({ timeout_ms }) => {
    try {
      var grabbed = await getGrabbedElements(timeout_ms);
      var payload: Record<string, unknown> = { ...grabbed };
      if (grabbed.batchCommit) {
        payload.agent_protocol = "Implement this committed batch now in one patch. Use batch.pending in ascending sequence, resolve every style and reorder target against the batch baseline before structural changes, apply same-parent reorders strictly by sequence, and mark each successful change applied with get_grab_operation. Within a change, apply styleEdits in array order and keep longhand names as sent (padding-right stays padding-right); do not alphabetize, regroup or merge overlapping declarations, and skip properties listed in supersededProperties. Reject ambiguous or disconnected targets instead of guessing.";
      } else if (grabbed.count > 0 && grabbed.captureOnly) {
        // start_grab_session already told the agent no batchCommit is coming in
        // capture-only proxy mode, and this line used to contradict it on the
        // very next call — the drain said "wait for the batchCommit marker from
        // Apply" while the bridge withholds the route that would ever produce
        // one. An agent that believes the drain waits forever and the capture is
        // never kept, which is the whole feature failing at its last step. Say
        // what to do instead. Keyed on captureOnly, not proxyMode: a loopback
        // proxy serves the authoring routes and its commit IS coming.
        //
        // Read off the drain result, not from a live lookup: the await above can
        // block for timeout_ms, and a global read after it describes whatever
        // session is current then, not the one these selections came from.
        payload.agent_protocol = "This is a proxied third-party site: the grab IS the outcome and no batchCommit is coming. Keep each of these selections with capture_reference now, then map it onto this project's tokens with map_reference_to_tokens. Do not wait for a commit and do not try to apply anything to the page.";
      } else if (grabbed.count > 0) {
        payload.agent_protocol = "Acknowledge these sent selections, but do not implement them yet. The user may keep editing; wait for the batchCommit marker from Apply.";
      }
      if (grabbed.elements.some(function (element) { return Array.isArray(element.attachments) && element.attachments.length > 0; })) {
        payload.agent_protocol = (typeof payload.agent_protocol === "string" ? payload.agent_protocol + " " : "")
          + "An element carries attachments: absolute file paths the user supplied for this change. For an image replacement, copy the attachment into the project's asset location, update the carrier named in imageTarget (src, srcset, picture sources, or background-image, or the import at imageTarget.sourceFile), keep alt and rendered dimensions, and warn when the attachment's aspect ratio differs from imageTarget by more than 2%. When imageTarget.kind is background and backgroundHasUrl is false the carrier is a generated image (a gradient); replacing it means setting background-image to a url() of the copied asset.";
      }
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify(payload, null, 2)
        }]
      };
    } catch (err) {
      return {
        content: [{
          type: "text" as const,
          text: (err as Error).message
        }],
        isError: true
      };
    }
  }
);

// ── Pattern library ─────────────────────────────────────────────────
// The keep-and-apply half of the grab loop. get_grabbed_elements returns a
// selection that lives only as long as the tab; these three persist it, find it
// again later, and translate its raw literals onto the project's own tokens.
// capture_reference deliberately does NOT drain the bridge itself — draining is
// get_grabbed_elements' job, and doing it here would steal selections from the
// apply loop. Pass the fields from a drained selection.

// Grab hands back { hover: { declarations: [{ property, value }] } }, so that
// shape has to be accepted verbatim — requiring the caller to flatten it first
// is exactly the seam where a "just pass the selection through" loop breaks.
// A plain { hover: { color: "red" } } map still works.
var StateStylesSchema = z.record(z.union([
  z.record(z.string()),
  z.object({ declarations: z.array(z.object({ property: z.string(), value: z.string() }).passthrough()) }).passthrough()
]));

server.tool(
  "capture_reference",
  "Persist a pattern grabbed from any page so it survives the browser tab. Call it after get_grabbed_elements returns a selection, passing that selection's selector/styles/html/rect/stateStyles plus the URL it was grabbed from. Stores one JSON record under ~/.raven/references; html over 8000 chars is truncated and flagged, style maps over 200 properties are rejected, and non-http(s) URLs are rejected. Every save gets a fresh ref_id, so grabbing the same element twice keeps both. When html is supplied it also renders a PNG thumbnail beside the record by rebuilding that markup offline in headless Chromium — every external request is blocked, so remote images and webfonts are absent and the record says so (image.fidelity 'offline'). The thumbnail is best-effort: if no browser is available the capture still succeeds, with no image field. It does not fetch the source URL, and does not map anything onto the project's tokens — that is map_reference_to_tokens.",
  {
    url: z.string().describe("Full http(s) URL of the page the pattern was grabbed from"),
    selector: z.string().describe("CSS selector of the grabbed element, from the grab selection"),
    styles: z.record(z.string()).describe("Computed styles exactly as captured; rejected over 200 properties"),
    owner: z.enum(["self", "third-party"]).describe("Whether the pattern came from the user's own product or someone else's site"),
    tags: z.array(z.string()).describe("Topic tags for later filtering, e.g. ['hero','typography']"),
    // The vocabulary is INTERPOLATED, not transcribed. saveReference rejects an
    // unknown id, so a description naming ids that have since been renamed sends
    // every capture into a hard failure — and a hand-copied list is one edit away
    // from that. Read from the same array the validator reads, and it cannot
    // drift. An enum here would be the stronger enforcement, but it is not the
    // right one: the field is optional and legacy records carry no taxonomy, so a
    // vocabulary change must fail one capture loudly rather than change the tool's
    // schema shape underneath a pinned client.
    taxonomy: z.array(z.string()).optional().describe(
      "Stable pattern-kind ids binding this element to Raven's controlled vocabulary — this is what makes it findable by INTENT ('a scrolling mouse icon in a hero') rather than by the words that happen to be in the note. Bind every applicable kind; an unrecognized id is rejected with near matches. One of: "
      + PATTERN_TAXONOMY.map(function(entry) { return entry.id; }).join(", ")
    ),
    app: z.string().optional().describe("Human name of the source app, e.g. 'Linear'"),
    html: z.string().optional().describe("outerHTML of the grabbed element; truncated to 8000 chars on save"),
    rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional().describe("Bounding rect of the grabbed element in page coordinates"),
    state_styles: StateStylesSchema.optional().describe("Per-state styles, either { hover: { color: 'red' } } or the grab selection's own { hover: { declarations: [{ property, value }] } }"),
    // get_grabbed_elements returns the field as `stateStyles`, and this tool's own
    // description tells the agent to pass that selection straight through. Naming
    // only the snake_case form meant the documented call silently dropped every
    // state style: extra keys are stripped before the handler ever runs, so
    // nothing errored and the reference just came back without hover or focus.
    stateStyles: StateStylesSchema.optional().describe("Alias of state_styles, matching the field name get_grabbed_elements returns"),
    note: z.string().optional().describe("The designer's own words about why this pattern was kept; the highest-weighted field in search")
  },
  async ({ url, selector, styles, owner, tags, taxonomy, app, html, rect, state_styles, stateStyles, note }) => {
    try {
      var suppliedStateStyles = state_styles ?? stateStyles;
      var normalizedStateStyles = suppliedStateStyles === undefined ? undefined : Object.fromEntries(
        Object.entries(suppliedStateStyles).map(([state, value]) => [
          state,
          Array.isArray((value as { declarations?: unknown }).declarations)
            ? Object.fromEntries((value as { declarations: Array<{ property: string; value: string }> }).declarations
                .map((declaration) => [declaration.property, declaration.value]))
            : value as Record<string, string>
        ])
      );
      var reference = saveReference({ url, selector, styles, owner, tags, taxonomy, app, html, rect, state_styles: normalizedStateStyles, note });

      // Best effort, and the ordering matters: the record is already committed
      // before the render is attempted, so a machine with no chromium, a launch
      // failure or a timeout costs a thumbnail and never the capture. The grab
      // is the part that cannot be redone — by the time a render fails, the user
      // has moved on from the page.
      var imaged = reference;
      if (typeof html === "string" && html.trim().length > 0) {
        try {
          var thumbnail = await renderReferenceThumbnail({ html, styles, rect });
          if (thumbnail) {
            imaged = attachReferenceImage(reference.ref_id, thumbnail.png, thumbnail);
          }
        } catch (_thumbnailError) {
          // keep the record exactly as saved
        }
      }

      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({ ref_id: imaged.ref_id, host: imaged.host, captured_at: imaged.captured_at, image: imaged.image ?? null, attribution: referenceAttribution(imaged), reference: imaged }, null, 2)
        }]
      };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

// `project` is a folder or only a name used to match decisions. A name that does
// not lead into an allowed folder is not looked up; a path there is refused. A
// dangling link counts as there, so that it is refused and not skipped.
function hasDesignFile(project: string, designPath: string): boolean {
  try {
    return allowedEntry(designPath);
  } catch (error) {
    if (error instanceof PathRefused && !/[\\/]/.test(project)) return false;
    throw error;
  }
}

const designIo = {
  exists: function(path: string) { return allowedExists(path); },
  mkdir: function(path: string) { return makeAllowedDir(path); },
  write: function(path: string, data: string) { writeAllowedFile(path, data); }
};

function readImage(path: string): Buffer {
  return readAllowedFile(path, MAX_IMAGE_BYTES);
}

function readReferencePng(path: string): Buffer {
  var png = readImage(path);
  if (png.length < 24 || png.toString("latin1", 0, 8) !== "\x89PNG\r\n\x1a\n" || png.toString("latin1", 12, 16) !== "IHDR") {
    throw new Error(path + " is not a PNG");
  }
  return png;
}

// A path only counts as an image if a regular file is there. statSync follows
// symlinks and throws on a missing or dangling target, which is the answer this
// wants: everything that is not a readable regular file is "no image".
function isReadableFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch (_error) {
    return false;
  }
}

server.tool(
  "search_references",
  "Find patterns previously kept with capture_reference — call it before rebuilding something already grabbed, or to recall 'that hero from Linear'. host, owner, and tags filters compose with AND; the free-text query expands recognized pattern intent through Raven's controlled vocabulary, then matches case-insensitively against note, app, tags, bound taxonomy ids, and selector. Every result carries a score and a 'why' naming the matched fields and any alias that connected the query to the record. Ordering is deterministic. Returns stored JSON records. Every result carries a `display` object holding the credit line, the source URL, and `image_path` — the PNG on disk for records captured with html, so results can be shown as pictures rather than style maps (the tool returns the path, never the bytes). **Browsing does not hand back the other site's markup.** A result reports `html_available` and `html_truncated` but omits the html itself; pass include_html:true to receive it, which is a deliberate step because that markup is the site's own authored expression rather than a measurement of it. Everything needed to LOOK at a pattern and to translate it onto this project's tokens — the picture, the selector, the rect, the computed styles — is in the default result. **Show the credit whenever you show the pattern**: this corpus holds other people's design work, Raven does not own it, and a third-party result also carries a notice saying so. Use these as references to build your own implementation, not as work to republish. Corrupt records are named in skipped[] instead of failing the call. It does not rank against live code and does not fetch the source site.",
  {
    query: z.string().optional().describe("Free text expanded through the pattern taxonomy and matched against note, app, tags, bound taxonomy ids, and selector; omit to list everything passing the filters"),
    host: z.string().optional().describe("Only references grabbed from this host, e.g. 'linear.app'"),
    owner: z.enum(["self", "third-party"]).optional().describe("Only the user's own product, or only third-party sites"),
    tags: z.array(z.string()).optional().describe("Only references carrying ALL of these tags"),
    include_html: z.boolean().optional().describe("Return each record's captured markup verbatim. Off by default: browsing a corpus of other people's work should not hand back their markup as a side effect of looking at it. Ask for it when you are actually reading the structure.")
  },
  async ({ query, host, owner, tags, include_html }) => {
    try {
      var found = searchReferences({ query, host, owner, tags });
      return {
        content: [{
          type: "text" as const,
          // `image.file` on the record is a bare filename, which is the right
          // thing to STORE — the corpus stays relocatable. A caller that wants
          // to show the picture needs a path it can open, so it is resolved here
          // rather than baked into the record.
          //
          // The path is nested INSIDE `display`, alongside the credit, and that
          // nesting is the point: this corpus holds other people's work, and a
          // caller that reaches for the picture has to carry the attribution out
          // with it. A sibling `image_path` would let the credit be dropped by
          // omission, which is exactly how it would be dropped.
          text: JSON.stringify({
            total: found.total,
            corpus_size: found.corpus_size,
            skipped: found.skipped,
            // A search that finds nothing and says only `total: 0` is where this
            // feature dead-ends for the person it was built for — someone who
            // asked for "examples of a scrolling mouse cue in a hero" and has no
            // way to tell an EMPTY corpus from a MISSED query. They are different
            // situations with different answers, so they get different sentences.
            next_step: found.total > 0
              ? undefined
              : found.corpus_size === 0
                ? "The pattern corpus is empty — nothing has been captured yet. Fill it by browsing a site with `start_grab_session` "
                  + "(pass `proxy_target` for a third-party site), selecting the element you want, draining it with `get_grabbed_elements`, "
                  + "and storing it with `capture_reference`. Then this search has something to find."
                : "Nothing matched, but the corpus is not empty. `vocabulary` lists the taxonomy ids, hosts and tags actually present "
                  + "— every one of them returns at least one record, so re-query with those rather than guessing.",
            vocabulary: found.vocabulary,
            notice: found.results.some((result) => result.reference.owner === "third-party")
              ? THIRD_PARTY_NOTICE
              : undefined,
            // The standing notice covers looking. This one fires only when
            // someone else's MARKUP is actually in the response, which is the
            // moment the distinction stops being abstract — and it names the
            // hosts, because "some of this is third-party" is not something a
            // caller can act on.
            markup_notice: include_html
              && found.results.some((result) => result.reference.owner === "third-party" && result.reference.html)
              ? "This response contains markup authored by "
                + Array.from(new Set(found.results
                    .filter((result) => result.reference.owner === "third-party" && result.reference.html)
                    .map((result) => result.reference.host))).sort().join(", ")
                + ". Read it to understand how the pattern is built; write your own implementation. Do not paste it into the user's project."
              : undefined,
            results: found.results.map((result) => ({
              ...result,
              // SHOW and COPY are different acts and this is where they were the
              // same call. Spreading the record handed back `html` — another
              // site's authored markup, verbatim — to anyone who so much as
              // listed the corpus. Nothing in a browse needs it: the picture is
              // what makes a pattern pickable, and map_reference_to_tokens reads
              // `styles` from the record server-side, so the whole
              // show-it-then-translate-it path runs without the markup ever
              // leaving here.
              //
              // It is omitted rather than removed from storage. The markup is
              // what a reader needs to understand a structure, and this corpus
              // is local to the user; the boundary is about DEFAULTS and intent,
              // not about denying access to files they own. include_html makes
              // taking it a thing a caller decides to do instead of a thing that
              // happens to them — and `html_available` is what keeps that from
              // being a hidden field, since a caller cannot ask for markup it
              // does not know is there.
              // `html_truncated` leaves with the html it describes. On its own,
              // beside no markup, it is a flag about a field that is not there.
              reference: include_html
                ? result.reference
                : (function() {
                    var visible: Record<string, unknown> = { ...result.reference };
                    delete visible.html;
                    delete visible.html_truncated;
                    return visible;
                  })(),
              html_available: typeof result.reference.html === "string" && result.reference.html.length > 0,
              html_truncated: result.reference.html_truncated === true,
              display: {
                ...referenceAttribution(result.reference),
                // Existence is checked, not assumed. The record says an image was
                // attached; the file is what a consumer actually opens, and the
                // two come apart — a PNG removed out of band, a corpus copied
                // without its sidecars, a takedown that could not unlink one
                // image. Handing back a path to a file that is not there is the
                // same false all-clear the takedown path refuses to give.
                //
                // isFile(), not existsSync(): the one failure this path already
                // knows about leaves a DIRECTORY at the image path (that is how
                // an unlink comes back EPERM/EISDIR in the first place), and
                // existsSync answers true for it. The consumer then opens a
                // directory expecting a PNG. Anything that is not a regular file
                // is nothing, including a dangling symlink, which is why the
                // stat is not lstat.
                image_path: result.reference.image
                  && isReadableFile(referenceImagePath(result.reference.ref_id))
                  ? referenceImagePath(result.reference.ref_id)
                  : null
              }
            }))
          }, null, 2)
        }]
      };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "forget_references",
  "Remove stored patterns from the local corpus — one by ref_id, or every pattern captured from a site. This is the takedown path: if a site asks that their design work not be kept, `forget_references({ host: 'their.site', confirm: true })` removes every record and every rendered thumbnail from that host in one call. Host matching is exact plus subdomains ('linear.app' takes 'app.linear.app', never 'notlinear.app'; an IP address matches only itself), and a host-wide removal requires confirm:true because it is not reversible — there is no trash. The refusal names the ref_ids it would remove: pass them back as expected_ref_ids to pin the removal to what you were shown, and anything that appeared since is reported in appeared_since_preview[] rather than deleted. Returns the ref_ids actually removed, so a partial result is visible rather than assumed; records whose JSON could not be parsed are reported in skipped[] and left on disk rather than counted as cleared, and records that could not be deleted are reported separately in failed[]. Local only: it deletes files under the reference home and contacts nobody.",
  {
    ref_id: z.string().optional().describe("Remove exactly this one reference. Supply this or host."),
    host: z.string().optional().describe("Remove every reference captured from this host and its subdomains, e.g. 'linear.app'"),
    confirm: z.boolean().optional().describe("Required when removing by host — the removal is permanent"),
    expected_ref_ids: z.array(z.string()).optional().describe("The ref_ids the confirmation prompt listed. Supplying them pins the removal to that set: anything matching the host that appeared since is reported, not deleted.")
  },
  async ({ ref_id, host, confirm, expected_ref_ids }) => {
    try {
      if (ref_id && host) {
        throw new Error("supply ref_id or host, not both — a host-wide removal is not a filter on one record");
      }
      if (ref_id) {
        // The same shape as the host path, including failed[]. This branch used
        // to let a delete error fall through to the outer catch, so an image
        // that would not unlink came back as free text with isError — the
        // caller could see that something went wrong but not, structurally,
        // which record still needs a human. The two modes answer the same
        // question and must answer it the same way.
        var gone = false;
        var oneFailed: Array<{ ref_id: string; reason: string }> = [];
        try {
          gone = deleteReference(ref_id);
        } catch (error) {
          oneFailed.push({ ref_id: ref_id, reason: (error as Error).message });
        }
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              host: null,
              removed: gone ? [ref_id] : [],
              skipped: [],
              failed: oneFailed,
              appeared_since_preview: [],
              note: oneFailed.length
                ? "NOT removed — see failed[]. The record was left in place so this can be retried."
                : gone
                  ? "Removed, including its thumbnail."
                  : "No reference with that ref_id; nothing was removed."
            }, null, 2)
          }],
          isError: oneFailed.length > 0
        };
      }
      if (!host) throw new Error("supply ref_id or host");
      if (confirm !== true) {
        // Not ceremony: the caller is usually an agent acting on a sentence a
        // human typed, and "clear out linear" should not be one inferred
        // argument away from erasing a corpus that took real browsing to build.
        // referencesForHost, not searchReferences: search filters on an EXACT
        // host and the takedown includes subdomains, so the two disagreed and
        // the prompt undercounted what confirming would actually remove.
        //
        // The ids are named, not just counted, so the confirming call can pin
        // itself to this answer — the two calls each read the directory for
        // themselves, and a capture landing in between otherwise widens the
        // removal past what was authorised without saying so.
        var preview = referencesForHost(host);
        throw new Error(
          "Removing every reference from " + host + " is permanent and there is no trash. "
          + preview.removed.length + " record(s) would be removed"
          + (preview.removed.length ? " (" + preview.removed.join(", ") + ")" : "")
          + (preview.skipped.length
            ? ", and " + preview.skipped.length + " unreadable record(s) would be left on disk"
            : "")
          + ". Call again with confirm:true, and pass expected_ref_ids to pin the removal to exactly these records."
        );
      }
      var result = deleteReferencesByHost(host, expected_ref_ids);
      // A verification that could not RUN is not a verification that passed.
      // Without this clause `cleared` is computed from four arrays that a failed
      // post-sweep re-read leaves empty for the wrong reason, so an unreadable
      // reference directory answers with the same silence as a clean one.
      var cleared = !result.skipped.length && !result.failed.length
        && !result.appeared_since_preview.length && !result.still_present.length
        && !result.verification_failed;
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            ...result,
            note: "Removed " + result.removed.length + " record(s) and their thumbnails. "
              + (result.skipped.length
                ? result.skipped.length + " record(s) could not be read and were left on disk. " : "")
              + (result.failed.length
                ? result.failed.length + " record(s) could not be removed (see failed[]). " : "")
              + (result.appeared_since_preview.length
                ? result.appeared_since_preview.length + " record(s) from this host appeared after the "
                  + "preview and were NOT removed (see appeared_since_preview[]); call again to take them. " : "")
              + (result.still_present.length
                ? result.still_present.length + " record(s) from this host are STILL on disk after "
                  + "the sweep (see still_present[]); call again. " : "")
              // The removals above still happened — this says the CHECK on them
              // did not, which is a different sentence from "records were left
              // behind" and must not be collapsed into it.
              + (result.verification_failed
                ? "The post-sweep verification could not run (" + result.verification_failed
                  + "), so whether anything from this host is still on disk is UNKNOWN, not clear. "
                  + "Re-run this call once the reference directory is readable. " : "")
              // Reported, but it does not make the host un-cleared: an unreadable
              // index leaves no record behind. The directory scan finds them all.
              //
              // It does NOT say "and was rebuilt". The rebuild happens inside
              // deleteReference, so a run that matched nothing rebuilds nothing,
              // and this sentence was telling the caller a repair had happened on
              // exactly the runs where it had not.
              + (result.index_unreadable
                ? "The index could not be read; every record was found by scanning the "
                  + "directory, so none was hidden by it, and the next capture or removal "
                  + "rebuilds it. " : "")
              // An unpinned removal has no baseline, so it cannot report what
              // appeared mid-sweep — `appeared_since_preview` is empty because
              // nothing was compared, not because nothing arrived. Saying so is
              // the difference between a caller trusting an empty field and
              // knowing it was never filled in.
              + (Array.isArray(expected_ref_ids)
                ? ""
                : "This removal was not pinned to a preview (no expected_ref_ids), so anything "
                  + "captured from this host while it ran was removed without being reported "
                  + "separately. ")
              + (cleared ? "" : "This host is NOT fully cleared.")
          }, null, 2)
        }]
      };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "map_reference_to_tokens",
  "Translate a captured pattern's raw literals (font-size: 64px, color: rgb(247,248,248)) onto the project's own design tokens, so generated code uses the user's type ramp and palette instead of another site's values. Pure and deterministic — no model, no network. Colours compare by RGBA distance (exact at 0, near under 12; alpha counts), lengths normalize to px at root 16 (near under 2px), unitless numbers near within 1%, font families compare on the first family. A property with a known token family (font-size, line-height, gap, radius, …) only ever binds inside that family: if the closest token by value belongs to another ramp, the result is a gap naming it, not a binding. Winners are ordered by distance, then family fit, then shortest and lexicographic token path. Percent and viewport units, unparseable colour syntaxes, shadows, gradients, and other unmatchable classes become gaps with a stated reason — never a forced match. Broken token chains are reported in diagnostics whether or not anything else matched. A project with no tokens is not an error: every property returns as a gap at coverage 0. It does not invent tokens and does not write code.",
  {
    ref_id: z.string().optional().describe("Captured reference to translate; its styles are the input. Supply this or captured."),
    captured: z.record(z.string()).optional().describe("Raw CSS property/value pairs to translate, if not using a stored ref_id"),
    design_file_path: z.string().optional().describe("Path to the project's DESIGN.md; its flattened tokens are the target vocabulary. Supply this or tokens."),
    tokens: z.array(z.any()).optional().describe("Flattened design tokens directly, if not reading a DESIGN.md"),
    properties: z.array(z.string()).optional().describe("Only map these CSS properties; omit to attempt every captured property"),
    thresholds: z.object({
      color: z.number().optional().describe("RGB distance for a near colour match, default 12"),
      length: z.number().optional().describe("Pixels for a near length match, default 2"),
      unitless: z.number().optional().describe("Relative difference for a near unitless match, default 0.01"),
      rootPx: z.number().optional().describe("Root font size used to normalize rem/em, default 16")
    }).optional().describe("Override the near-match thresholds")
  },
  async ({ ref_id, captured, design_file_path, tokens, properties, thresholds }) => {
    try {
      var source = captured;
      if (ref_id) {
        var stored = getReference(ref_id);
        if (!stored) throw new Error("No captured reference with ref_id " + ref_id + ". Run search_references to list what is stored.");
        source = stored.styles;
      }
      if (!source) throw new Error("Pass ref_id or captured — there is nothing to translate.");
      var vocabulary = tokens as FlattenedDesignToken[] | undefined;
      if (design_file_path) {
        vocabulary = readDesignMd(design_file_path, readSource).tokens;
      }
      if (!vocabulary) throw new Error("Pass design_file_path or tokens — there is no token vocabulary to map onto.");
      var mapped = mapReferenceToTokens(source, vocabulary, { properties, thresholds });
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({ ref_id: ref_id, coverage: mapped.coverage, ramps_used: mapped.ramps_used, bindings: mapped.bindings, gaps: mapped.gaps, diagnostics: mapped.diagnostics }, null, 2)
        }]
      };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "stop_grab_session",
  "Stop the current grab bridge and clear its queued selections.",
  {},
  async () => {
    try {
      var stopped = await stopGrabSession();
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify(stopped, null, 2)
        }]
      };
    } catch (err) {
      return {
        content: [{
          type: "text" as const,
          text: (err as Error).message
        }],
        isError: true
      };
    }
  }
);

server.tool(
  "get_page_template",
  "Read the page-scoped template slots from the active grab session's DESIGN.md and merge the overlay's latest selector validation. fixed/flexible roles and allowedTokens are cooperative advisory metadata: display labels only, not enforced.",
  {
    page: z.string().min(1).describe("Page pathname, matching location.pathname")
  },
  async ({ page }) => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(getPageTemplate(page), null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "set_template_slot",
  "Persist an array of page-scoped template slots in one batched DESIGN.md update. fixed/flexible roles and allowedTokens are cooperative advisory metadata: display labels only, not enforced.",
  {
    page: z.string().min(1).describe("Page pathname, matching location.pathname"),
    template_id: z.string().min(1).optional().default("default").describe("Template identifier; defaults to default"),
    slots: z.array(z.object({
      slotId: z.string().min(1),
      selector: z.string().min(1),
      role: z.enum(["fixed", "flexible"])
    }).strict()).describe("All template slots to persist in this batched call")
  },
  async ({ page, template_id, slots }) => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(setTemplateSlots(page, template_id, slots), null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "list_templates",
  "List templates and their registered page pathnames from the active grab session. Template permissions and allowedTokens are cooperative advisory metadata: display labels only, not enforced.",
  {},
  async () => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(listTemplates(), null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "get_grab_layers",
  "Read the latest non-mutating layer-tree snapshot captured by the active local grab session. Any fixed/flexible permissions are cooperative advisory metadata: display labels only, not enforced.",
  {
    page: z.string().min(1).optional().describe("Optional page pathname; omit to list all latest page snapshots")
  },
  async ({ page }) => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(getGrabLayers(page), null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "move_grab_layer",
  "Queue a same-page layer reorder or reparent intent (previewed when measuredRects are supplied, otherwise proposed) without mutating the live page. Reparent moves a node to a different parent (toParentSelector); reorder keeps a single parentSelector. Permissions and fixed/flexible roles are cooperative advisory metadata: display labels only, not enforced; caller-supplied roles are rejected. Shadow-root and iframe boundaries are out of scope.",
  {
    operation: z.enum(["reorder", "reparent"]),
    page: z.string().min(1),
    parentSelector: z.string().min(1).optional().describe("Required for reorder — single parent"),
    fromParentSelector: z.string().min(1).optional().describe("Required for reparent — source parent"),
    toParentSelector: z.string().min(1).optional().describe("Required for reparent — destination parent"),
    fromIndex: z.number().int().min(0),
    toIndex: z.number().int().min(0),
    orderedSelectors: z.array(z.string().min(1)),
    baselineOrder: z.array(z.string().min(1)).optional(),
    toBaselineOrder: z.array(z.string().min(1)).optional(),
    selectionOrder: z.array(z.number().int().min(1)).optional(),
    measuredRects: z.array(z.object({ selector: z.string().min(1), x: z.number(), y: z.number(), width: z.number(), height: z.number() }).strict()),
    approximate: z.boolean(),
    domSnapshotHash: z.string().min(1),
    toDomSnapshotHash: z.string().min(1).optional(),
    fromSelector: z.string().min(1).optional(),
    role: z.never().optional().describe("Rejected: roles are never accepted from callers")
  },
  async (intent) => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(moveGrabLayer(intent), null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "get_grab_operation",
  "Read or update one durable grab change, list legacy reorder operations, or request the unified style+reorder batch. Applied/rejected/superseded changes leave the pending set.",
  {
    operation_id: z.string().min(1).optional().describe("Operation ID; omit to list all operations"),
    mark: z.enum(["applied", "rejected"]).optional().describe("Mark a previewed reorder or sent style change"),
    batch: z.boolean().optional().describe("Return the unified current batch of reorder and style records; cannot be combined with operation_id or mark")
  },
  async ({ operation_id, mark, batch }) => {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(getGrabOperation(operation_id, mark, batch), null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

// ── Tool 10: compose_system ─────────────────────────────────────────

server.tool(
  "compose_system",
  "Mix tokens from different design systems to create a custom composite. Example: Linear's colors + Stripe's typography.",
  {
    compositions: z.array(z.object({
      system: z.string().describe("Source design system ID"),
      group: z.string().describe("Token group to take (color, typography, spacing, radius, elevation, motion)")
    })).describe("Array of system-group pairs to compose"),
    format: z.enum(["dtcg", "css"]).optional().describe("Output format. Default: dtcg")
  },
  async ({ compositions, format }) => {
    if (!Array.isArray(compositions) || compositions.length === 0) {
      return refuseEmptyInput("Nothing to compose. Provide at least one {system, group} entry in 'compositions' — an empty composition yields a token set with no tokens in it.", { tool: "compose_system" });
    }
    var composed: Record<string, any> = {
      "$name": "Custom Composition",
      "$description": "Composed from: " + compositions.map(c => c.system + "/" + c.group).join(", ")
    };

    for (var comp of compositions) {
      var tokens = loadSystem(comp.system);
      if (!tokens) {
        return {
          isError: true,
          content: [{
            type: "text" as const,
            text: "System '" + comp.system + "' not found. Available: " + getAvailableSystemIds().join(", ")
          }]
        };
      }
      var filtered = filterTokensByGroup(tokens, comp.group);
      if (!filtered) {
        return {
          isError: true,
          content: [{
            type: "text" as const,
            text: "Token group '" + comp.group + "' not found in system '" + comp.system +
              "'. Groups available in '" + comp.system + "': " +
              tokenGroupsAvailable(tokens).join(", ")
          }]
        };
      }
      for (var key of Object.keys(filtered)) {
        if (key.startsWith("$")) continue;
        composed[key] = filtered[key];
      }
    }

    var fmt = format || "dtcg";
    var text: string;

    if (fmt === "css") {
      text = tokensToCSSByGroup(composed, "custom");
    } else {
      text = JSON.stringify(composed, null, 2);
    }

    return {
      content: [{
        type: "text" as const,
        text
      }]
    };
  }
);

// ── Tool 11: audit_page ────────────────────────────────────────────

server.tool(
  "audit_page",
  "Audit HTML/CSS against Raven's design quality standards. Checks typography (min 13px, weight 400+, modular-scale heading ratios, line-height consistency), accessibility (WCAG touch targets, alt text, contrast), responsive patterns (flexbox over grid, clamp sizing, max-width containers), style guide compliance (CSS custom properties, no bare hex), and visual rhythm (4/8px spacing grid, tight spacing scale, palette size). Pass containerMaxWidth (your design system's canonical container token, in px) to make the max-width check token-aware — it then flags containers that diverge from your system (too narrow OR too wide) instead of a generic 1200px heuristic. Returns pass/fail per check with specific fix instructions." + ((remote || isRemoteRuntime()) ? " NOTE: the url argument is REJECTED on this hosted (remote) endpoint - pass html instead." : ""),
  {
    html: z.string().optional().describe("The full HTML content of the page to audit"),
    url: z.string().optional().describe((remote || isRemoteRuntime()) ? "REJECTED on this hosted (remote) endpoint; pass html instead. (Local/stdio: Raven launches headless chromium, renders the page, and audits the RENDERED DOM.)" : "If set, Raven launches headless chromium, renders the page, and audits the RENDERED DOM."),
    scroll_settle: z.boolean().optional().describe("Before capturing, step through the page with short pauses so IntersectionObserver/whileInView reveals fire, then return to the top and settle. Also plays preload=none videos. Prevents blank-section false positives."),
    interactions: z.array(z.object({
      selector: z.string(),
      event: z.enum(["hover", "click", "focus"]),
      delay_ms: z.number()
    })).optional().describe("Before capturing, fire each interaction in order (hover/click/focus the selector, then wait delay_ms). Captures the resulting dynamic state — e.g. an on-hover theme-toggle wash invisible to a static screenshot."),
    viewport: z.object({ w: z.number(), h: z.number() }).optional(),
    strict: z.boolean().optional().describe("Strict mode — also flags warnings as failures. Default: false"),
    containerMaxWidth: z.number().optional().describe("Your design system's canonical content-container width in px (e.g. 1152). When set, the responsive/max-width check flags divergence from this token instead of using the generic 1200px heuristic."),
    adversarial_verify: z.boolean().optional().describe("After generating findings, independently re-check each against the live DOM/network and tag it confirmed / likely-artifact / inconclusive. Surfaces a debunked_count."),
    compact: z.boolean().optional().describe("Return only the decision-grade signal — score, grade, summary, errors, warnings, fix_priority — and drop the embedded base64 screenshot and the passes list (replaced by passes_count). Default false. Use when the full payload would blow the tool-result budget.")
  },
  async function({ html, url, scroll_settle, interactions, viewport, strict, containerMaxWidth, adversarial_verify, compact }) {
    // Blank markup is not a page. Most of the 13 checks pass VACUOUSLY on no
    // content ("all font sizes >= 13px" over zero elements), so an empty
    // string scored 77/C — a grade about nothing.
    if (html !== undefined && html !== null && isBlankString(html) && !url) {
      return refuseEmptyInput("No markup to audit. Provide non-empty 'html', or a 'url' to capture — blank markup cannot be scored, and is not a pass.", { tool: "audit_page" });
    }
    var issues: Array<{ severity: "error" | "warning"; rule: string; message: string; fix: string }> = [];
    var passes: string[] = [];
    var capMeta: any = null;
    var videoArtifacts: any[] = [];
    var isStrict = strict || false;

    if (url !== undefined && url !== null) {
      try {
        var cap = await capturePage(url, { scroll_settle: scroll_settle, interactions: interactions, viewport: viewport });
        html = cap.renderedHtml;
        capMeta = { url: url, viewport: cap.viewport, scrolledToBottom: cap.scrolledToBottom, animationsSettled: cap.animationsSettled, captureScrollY: cap.captureScrollY, capture_warnings: cap.capture_warnings, screenshot_bytes: cap.screenshotBase64 };
        if (cap.videoArtifacts !== undefined && cap.videoArtifacts !== null) {
          videoArtifacts = cap.videoArtifacts;
        }
      } catch (e) {
        if (e instanceof CaptureUnavailableError) {
          return {
            content: [{
              type: "text" as const,
              text: "Playwright chromium not available. Run: npx playwright install chromium"
            }]
         ,
            isError: true as const
          };
        }
        throw e;
      }
    }

    if (html === undefined || html === null) {
      return {
        content: [{
          type: "text" as const,
          text: "Provide either html or url"
        }]
     ,
        isError: true as const
      };
    }

    // ── Run the shared page-check rule engine (same checks audit_url uses)
    var pageCheckResult = runPageChecks(html, { containerMaxWidth: containerMaxWidth });
    for (var pcPass of pageCheckResult.passes) passes.push(pcPass);
    for (var pcIssue of pageCheckResult.issues) issues.push(pcIssue);

    var errors = issues.filter(function(i) { return i.severity === "error"; });
    var warnings = issues.filter(function(i) { return i.severity === "warning"; });
    var totalChecks = passes.length + issues.length;
    var failCount = isStrict ? issues.length : errors.length;

    var result: any = {
      score: Math.round(((totalChecks - failCount) / totalChecks) * 100),
      grade: failCount === 0 ? "A" : failCount <= 2 ? "B" : failCount <= 4 ? "C" : "D",
      summary: passes.length + "/" + totalChecks + " checks passed" + (failCount > 0 ? " — " + failCount + " issues to fix" : " — all clear"),
      passes: passes,
      errors: errors,
      warnings: isStrict ? warnings.map(function(w) { return Object.assign({}, w, { severity: "error" as const }); }) : warnings,
      fix_priority: errors.concat(warnings).map(function(i) { return i.rule + ": " + i.fix; })
    };

    if (capMeta !== null) {
      result.capture = capMeta;
      result.capture_warnings = capMeta.capture_warnings;
      result.unloaded_video_artifacts = videoArtifacts;
      if (videoArtifacts.length > 0) {
        var notes: string[] = [];
        for (var videoArtifact of videoArtifacts) {
          var artifactSelector = "video";
          if (videoArtifact.selector !== undefined && videoArtifact.selector !== null) {
            artifactSelector = videoArtifact.selector;
          }
          notes.push("unloaded-video-artifact: " + artifactSelector + " rendered blank because preload=none; not a visual defect");
        }
        result.notes = notes;
      }
    }

    if (adversarial_verify === true) {
      var findings: VerifiableFinding[] = [];
      var findingTargets: any[] = [];

      for (var errorIndex = 0; errorIndex < result.errors.length; errorIndex++) {
        var errorIssue = result.errors[errorIndex];
        findings.push({
          key: errorIssue.rule + ":" + errorIndex,
          kind: "issue",
          rule: errorIssue.rule,
          message: errorIssue.message
        });
        findingTargets.push(errorIssue);
      }

      for (var warningIndex = 0; warningIndex < result.warnings.length; warningIndex++) {
        var warningIssue = result.warnings[warningIndex];
        findings.push({
          key: warningIssue.rule + ":" + warningIndex,
          kind: "issue",
          rule: warningIssue.rule,
          message: warningIssue.message
        });
        findingTargets.push(warningIssue);
      }

      if (result.unloaded_video_artifacts !== undefined && result.unloaded_video_artifacts !== null) {
        for (var artifactIndex = 0; artifactIndex < result.unloaded_video_artifacts.length; artifactIndex++) {
          var videoArtifactForVerify = result.unloaded_video_artifacts[artifactIndex];
          var videoSelector = "video";
          if (videoArtifactForVerify.selector !== undefined && videoArtifactForVerify.selector !== null) {
            videoSelector = videoArtifactForVerify.selector;
          }
          findings.push({
            key: "video:" + videoSelector,
            kind: "video-artifact",
            rule: "video",
            message: "Video rendered blank (preload=none — unloaded-video-artifact)",
            selector: videoSelector
          });
          findingTargets.push(videoArtifactForVerify);
        }
      }

      var verificationResults: any[] = [];
      try {
        verificationResults = await verifyFindings(
          { url: url, html: (url !== undefined && url !== null ? undefined : html) },
          findings,
          { viewport: viewport }
        );
      } catch (verifyError) {
        var verifyErrorMessage = verifyError instanceof Error ? verifyError.message : String(verifyError);
        for (var unavailableIndex = 0; unavailableIndex < findings.length; unavailableIndex++) {
          verificationResults.push({
            key: findings[unavailableIndex].key,
            verdict: "inconclusive",
            evidence: "adversarial verification unavailable: " + verifyErrorMessage
          });
        }
      }

      if (!Array.isArray(verificationResults)) {
        verificationResults = [];
      }

      var debunkedCount = 0;
      var confirmedCount = 0;
      var inconclusiveCount = 0;
      var verificationWarnings: string[] = [];

      for (var verifyIndex = 0; verifyIndex < findings.length; verifyIndex++) {
        var verification = verificationResults[verifyIndex];
        var verdict = "inconclusive";
        var evidence = "";
        if (verification !== undefined && verification !== null) {
          if (verification.verdict === "confirmed" || verification.verdict === "likely-artifact" || verification.verdict === "inconclusive") {
            verdict = verification.verdict;
          }
          if (verification.evidence !== undefined && verification.evidence !== null) {
            evidence = verification.evidence;
          }
          if (Array.isArray(verification.warnings)) {
            for (var verificationWarningIndex = 0; verificationWarningIndex < verification.warnings.length; verificationWarningIndex++) {
              var verificationWarning = verification.warnings[verificationWarningIndex];
              if (verificationWarnings.indexOf(verificationWarning) === -1) {
                verificationWarnings.push(verificationWarning);
              }
            }
          }
        }

        var findingTarget = findingTargets[verifyIndex];
        if (findingTarget !== undefined && findingTarget !== null) {
          findingTarget.verdict = verdict;
          if (findings[verifyIndex].kind === "issue") {
            findingTarget.verification_evidence = evidence;
          }
        }

        if (verdict === "likely-artifact") {
          debunkedCount++;
        } else if (verdict === "confirmed") {
          confirmedCount++;
        } else {
          inconclusiveCount++;
        }
      }

      result.adversarial_verification = {
        debunked_count: debunkedCount,
        confirmed_count: confirmedCount,
        inconclusive_count: inconclusiveCount,
        total: findings.length,
        warnings: verificationWarnings
      };
      result.summary = result.summary + " — " + debunkedCount + " likely artifacts (adversarially debunked)";
    }

    const payload = compact === true ? compactAuditPage(result) : result;
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(payload, null, 2)
      }]
    };
  }
);

// ── Tool 11b: score_page ───────────────────────────────────────────────────

server.tool(
  "score_page",
  "Score an HTML/CSS page across 7 design categories (Structure, Typography, Color & palette, Spacing & rhythm, Accessibility, Responsive layout, Design tokens), each rated 0–10. Scores are derived deterministically from the same checks as audit_page — no browser required." + ((remote || isRemoteRuntime()) ? " Pass html directly; the url argument is REJECTED on this hosted (remote) endpoint." : " Pass html directly, or pass url to have Raven launch headless chromium, render the page, and score the RENDERED DOM.") + " Also returns the same overall 0–100 score and A–D grade audit_page produces, the weakest category, and the three categories Raven does not mechanically assess (brand, conversion, motion) with guidance on which tools to use for those.",
  {
    html: z.string().optional().describe("The full HTML content of the page to score."),
    url: z.string().optional().describe((remote || isRemoteRuntime()) ? "REJECTED on this hosted (remote) endpoint; pass html instead. (Local/stdio: Raven launches headless chromium, renders the page, and scores the RENDERED DOM.)" : "If set, Raven launches headless chromium, renders the page, and scores the RENDERED DOM."),
    strict: z.boolean().optional().describe("Strict mode — count warnings as failures in the overall score. Default: false."),
    containerMaxWidth: z.number().optional().describe("Your design system's canonical content-container width in px (e.g. 1152). Forwarded to the responsive/max-width check.")
  },
  async function({ html, url, strict, containerMaxWidth }) {
    var captureWarnings: string[] = [];
    var scoreContrast: Awaited<ReturnType<typeof auditContrastUrl>> | undefined;
    var contrastFailure: string | null = null;
    if (url !== undefined && url !== null) {
      try {
        var cap = await capturePage(url, {});
        html = cap.renderedHtml;
        captureWarnings = cap.capture_warnings;
        try {
          scoreContrast = await auditContrastUrl(url);
        } catch (contrastError) {
          // A programming error is NOT a degrade. TypeError/ReferenceError/RangeError
          // out of the contrast path mean a bug in Raven, not an unavailable browser,
          // and laundering one into a warning is how a real defect ships silently.
          // Everything else (browser unavailable, capacity busy, navigation failure)
          // degrades, per the reasoning below.
          if (contrastError instanceof PathRefused ||
              contrastError instanceof TypeError ||
              contrastError instanceof ReferenceError ||
              contrastError instanceof RangeError) {
            throw contrastError;
          }
          // Contrast here is a supplementary enrichment: the rendered-DOM scorer
          // already has everything it needs to answer. EVERY contrast failure
          // degrades, not just CaptureUnavailableError. Narrowing this to one error
          // class is what made "Hosted browser capacity busy" - which src/contrast.ts
          // now deliberately stops laundering into CaptureUnavailableError - a hard
          // failure of score_page (one of the anonymous 45, and reviewer positive
          // case P4) under exactly the concurrency the reviewer's run produces.
          // src/audit-url.ts:425 already degrades on any error; two callers of one
          // rule disagreeing is the drift class this repo keeps paying for.
          contrastFailure = contrastError instanceof Error ? contrastError.message : String(contrastError);
          captureWarnings = captureWarnings.concat([
            "contrast audit skipped: " + contrastFailure
          ]);
        }
      } catch (e) {
        if (e instanceof CaptureUnavailableError) {
          return {
            content: [{
              type: "text" as const,
              text: "Playwright chromium not available. Run: npx playwright install chromium"
            }]
         ,
            isError: true as const
          };
        }
        throw e;
      }
    }

    if (html === undefined || html === null || html.trim() === "") {
      return {
        content: [{
          type: "text" as const,
          text: "Provide either html or url"
        }]
     ,
        isError: true as const
      };
    }
    const result: any = scorePage(html, {
      strict,
      containerMaxWidth,
      contrastRows: typeof scoreContrast === "undefined" ? undefined : scoreContrast.rows,
    });
    if (result && typeof result.contrast === "object" && result.contrast !== null) {
      // scorePage() is handed NO contrast rows when the contrast pass failed, and an
      // empty row set is indistinguishable there from a page whose every row passed:
      // it reports pass 0 / fail 0 / indeterminate 0 and the note "No contrast rows
      // were indeterminate." That is a clean contrast result for a check that never
      // ran - a false all-clear, and precisely the "did not produce correct results"
      // shape. The scorer cannot tell the two apart (absent rows carry no reason), so
      // the caller that KNOWS the pass failed says so, here, without changing
      // scorePage()'s signature or what any other caller sees.
      if (typeof scoreContrast === "undefined") {
        // The reason differs, the falsehood does not: html mode never renders a page,
        // so no contrast pass is attempted at all, and reporting 0/0/0 there is the
        // same false all-clear as reporting it after a failed pass.
        var contrastReason = contrastFailure !== null
          ? contrastFailure
          : "score_page assesses contrast only in url mode (it needs a rendered page with real backdrops); this call scored supplied html.";
        result.contrast = {
          assessed: false,
          pass_count: null,
          fail_count: null,
          indeterminate_count: null,
          note: "Contrast was NOT assessed for this page: " + contrastReason +
            " The score above reflects the non-contrast checks only. Run audit_contrast for a contrast verdict.",
        };
      } else {
        result.contrast.assessed = true;
      }
    }
    if (url !== undefined && url !== null) {
      result.capture_warnings = captureWarnings;
    }
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(result, null, 2)
      }]
    };
  }
);

server.tool(
  "audit_asset_integrity",
  "Detect PNG exports whose content is sliced/cut off at the bottom edge (e.g. a Figma export that ended mid-form). Dimension/ratio checks cannot catch cut content inside a correctly-sized file; this measures per-pixel luminance variance in the bottom strip — uniform background = clean, high-variance UI content running into the edge = likely-sliced. Accepts filesystem paths to PNGs.",
  { image_paths: z.array(z.string()).describe("Filesystem paths to PNG files to check for sliced/cut-off bottom content.") },
  async function({ image_paths }) {
    var results = await auditAssetIntegrity(image_paths || [], {}, readImage);
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "audit_asset_integrity", results: results }, null, 2) }] };
  }
);

server.tool(
  "audit_device_frame",
  "Detect cropped content in device-mockup frames (phone/MacBook screenshots, app-preview clips). Three checks: (1) GEOMETRY — call with `frames` (container box + intrinsic media size + object-fit/position; call with NO args for a DevTools snippet) to flag object-fit:cover crop loss when the frame's aspect ratio ≠ the media's; (2) MOTION — pass `clips` (first/last frame PNG paths) to detect baked-in pan/zoom (Ken Burns) that drifts the composition; (3) EDGE — pass `edge_frames` (PNG paths) to flag content truncated at a frame edge. Catches the exact failure where a 16:9 clip in a 1.82-AR screen cutout silently slices the bottom, or a Ken-Burns-zoomed source crops content.",
  {
    frames: z.array(z.object({
      selector: z.string(),
      container: z.object({ w: z.number(), h: z.number() }),
      media: z.object({ w: z.number(), h: z.number() }),
      objectFit: z.enum(["fill", "cover", "contain", "none", "scale-down"]).optional(),
      objectPosition: z.object({ x: z.number(), y: z.number() }).optional()
    })).optional().describe("Device-frame geometry samples (from the DevTools snippet): container box + intrinsic media size + computed object-fit/position. Flags object-fit:cover crop loss."),
    clips: z.array(z.object({
      label: z.string(),
      first_frame: z.string(),
      last_frame: z.string()
    })).optional().describe("Per-clip first/last frame PNG file paths — detects baked-in pan/zoom (Ken Burns)."),
    edge_frames: z.array(z.object({
      label: z.string(),
      frame: z.string()
    })).optional().describe("Frame PNG file paths to check for content truncated at a frame edge (reuses edge-symmetry).")
  },
  async ({ frames, clips, edge_frames }) => {
    var hasFrames = Array.isArray(frames) && frames.length > 0;
    var hasClips = Array.isArray(clips) && clips.length > 0;
    var hasEdges = Array.isArray(edge_frames) && edge_frames.length > 0;

    if (!hasFrames && !hasClips && !hasEdges) {
      var snippet = "// Paste into DevTools console on the page whose device frames you want to audit.\n" +
        "// Copies {frames} JSON to clipboard — pass it back to audit_device_frame.\n" +
        "(() => {\n" +
        "  const frac = (v) => {\n" +
        "    if (!v) return 0.5;\n" +
        "    if (v.endsWith('%')) return parseFloat(v) / 100;\n" +
        "    if (v === 'left' || v === 'top') return 0;\n" +
        "    if (v === 'right' || v === 'bottom') return 1;\n" +
        "    return 0.5;\n" +
        "  };\n" +
        "  const pick = el => {\n" +
        "    const r = el.getBoundingClientRect();\n" +
        "    const cs = getComputedStyle(el);\n" +
        "    const isVideo = el.tagName === 'VIDEO';\n" +
        "    const mw = isVideo ? el.videoWidth : el.naturalWidth;\n" +
        "    const mh = isVideo ? el.videoHeight : el.naturalHeight;\n" +
        "    const op = (cs.objectPosition || '50% 50%').split(/\\s+/);\n" +
        "    const cls = (el.className && typeof el.className === 'string') ? el.className.trim().split(/\\s+/).slice(0,2).join('.') : '';\n" +
        "    const sel = el.id ? '#' + el.id : el.tagName.toLowerCase() + (cls ? '.' + cls : '');\n" +
        "    return {\n" +
        "      selector: sel,\n" +
        "      container: { w: Math.round(r.width), h: Math.round(r.height) },\n" +
        "      media: { w: mw, h: mh },\n" +
        "      objectFit: cs.objectFit || 'fill',\n" +
        "      objectPosition: { x: frac(op[0]), y: frac(op[1] || op[0]) }\n" +
        "    };\n" +
        "  };\n" +
        "  const all = [...document.querySelectorAll('img, video')]\n" +
        "    .filter(el => { const r = el.getBoundingClientRect(); return r.width > 8 && r.height > 8; })\n" +
        "    .map(pick)\n" +
        "    .filter(f => f.media.w > 0 && f.media.h > 0);\n" +
        "  const out = { frames: all };\n" +
        "  try { copy(JSON.stringify(out)); console.log('\\u2713 copied to clipboard \\u2014 ' + all.length + ' device frames'); } catch (_) { console.log(JSON.stringify(out)); }\n" +
        "  return out;\n" +
        "})();";
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            instructions: "Paste the snippet below into DevTools console on your rendered page. It copies a {frames} JSON blob (every <img>/<video> with its container box, intrinsic media size, and object-fit/position) to your clipboard. Call audit_device_frame again with that JSON to flag object-fit:cover crop loss. For pan/zoom and edge-truncation checks, pass `clips`/`edge_frames` with PNG frame paths instead.",
            snippet: snippet,
            example_call: "audit_device_frame({ frames: [...] })  // or { clips: [{label, first_frame, last_frame}] } / { edge_frames: [{label, frame}] }"
          }, null, 2)
        }]
      };
    }

    var frameVerdicts = hasFrames ? auditDeviceFrames(frames as any) : [];
    var clipVerdicts = hasClips
      ? await auditClipMotion((clips as any[]).map(function (c) { return { label: c.label, firstFramePath: c.first_frame, lastFramePath: c.last_frame }; }), {}, readImage)
      : [];
    var edgeVerdicts = hasEdges
      ? await auditFrameEdges((edge_frames as any[]).map(function (e) { return { label: e.label, framePath: e.frame }; }), {}, readImage)
      : [];

    var croppedCount = frameVerdicts.filter(function (v) { return v.verdict === "cropped" || v.verdict === "distorted" || v.verdict === "letterboxed"; }).length;
    var movingCount = clipVerdicts.filter(function (v) { return v.verdict !== "static" && v.verdict !== "inconclusive"; }).length;
    var slicedCount = edgeVerdicts.filter(function (v) { return v.verdict === "likely-sliced"; }).length;

    var summary = "audit_device_frame — " +
      croppedCount + "/" + frameVerdicts.length + " frames cropped/distorted, " +
      movingCount + "/" + clipVerdicts.length + " clips with baked-in motion, " +
      slicedCount + "/" + edgeVerdicts.length + " frames edge-truncated";
    var unanalysed = [...clipVerdicts, ...edgeVerdicts].filter(function (v) { return v.verdict === "inconclusive"; }).length;
    if (unanalysed > 0) summary += "; " + unanalysed + " not analysed (inconclusive), so this is not a clean result";

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ tool: "audit_device_frame", frames: frameVerdicts, clips: clipVerdicts, edge_frames: edgeVerdicts, summary }, null, 2)
      }]
    };
  }
);

server.tool(
  "audit_contract",
  "Verify a wire contract (token list / field set / schemaVersion) is identical across N independent source files (iOS Swift, proxy JS, Android Kotlin). Flags missing/inconsistent tokens, schemaVersion drift, and prefix-ordering bugs (a contained token matched before the longer one). BLOCK/PASS verdict.",
  {
    contract_spec: z.object({
      mode: z.enum(["tokens", "envelope"]).optional(),
      tokens: z.array(z.string()).optional(),
      fields: z.array(z.string()).optional(),
      schemaVersionPattern: z.string().optional()
    }),
    file_paths: z.array(z.string())
  },
  async function({ contract_spec, file_paths }) {
    // An empty contract over zero files is not a PASS. auditContract's verdict is
    // computed from the tokens it FAILED to match, so nothing-against-nothing
    // returns verdict:"PASS" — an affirmative claim about a contract nobody checked.
    if (!Array.isArray(file_paths) || file_paths.length === 0) {
      return refuseEmptyInput("No files to check. Provide a non-empty 'file_paths' array — a contract verified against zero source files cannot PASS.", { tool: "audit_contract" });
    }
    var specTokens = (contract_spec && Array.isArray(contract_spec.tokens)) ? contract_spec.tokens : [];
    var specFields = (contract_spec && Array.isArray(contract_spec.fields)) ? contract_spec.fields : [];
    if (specTokens.length === 0 && specFields.length === 0 && isBlankString(contract_spec && contract_spec.schemaVersionPattern)) {
      return refuseEmptyInput("No contract to verify. Provide 'contract_spec.tokens', 'contract_spec.fields', or 'contract_spec.schemaVersionPattern' — an empty spec matches every file and PASSes vacuously.", { tool: "audit_contract" });
    }
    var files: Array<{ path: string; content: string }> = [];
    var read_warnings: string[] = [];

    for (var i = 0; i < file_paths.length; i++) {
      var path = file_paths[i];
      var content = "";
      try {
        content = readAllowedFile(path, MAX_SOURCE_BYTES).toString("utf8");
      } catch (error) {
        read_warnings.push(path + ": " + (error as Error).message);
      }
      files.push({ path: path, content: content });
    }

    var result = auditContract(contract_spec, files);
    if (read_warnings.length > 0) {
      result.verdict = "BLOCK";
      result.block_reasons = result.block_reasons.concat(read_warnings.map(function(warning) { return "not checked: " + warning; }));
    }
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "audit_contract", ...result, read_warnings }, null, 2) }] };
  }
);

server.tool(
  "audit_api_contract",
  "Run adversarial queries against a live endpoint and return per-query verdict (shape-valid / shape-invalid / confident-wrong / uncertain) vs an expected shape schema + per-query expectations. Catches responses that are shape-valid but wrong.",
  {
    endpoint_url: z.string(),
    queries: z.array(z.object({
      name: z.string(),
      method: z.enum(["GET", "POST"]).optional(),
      path: z.string().optional(),
      headers: z.record(z.string()).optional(),
      body: z.any().optional(),
      expect: z.object({
        contains: z.array(z.string()).optional(),
        equals: z.record(z.any()).optional()
      }).optional()
    })),
    expected_shape_schema: z.object({
      required: z.array(z.string()).optional(),
      types: z.record(z.enum(["string", "number", "boolean", "object", "array"])).optional()
    })
  },
  async function({ endpoint_url, queries, expected_shape_schema }) {
    var result = await runApiContract(endpoint_url, queries || [], expected_shape_schema || {});
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "audit_api_contract", ...result }, null, 2) }] };
  }
);

server.tool(
  "audit_parity",
  "Compare iOS vs Android element snapshots against a checklist of named spatial relationships (vertical centering, baseline/left alignment, equal gap/size, presence, truncation) and flag per-relation match/mismatch/uncertain — catches cross-platform layout drift like status text centered on one platform but top-aligned on the other. Provide ios+android {elements,viewport} snapshots and a checklist[].",
  { ios: z.object({ elements: z.array(z.object({ label: z.string().optional(), id: z.string().optional(), role: z.string().optional(), rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }) })), viewport: z.object({ w: z.number(), h: z.number() }) }), android: z.object({ elements: z.array(z.object({ label: z.string().optional(), id: z.string().optional(), role: z.string().optional(), rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }) })), viewport: z.object({ w: z.number(), h: z.number() }) }), checklist: z.array(z.object({ name: z.string(), a: z.string(), b: z.string().optional(), relation: z.enum(["present", "vertically-centered", "baseline-aligned", "left-aligned", "equal-gap", "equal-size", "same-truncation"]), tolerance: z.number().optional() })) },
  async function({ ios, android, checklist }) {
    // mismatch_count is computed by walking the checklist, so two empty snapshots
    // and an empty checklist return mismatch_count:0 — parity asserted over nothing.
    var iosEls = (ios && Array.isArray(ios.elements)) ? ios.elements : [];
    var androidEls = (android && Array.isArray(android.elements)) ? android.elements : [];
    if (iosEls.length === 0 || androidEls.length === 0) {
      return refuseEmptyInput("No elements to compare. Both 'ios.elements' and 'android.elements' must be non-empty — parity over an empty snapshot is not a match.", { tool: "audit_parity", ios_element_count: iosEls.length, android_element_count: androidEls.length });
    }
    if (!Array.isArray(checklist) || checklist.length === 0) {
      return refuseEmptyInput("No checklist to evaluate. Provide a non-empty 'checklist' of named relations — zero relations checked is not zero mismatches.", { tool: "audit_parity" });
    }
    var r = auditParity(ios, android, checklist || []);
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "audit_parity", ...r }, null, 2) }] };
  }
);

server.tool(
  "audit_ios_a11y",
  "Score an accessibility-enriched iOS element snapshot — missing accessibilityLabel/value/traits, sub-44pt tap targets, per-text WCAG contrast, Dynamic Type clipping, and VoiceOver reading order. Provide {elements:[{label,value,hint,traits,role,rect,fontPt,fgColor,bgColor,dynamicTypeClipped}],viewport}. Capture via the AccessibilitySnapshot XCUITest / ios-capture harness.",
  { elements: z.array(z.object({ label: z.string().optional(), value: z.string().optional(), hint: z.string().optional(), traits: z.array(z.string()).optional(), role: z.string().optional(), rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }), fontPt: z.number().optional(), fgColor: z.string().optional(), bgColor: z.string().optional(), dynamicTypeClipped: z.boolean().optional() })), viewport: z.object({ w: z.number(), h: z.number() }), options: z.object({ minTarget: z.number().optional() }).optional() },
  async function({ elements, viewport, options }) {
    // An EMPTY input is not a clean bill of health. Scoring 0 elements as
    // 100/A "all clear" is an affirmative false claim about an app nobody
    // audited - the reviewer's own fixture, submitted empty by accident,
    // came back green. audit_ios_privacy already refuses this way; the three
    // source/snapshot audits did not, and the grade formula's `total > 0 ?
    // ... : 100` fallback is what manufactured the 100.
    if (!Array.isArray(elements) || elements.length === 0) {
      return refuseEmptyInput("No elements to audit. Provide a non-empty 'elements' array captured via the AccessibilitySnapshot XCUITest / ios-capture harness — an empty snapshot cannot be scored, and is not a pass.", { tool: "audit_ios_a11y" });
    }
    var r = auditIosA11y({ elements: elements, viewport, options });
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "audit_ios_a11y", ...r }, null, 2) }] };
  }
);

// ── Tool 11b: audit_responsive_visibility ──────────────────────────

server.tool(
  "audit_responsive_visibility",
  "Render a URL at multiple breakpoints and flag content elements that are visible on desktop but hidden on mobile (display:none / opacity:0 / visibility:hidden / zero-size). Categorises each flag as 'likely-oversight' (content that vanishes on mobile — the hidden-on-mobile content bug) vs 'intentional' (decorative). Returns a table of selector / hiding-class / mobile-visible / desktop-visible / category. Requires headless chromium.",
  {
    url: z.string().describe("URL to render (http/https or file://)"),
    breakpoints: z.array(z.number()).optional().describe("Viewport widths in px. Default [390, 768, 1440, 2160]"),
    viewportHeight: z.number().optional().describe("Render height in px. Default 900")
  },
  async function({ url, breakpoints, viewportHeight }) {
    try {
      var rv = await captureResponsiveVisibility(url, breakpoints, { viewportHeight: viewportHeight });
      return { content: [{ type: "text" as const, text: JSON.stringify(rv, null, 2) }] };
    } catch (error) {
      if (error instanceof CaptureUnavailableError) {
        return { content: [{ type: "text" as const, text: "audit_responsive_visibility needs headless chromium. Run: npx playwright install chromium" }], isError: true as const };
      }
      throw error;
    }
  }
);

// ── Tool 11c: audit_contrast ───────────────────────────────────────

server.tool(
  "audit_contrast",
  "Compute WCAG contrast ratios for every text element on a rendered page (pass url) or from a supplied dom_snapshot. Reports AA (4.5:1 normal, 3:1 large) and AAA pass/fail and surfaces failing pairs with selector, ratio, and delta-to-pass — replacing manual eyedropper + ratio math. dom_snapshot mode returns a row per supplied element; url mode returns counts plus every row that needs action (aa_failures, indeterminate_bg_rows) and OMITS the per-element rows for passing elements, because a real page produces hundreds of thousands of characters of them.",
  {
    url: z.string().optional().describe("URL to render and measure (http/https or file://)"),
    dom_snapshot: z.array(z.object({
      selector: z.string(),
      color: z.string(),
      bgColor: z.string(),
      fontPx: z.number().optional(),
      bold: z.boolean().optional(),
      text: z.string().optional()
    })).optional().describe("Pre-collected text elements to score without rendering"),
    screenshot: z.string().optional().describe("Optional base64 PNG for caller reference; ratios are computed from the DOM, not pixels")
  },
  async function({ url, dom_snapshot, screenshot }) {
    if (url !== undefined && url !== null) {
      try {
        var ct = await auditContrastUrl(url);
        // The RESPONSE is trimmed; ContrastResult itself is unchanged. rows[] is the
        // superset (every audited element, mostly passing) and dominates the payload —
        // a real page produced 412,915 characters, most of it rows a caller cannot act
        // on. aa_failures and indeterminate_bg_rows are the already-filtered subsets and
        // are what an agent or reviewer actually needs. Pretty-printing is dropped for
        // the same reason. Consumers were enumerated rather than assumed: audit_taste
        // (src/index.ts:8220) and src/audit-url.ts:325 call auditContrastUrl() directly
        // and read the OBJECT, so they still see rows[]. The `audit` dispatcher does
        // NOT - it invokes this handler and JSON.parse()s this very string
        // (src/index.ts:8500-8511), so findings.contrast IS the trimmed shape. That is
        // checked, not incidental: audit-dispatch.ts reads aa_fail_count and
        // indeterminate_bg_count (both kept) via severityCounts and contains zero
        // `.rows` references, and the only tests pinning findings.contrast
        // (test/audit-dispatch.test.mjs:183-184) read aa_fail_count and
        // aa_failures[0]. An external caller of audit(url) does lose rows[] - which is
        // the payload problem itself, since those rows were the bulk of it.
        var ctResponse = {
          url: ct.url,
          total_text_elements: ct.total_text_elements,
          aa_fail_count: ct.aa_fail_count,
          aa_failures: ct.aa_failures,
          indeterminate_bg_count: ct.indeterminate_bg_count,
          indeterminate_bg_rows: ct.indeterminate_bg_rows,
          indeterminate_bg_note: ct.indeterminate_bg_note,
          mode_note: ct.mode_note,
          rows_omitted_note: "Per-element rows are omitted from url-mode responses; aa_failures and indeterminate_bg_rows carry every row that needs action.",
          warnings: ct.warnings,
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(ctResponse) }] };
      } catch (error) {
        if (error instanceof CaptureUnavailableError) {
          return { content: [{ type: "text" as const, text: "audit_contrast url mode needs headless chromium. Run: npx playwright install chromium — or pass a dom_snapshot instead." }], isError: true as const };
        }
        // Concurrency backpressure is a real failure, not a result. Reporting it as a
        // normal text result is how it previously read as an intermittent wrong answer.
        var contrastMessage = error instanceof Error ? error.message : String(error);
        if (/capacity busy/i.test(contrastMessage)) {
          return { isError: true, content: [{ type: "text" as const, text: "audit_contrast could not run: " + contrastMessage }] };
        }
        throw error;
      }
    }
    // An EMPTY dom_snapshot is not a page with nothing to score - it is a caller who
    // supplied no elements. The distinction is load-bearing because the scorer answers
    // an empty array with an affirmative all-clear: aa_fail_count 0 and the verdict
    // "No background rows need review", which is byte-indistinguishable from a genuinely
    // accessible page. That is precisely the manufactured pass this round exists to
    // remove, and `dom_snapshot: []` is schema-valid, so zod cannot catch it - the
    // `{}` and `elements: []` shapes were already refused while this one was not.
    // In snapshot mode the CALLER owns the array, so empty means nothing was supplied.
    if (Array.isArray(dom_snapshot) && dom_snapshot.length === 0) {
      return refuseEmptyInput("dom_snapshot is empty - no elements to score. Pass at least one element { selector, color, bgColor, fontPx?, bold?, text? }, or pass url to render and measure a page.", { tool: "audit_contrast" });
    }
    if (dom_snapshot !== undefined && dom_snapshot !== null) {
      var ctSnap = auditContrastSnapshot(dom_snapshot);
      return { content: [{ type: "text" as const, text: JSON.stringify(ctSnap, null, 2) }] };
    }
    return { content: [{ type: "text" as const, text: "Provide either url (render + measure) or dom_snapshot (score supplied elements). Each dom_snapshot element: { selector, color, bgColor, fontPx?, bold?, text? }." }], isError: true as const };
  }
);

// ── Tool 11c-r: suggest_contrast_fix ──────────────────────────────

server.tool(
  "suggest_contrast_fix",
  "Given failing WCAG color pairs, return the MINIMAL color change that clears the target ratio. For each {fg,bg} pair, computes the smallest foreground adjustment (and an alternative background adjustment) that reaches AA/AAA — with the achieved ratio and direction. Feeds directly from audit_contrast's failing pairs: pass them here to get concrete passing values instead of brute-forcing colors by hand. Pure offline math.",
  {
    pairs: z.array(z.object({
      selector: z.string().optional(),
      fg: z.string(),
      bg: z.string(),
      fontPx: z.number().optional(),
      bold: z.boolean().optional(),
      targetRatio: z.number().optional(),
      status: z.enum(["pass", "fail", "indeterminate"]).optional(),
      ratio: z.number().nullable().optional()
    })).optional().describe("Color pairs to remediate. Each: { selector?, fg, bg, fontPx?, bold?, targetRatio? }. fontPx/bold pick the large-text threshold; targetRatio overrides the level."),
    level: z.enum(["AA", "AAA"]).optional().describe("WCAG level when targetRatio is not given per-pair. Default AA.")
  },
  async function({ pairs, level }) {
    if (pairs === undefined || pairs === null || pairs.length === 0) {
      return { content: [{ type: "text" as const, text: "Provide pairs: [{ selector?, fg, bg, fontPx?, bold?, targetRatio? }]. Returns the minimal fg/bg change that clears the WCAG target for each pair. Set level to 'AA' (default) or 'AAA'." }], isError: true as const };
    }
    var lvl = level || "AA";
    var suggestiblePairs = filterSuggestibleContrastPairs(pairs);
    var results = suggestiblePairs.map(function(p) {
      var fix = suggestContrastFix(p.fg, p.bg, { targetRatio: p.targetRatio, level: lvl, fontPx: p.fontPx, bold: p.bold });
      if (p.selector !== undefined && p.selector !== null) {
        return Object.assign({ selector: p.selector }, fix);
      }
      return fix;
    });
    var alreadyPassing = results.filter(function(r) { return r.passes; }).length;
    var unreachable = results.filter(function(r) { return !r.passes && !r.reachable; }).length;
    var fixed = results.length - alreadyPassing - unreachable;
    var skippedIndeterminate = pairs.length - suggestiblePairs.length;
    var summary = "suggest_contrast_fix — " + fixed + " fixable, " + alreadyPassing + " already passing, " + unreachable + " unreachable (need both colors changed), " + skippedIndeterminate + " non-failing/indeterminate skipped";
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "suggest_contrast_fix", level: lvl, results: results, skipped: skippedIndeterminate, summary: summary }, null, 2) }] };
  }
);

// ── Tool 11d: audit_url ────────────────────────────────────────────

server.tool(
  "audit_url",
  "Layer 0 render-and-capture audit: renders a LIVE URL at each viewport×theme, scroll-settles (fires whileInView/IntersectionObserver reveals; plays preload=none videos), optionally fires caller-supplied hover/focus/click interactions, and captures real pixels + the rendered DOM. Then runs the existing audit_page rule engine, per-element WCAG contrast, responsive-visibility (desktop-shown/mobile-hidden), blank-media detection, sliced-image edge symmetry, and hover-state white-wash detection over the captures. Every finding is tagged confirmed | likely-artifact | inconclusive with its evidence, ranked by severity. This is the tool that catches real-world visual nits invisible to HTML-string/geometry audits: cropped images, blank videos, hover white-wash, sliced exports, and hidden-on-mobile content. Requires headless chromium.",
  {
    url: z.string().describe("URL to render and audit (http/https or file://)"),
    viewports: z.array(z.object({
      w: z.number(),
      h: z.number(),
      label: z.string().optional()
    })).optional().describe("Viewports to render. Default: iphone 393×852, desktop 1440×900, wide 2160×1200"),
    themes: z.array(z.enum(["light", "dark"])).optional().describe("Themes to toggle (prefers-color-scheme + data-theme/class). Default: ['light','dark']"),
    scroll_settle: z.boolean().optional().describe("Step through the page with short pauses to fire reveal-on-scroll/IntersectionObserver content, play videos, then return to the top before capture. Default: true"),
    interactions: z.array(z.object({
      selector: z.string(),
      event: z.enum(["hover", "click", "focus"]),
      delay_ms: z.number()
    })).optional().describe("Fire each interaction before capture; the resulting state is diffed against baseline to catch hover/click white-wash and obscured content."),
    containerMaxWidth: z.number().optional().describe("Your design system's canonical container width in px — makes the max-width check token-aware."),
    includeScreenshots: z.boolean().optional().describe("Include the base64 full-page PNG per capture in the result. Default: false (screenshots are large)."),
    timeoutMs: z.number().optional().describe("Per-navigation timeout in ms. Default: 30000"),
    compact: z.boolean().optional().describe("Drop per-capture base64 screenshots; keep findings, counts, and summary. Default false. Use when screenshots would blow the tool-result budget.")
  },
  async function({ url, viewports, themes, scroll_settle, interactions, containerMaxWidth, includeScreenshots, timeoutMs, compact }) {
    try {
      var result = await auditUrl(url, {
        viewports: viewports,
        themes: themes,
        scroll_settle: scroll_settle,
        interactions: interactions,
        containerMaxWidth: containerMaxWidth,
        includeScreenshots: includeScreenshots,
        timeoutMs: timeoutMs
      });
      const urlPayload = compact === true ? compactAuditUrl(result) : result;
      // An audit that captured NOTHING is not a zero-finding pass. auditUrl()'s
      // per-viewport catch (src/audit-url.ts:168-174) pushes a warning and
      // continues, so an unreachable host walks every viewport/theme down that
      // path and RETURNS NORMALLY with captures: [] and counts.total: 0 - a
      // well-formed success saying nothing is wrong with a page that never
      // loaded. That is the literal shape of "did not produce correct results"
      // on a reviewer's negative test case.
      // The predicate is captures.length, deliberately NOT warnings.length: this
      // tool runs 3 viewports x 2 themes per call (src/audit-url.ts:93-99), so a
      // partial failure with warnings is routine and MUST stay a success - the
      // partial-result degrade at audit-url.ts:174 is the design, not the bug.
      // A partial run is still a SUCCESS, but it no longer claims the coverage it
      // did not get: result.coverage reports succeeded-vs-requested and the summary
      // opens with PARTIAL COVERAGE (src/audit-url.ts).
      const urlCaptured = Array.isArray((result as any).captures) ? (result as any).captures.length : 0;
      return urlCaptured === 0
        ? { content: [{ type: "text" as const, text: JSON.stringify(urlPayload, null, 2) }], isError: true as const }
        : { content: [{ type: "text" as const, text: JSON.stringify(urlPayload, null, 2) }] };
    } catch (error) {
      if (error instanceof CaptureUnavailableError) {
        return { content: [{ type: "text" as const, text: "audit_url needs headless chromium. Run: npx playwright install chromium" }], isError: true as const };
      }
      throw error;
    }
  }
);

// ── Tool 11e: audit_content ────────────────────────────────────────

server.tool(
  "audit_content",
  "Evaluate an array of content items (headings, prose, CTAs, labels, captions, metrics, outcomes) against UX-writing principles and deterministic heuristics. Returns a per-item verdict (pass/warn/fail) with matched principle ids, concrete issues grounded in principle text, a before→after rewrite suggestion, and an aggregate summary. Heuristics: metric items must carry a number+unit; cta/label must be action-led and ≤4 words; prose flags passive voice, jargon, and hedging; headings flag filler openers and buzzwords; captions flag duplication of any heading in the batch. Pure offline — no network or browser. Use this instead of evaluate_design when you need per-item content verdicts rather than the principle library.",
  {
    items: z.array(z.object({
      id: z.string().optional().describe("Optional stable id; auto-generated (item_N) if omitted."),
      type: z.enum(["prose", "caption", "heading", "outcome", "metric", "cta", "label"]).describe("Content type — selects which heuristics apply."),
      text: z.string().describe("The raw content string to evaluate.")
    })).describe("Array of content items to audit."),
    system: z.string().optional().describe("Optional content-system id (e.g. 'ux-writing'); recorded for traceability."),
    goals: z.array(z.string()).optional().describe("Optional content goals (e.g. ['clarity','conversion']); recorded for traceability.")
  },
  async function({ items, system, goals }) {
    // MEASURED 2026-08-19: `{ items: [] }` satisfies the schema and returned
    // summary { total: 0, pass: 0, warn: 0, fail: 0 } with the full principle
    // library attached - an audit report over nothing, which reads as a clean
    // pass. That is the R1 half of the OpenAI rejection ("test cases did not
    // produce correct results") arriving through INPUT rather than metadata:
    // a schema can say a field is present, it cannot say there is anything IN
    // it, and `!items` is FALSE for []. Refuse rather than score.
    if (Array.isArray(items) && items.length === 0) {
      return refuseEmptyInput("items is empty \u2014 there is no content to audit. Pass at least one { type, text }. An empty batch is not content that passed.", { tool: "audit_content" });
    }
    var result = auditContent(items || [], { system: system, goals: goals });
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "audit_content", ...result }, null, 2) }] };
  }
);

// ── Tool 11f: audit_typography ─────────────────────────────────────

server.tool(
  "audit_typography",
  "Audit the typographic SCALE of a rendered page (pass url) or a pre-collected snapshot of text nodes. Emits a focused report: (a) MODULAR SCALE — detects the dominant ratio (~1.2/1.25/1.333/1.5) across distinct font sizes and flags off-scale outliers; (b) LINE-HEIGHT CONSISTENCY — unitless lh/fs ratio per node, identifies the body rhythm and flags outliers; (c) WEIGHT LADDER — distinct weights, flags >4 weights or non-standard CSS values. Returns scale, line_height, weight_ladder, nodes_analyzed, and findings[{rule,severity,selector,message,fix}]. Goes beyond audit_page's pass/fail typography checks." + ((remote || isRemoteRuntime()) ? " NOTE: despite the mention of url above, url mode is DISABLED on this hosted (remote) endpoint - pass nodes instead." : " url mode requires headless chromium."),
  {
    url: z.string().optional().describe((remote || isRemoteRuntime()) ? "REJECTED on this hosted (remote) endpoint; pass nodes instead. (Local/stdio: URL to render and measure, http/https or file://; requires headless chromium.)" : "URL to render and measure (http/https or file://). Requires headless chromium."),
    nodes: z.array(z.object({
      selector: z.string(),
      fontPx: z.number(),
      lineHeightPx: z.number().optional(),
      fontWeight: z.number().optional(),
      tag: z.string().optional(),
      text: z.string().optional()
    })).optional().describe("Pre-collected text nodes to analyze without rendering.")
  },
  async function({ url, nodes }) {
    if (url !== undefined && url !== null) {
      try {
        var typo = await auditTypographyUrl(url);
        return { content: [{ type: "text" as const, text: JSON.stringify(typo, null, 2) }] };
      } catch (error) {
        if (error instanceof CaptureUnavailableError) {
          return { content: [{ type: "text" as const, text: "audit_typography url mode needs headless chromium. Run: npx playwright install chromium — or pass a nodes snapshot instead." }], isError: true as const };
        }
        throw error;
      }
    }
    if (nodes !== undefined && nodes !== null) {
      // MEASURED 2026-08-19: `{ nodes: [] }` passed the presence check above and
      // returned scale.sizes: [], detected_ratio: null, dominant_ratio: null,
      // nodes_analyzed: 0 - a typographic analysis of nothing, presented in the
      // same shape as a real one. Same defect as audit_tap_targets' empty array:
      // presence is not content.
      if (nodes.length === 0) {
        return refuseEmptyInput("nodes is empty \u2014 there is no type to measure. Pass at least one { selector, fontPx, lineHeightPx?, fontWeight?, tag?, text? }, or pass url to render and measure. An empty snapshot is not a page with no typography.", { tool: "audit_typography" });
      }
      var typoSnap = auditTypographySnapshot(nodes);
      return { content: [{ type: "text" as const, text: JSON.stringify(typoSnap, null, 2) }] };
    }
    return { content: [{ type: "text" as const, text: "Provide either url (render + measure) or nodes (score supplied text nodes). Each node: { selector, fontPx, lineHeightPx?, fontWeight?, tag?, text? }." }], isError: true as const };
  }
);

// ── Tool 11g: audit_tap_targets ────────────────────────────────────

server.tool(
  "audit_tap_targets",
  "WCAG 2.5.5 / Apple 44pt tap-target audit for the web. Collects every interactive element (a, button, [role=button], input[type=submit/button/checkbox/radio], select, summary, label[for], [onclick], [tabindex>=0]) and emits a PER-ELEMENT fix table for any whose rendered width or height is below the minimum (default 44px): selector, role, visible text, measured w/h, pixel deficit per axis, and a concrete CSS fix. Sorted worst-first. Two modes: pass url (renders in headless chromium, measures real getBoundingClientRect) or pass elements[] snapshot (pure, no browser).",
  {
    url: z.string().optional().describe("URL to render and measure. Requires headless chromium."),
    elements: z.array(z.object({
      selector: z.string(),
      w: z.number(),
      h: z.number(),
      x: z.number().optional(),
      y: z.number().optional(),
      role: z.string().optional(),
      text: z.string().optional()
    })).optional().describe("Pre-collected interactive elements to score without rendering."),
    minSize: z.number().optional().describe("Minimum tap-target size in px on each axis. Default 44.")
  },
  async function({ url, elements, minSize }) {
    if (url !== undefined && url !== null) {
      try {
        var tt = await auditTapTargetsUrl(url, { minSize: minSize });
        return { content: [{ type: "text" as const, text: JSON.stringify(tt, null, 2) }] };
      } catch (error) {
        if (error instanceof CaptureUnavailableError) {
          return { content: [{ type: "text" as const, text: "audit_tap_targets url mode needs headless chromium. Run: npx playwright install chromium — or pass an elements snapshot instead." }], isError: true as const };
        }
        throw error;
      }
    }
    if (elements !== undefined && elements !== null) {
      // An EMPTY array satisfies the presence check above and reaches the aggregator,
      // which returns total: 0, failing: 0, warnings: [] — an affirmative computed from
      // nothing. That is the annotation-does-not-match-behaviour half of the 2026-08-19
      // rejection arriving through input rather than through metadata, so the refusal
      // covers empty as well as missing.
      if (elements.length === 0) {
        return refuseEmptyInput("elements is empty \u2014 no tap targets to score. Pass at least one { selector, w, h, x?, y?, role?, text? }, or pass url to render and measure. An empty snapshot is not a page without tap targets, and is not a pass.", { tool: "audit_tap_targets" });
      }
      var ttSnap = auditTapTargetsSnapshot(elements, minSize === undefined || minSize === null ? 44 : minSize);
      return { content: [{ type: "text" as const, text: JSON.stringify(ttSnap, null, 2) }] };
    }
    return { content: [{ type: "text" as const, text: "Provide either url (render + measure) or elements (score supplied targets). Each element: { selector, w, h, x?, y?, role?, text? }." }], isError: true as const };
  }
);

// ── Tool 12: get_brand_system ──────────────────────────────────────

server.tool(
  "get_brand_system",
  "Get a complete design system for building an app with branding like a specific company. Say 'Make me an app with branding like Spotify' and get the full token set, style guide, and implementation instructions. Matches against 12 known design systems and provides closest match with ready-to-use CSS.",
  {
    company: z.string().describe("The company whose branding to use (e.g. 'Spotify', 'Stripe', 'Apple', 'Linear', 'Airbnb')"),
    format: z.enum(["css", "dtcg", "guide"]).optional().describe("Output format: 'css' for CSS variables, 'dtcg' for W3C tokens, 'guide' for full implementation guide. Default: guide"),
    mode: z.enum(["light", "dark"]).optional().describe("Color mode preference. Default: based on the system's primary mode")
  },
  async ({ company, format, mode }) => {
    var registry = loadRegistry();
    var fmt = format || "guide";
    var searchTerm = company.toLowerCase().trim();

    // An EMPTY company is not a match, and it used to be the STRONGEST one.
    // `"".split(/\s+/)` yields `[""]`, and `haystack.includes("")` is TRUE for
    // every string (+2), as is `category.includes("")` (+3) - so a blank or
    // whitespace-only company scored 5 on the FIRST registry system and strict
    // `>` pinned it there, silently resolving to Apple HIG (measured). A
    // genuinely unknown company correctly fell to bestScore === 0 and refused,
    // so the behaviour was exactly inverted. ONE rule feeds BOTH match phases
    // here rather than a check per loop, so the two can never disagree.
    var candidates: any[] = searchTerm ? registry.systems : [];

    // Direct match first
    var matchedSystem: any = null;
    for (var sys of candidates) {
      if (sys.id === searchTerm ||
          sys.name.toLowerCase() === searchTerm ||
          sys.name.toLowerCase().replace(/[^a-z0-9]/g, "") === searchTerm.replace(/[^a-z0-9]/g, "")) {
        matchedSystem = sys;
        break;
      }
    }

    // Fuzzy match by tags and description
    if (!matchedSystem) {
      var bestScore = 0;
      for (var s of candidates) {
        var score = 0;
        var haystack = (s.name + " " + s.description + " " + (s.tags || []).join(" ")).toLowerCase();
        var terms = searchTerm.split(/\s+/);
        for (var term of terms) {
          if (haystack.includes(term)) score += 2;
        }
        if (s.category && s.category.toLowerCase().includes(searchTerm)) score += 3;
        for (var tag of (s.tags || [])) {
          if (tag.includes(searchTerm) || searchTerm.includes(tag)) score += 1;
        }
        if (score > bestScore) {
          bestScore = score;
          matchedSystem = s;
        }
      }
      if (bestScore === 0) matchedSystem = null;
    }

    if (!matchedSystem) {
      var available = registry.systems.map(function(s: any) { return s.name; });
      return { isError: true,
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            error: searchTerm
              ? "No matching design system found for '" + company + "'"
              : "No company name provided. Pass 'company' as a non-empty name (e.g. 'Stripe', 'Linear', 'Spotify') - a blank or whitespace-only value cannot be matched, and is not a match.",
            suggestion: "Try one of the available systems, or describe the aesthetic you want (e.g. 'dark minimal developer tool', 'warm consumer marketplace')",
            available_systems: available,
            tip: "You can also use compose_system to mix tokens from multiple systems — e.g. Linear's colors + Stripe's typography"
          }, null, 2)
        }]
      };
    }

    var tokens = loadSystem(matchedSystem.id);
    if (!tokens) {
      return { isError: true,
        content: [{
          type: "text" as const,
          text: "System matched (" + matchedSystem.name + ") but token file not found."
        }]
      };
    }

    // If dark mode requested and dark tokens exist, merge them
    if (mode === "dark" && tokens["color-dark"]) {
      var darkColors = tokens["color-dark"];
      for (var dk of Object.keys(darkColors)) {
        if (!dk.startsWith("$")) {
          tokens.color[dk] = darkColors[dk];
        }
      }
    }

    if (fmt === "css") {
      var css = tokensToCSSByGroup(tokens, matchedSystem.id);
      return {
        content: [{
          type: "text" as const,
          text: css
        }]
      };
    }

    if (fmt === "dtcg") {
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify(tokens, null, 2)
        }]
      };
    }

    // Full implementation guide
    var flat = flattenTokens(tokens, "");
    var primaryColor = flat.find(function(t) { return t.path === "color.primary"; });
    var bgColor = flat.find(function(t) { return t.path === "color.background"; });
    var fontDisplay = flat.find(function(t) { return t.path === "typography.font-family.display"; });
    var fontBody = flat.find(function(t) { return t.path === "typography.font-family.body"; });
    var radiusBase = flat.find(function(t) { return t.path.includes("radius") && t.path.includes("base"); });

    var isDark = false;
    if (bgColor) {
      var hex = String(bgColor.value).replace("#", "");
      if (hex.length >= 6) {
        var r = parseInt(hex.substring(0, 2), 16);
        var g = parseInt(hex.substring(2, 4), 16);
        var b = parseInt(hex.substring(4, 6), 16);
        isDark = (r + g + b) / 3 < 128;
      }
    }

    var guide = {
      brand: matchedSystem.name,
      description: matchedSystem.description,
      category: matchedSystem.category,
      tags: matchedSystem.tags,
      aesthetic_summary: "Build with " + matchedSystem.name + "'s design language: " + (matchedSystem.tags || []).join(", ") + ".",

      quick_start: {
        primary_color: primaryColor ? primaryColor.value : "See tokens",
        background: bgColor ? bgColor.value : "See tokens",
        font_display: fontDisplay ? fontDisplay.value : "system-ui",
        font_body: fontBody ? fontBody.value : "system-ui",
        border_radius: radiusBase ? radiusBase.value : "See tokens",
        mode: isDark ? "dark-first" : "light-first"
      },

      css_variables: tokensToCSSByGroup(tokens, matchedSystem.id),

      implementation_rules: [
        "Use CSS custom properties (var(--" + matchedSystem.id + "-xxx)) for every visual value — no bare hex, px, or font names",
        "All font sizes minimum 13px, all font weights minimum 400",
        "Use flexbox with flex-wrap for card/grid layouts — no hard breakpoints",
        "Use clamp() for fluid padding: clamp(48px, 8vw, 128px) vertical, clamp(16px, 4vw, 24px) horizontal",
        "Content max-width: 1200px with margin: 0 auto",
        "All interactive elements: minimum 44px touch target (padding: 12px 24px on buttons)",
        "All images need alt attributes",
        "viewport meta tag required",
        isDark ? "Dark background — ensure text contrast ratio >= 4.5:1 (WCAG AA)" : "Light background — ensure text contrast ratio >= 4.5:1 (WCAG AA)"
      ],

      responsive_pattern: {
        layout: "display: flex; flex-wrap: wrap — cards get flex: 1 1 280px; min-width: 280px",
        padding: "clamp(48px, 8vw, 128px) clamp(16px, 4vw, 24px)",
        container: "max-width: 1200px; margin: 0 auto",
        media_queries: "Only for: nav collapse, font scaling, element hiding. Never for grid-template-columns."
      },

      token_count: flat.length + " tokens available",
      groups: Object.keys(tokens).filter(function(k) { return !k.startsWith("$"); })
    };

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(guide, null, 2)
      }]
    };
  }
);

// ── HTML visual export ─────────────────────────────────────────────

function tokensToHTML(tokens: any, systemName: string): string {
  var colorTokens = tokens["color"] || {};
  var darkTokens = tokens["color-dark"] || null;
  var typo = tokens["typography"] || {};
  var spacing = tokens["spacing"] || {};
  var radius = tokens["radius"] || {};
  var elevation = tokens["elevation"] || {};
  var motion = tokens["motion"] || {};
  var systemId = systemName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  var primaryColor = colorTokens["primary"]?.["$value"] || "#3B82F6";
  var bgColor = colorTokens["background"]?.["$value"] || "#FAFAFA";
  var textColor = colorTokens["text-primary"]?.["$value"] || "#111111";
  var textSecondary = colorTokens["text-secondary"]?.["$value"] || "#666666";
  var surfaceColor = colorTokens["surface"]?.["$value"] || "#FFFFFF";
  var borderColor = colorTokens["border"]?.["$value"] || "#E5E5E5";
  var fontDisplay = typo["font-family"]?.["display"]?.["$value"] || "Inter, system-ui, sans-serif";
  var fontBody = typo["font-family"]?.["body"]?.["$value"] || "Inter, system-ui, sans-serif";
  var hasDark = darkTokens !== null;

  // Build color swatches HTML
  var colorSwatches = "";
  for (var ck of Object.keys(colorTokens)) {
    if (ck.startsWith("$")) continue;
    var cv = colorTokens[ck];
    if (!cv || !cv["$value"]) continue;
    var hex = cv["$value"];
    var crWhite = getContrastRatio(hex, "#FFFFFF");
    var crBlack = getContrastRatio(hex, "#000000");
    var gradeWhite = contrastGrade(crWhite);
    var gradeBlack = contrastGrade(crBlack);
    var textOnSwatch = crWhite > crBlack ? "#FFFFFF" : "#000000";
    colorSwatches += '<div class="swatch"><div class="swatch-fill" style="background:' + hex + ';color:' + textOnSwatch + '"><span class="swatch-hex">' + hex + '</span></div><div class="swatch-info"><div class="swatch-name">' + ck + '</div><div class="swatch-var">--' + systemId + '-color-' + ck + '</div><div class="swatch-contrast"><span class="badge badge-' + gradeWhite.toLowerCase().replace("-", "") + '">⬜ ' + crWhite + ':1 ' + gradeWhite + '</span><span class="badge badge-' + gradeBlack.toLowerCase().replace("-", "") + '">⬛ ' + crBlack + ':1 ' + gradeBlack + '</span></div></div></div>';
  }

  // Dark color swatches
  var darkSwatches = "";
  if (hasDark) {
    for (var dk of Object.keys(darkTokens!)) {
      if (dk.startsWith("$")) continue;
      var dv = darkTokens![dk];
      if (!dv || !dv["$value"]) continue;
      var dhex = dv["$value"];
      var dcrW = getContrastRatio(dhex, "#FFFFFF");
      var dcrB = getContrastRatio(dhex, "#000000");
      var dgW = contrastGrade(dcrW);
      var dgB = contrastGrade(dcrB);
      var dtxt = dcrW > dcrB ? "#FFFFFF" : "#000000";
      darkSwatches += '<div class="swatch"><div class="swatch-fill" style="background:' + dhex + ';color:' + dtxt + '"><span class="swatch-hex">' + dhex + '</span></div><div class="swatch-info"><div class="swatch-name">' + dk + '</div><div class="swatch-var">--' + systemId + '-color-dark-' + dk + '</div><div class="swatch-contrast"><span class="badge badge-' + dgW.toLowerCase().replace("-","") + '">⬜ ' + dcrW + ':1 ' + dgW + '</span><span class="badge badge-' + dgB.toLowerCase().replace("-","") + '">⬛ ' + dcrB + ':1 ' + dgB + '</span></div></div></div>';
    }
  }

  // Typography specimens
  var typoHTML = "";
  var fontSizes = typo["font-size"] || {};
  var fontDisplayAttribute = escapeHtml(fontDisplay);
  for (var tk of Object.keys(fontSizes)) {
    if (tk.startsWith("$")) continue;
    var tv = fontSizes[tk];
    if (!tv || !tv["$value"]) continue;
    var pairedWeight = typo["font-weight"]?.[tk]?.["$value"] || "400";
    typoHTML += '<div class="type-specimen"><div class="type-sample" style="font-size:' + tv["$value"] + ';font-family:' + fontDisplayAttribute + ';font-weight:' + pairedWeight + '">The quick brown fox</div><div class="type-meta"><span class="type-name">' + tk + '</span><span class="type-value">' + tv["$value"] + ' / ' + pairedWeight + '</span><span class="type-var">--' + systemId + '-typography-font-size-' + tk + '</span></div></div>';
  }

  // Font weight specimens
  var weightHTML = "";
  var fontWeights = typo["font-weight"] || {};
  var fontBodyAttribute = escapeHtml(fontBody);
  for (var wk of Object.keys(fontWeights)) {
    if (wk.startsWith("$")) continue;
    var wv = fontWeights[wk];
    if (!wv || !wv["$value"]) continue;
    weightHTML += '<div class="weight-specimen" style="font-weight:' + wv["$value"] + ';font-family:' + fontBodyAttribute + '">' + wk + ' (' + wv["$value"] + ')</div>';
  }

  // Spacing scale
  var spacingHTML = "";
  for (var sk of Object.keys(spacing)) {
    if (sk.startsWith("$")) continue;
    var sv = spacing[sk];
    if (!sv || !sv["$value"]) continue;
    var px = parseInt(sv["$value"]);
    spacingHTML += '<div class="space-row"><div class="space-label">' + sk + '</div><div class="space-bar" style="width:' + Math.min(px, 400) + 'px"></div><div class="space-value">' + sv["$value"] + '</div></div>';
  }

  // Radius preview
  var radiusHTML = "";
  for (var rk of Object.keys(radius)) {
    if (rk.startsWith("$")) continue;
    var rv = radius[rk];
    if (!rv || !rv["$value"]) continue;
    radiusHTML += '<div class="radius-item"><div class="radius-box" style="border-radius:' + rv["$value"] + '"></div><div class="radius-label">' + rk + '<br><span>' + rv["$value"] + '</span></div></div>';
  }

  // Elevation preview
  var elevationHTML = "";
  for (var ek of Object.keys(elevation)) {
    if (ek.startsWith("$")) continue;
    var ev = elevation[ek];
    if (!ev) continue;
    var shadowVal = ev["$value"] || "";
    elevationHTML += '<div class="elevation-card" style="box-shadow:' + shadowVal + '"><div class="elevation-label">' + ek + '</div></div>';
  }

  // Motion preview
  var motionHTML = "";
  var durations = motion["duration"] || {};
  var easings = motion["easing"] || {};
  for (var mk of Object.keys(easings)) {
    if (mk.startsWith("$")) continue;
    var mv = easings[mk];
    if (!mv || !mv["$value"]) continue;
    var dur = durations["normal"]?.["$value"] || "300ms";
    motionHTML += '<div class="motion-row"><div class="motion-label">' + mk + '<br><span>' + mv["$value"] + '</span></div><div class="motion-track"><div class="motion-dot" style="transition:transform ' + dur + ' ' + mv["$value"] + '"></div></div></div>';
  }

  // CSS variables block
  var cssBlock = tokensToCSSByGroup(tokens, systemId).replace(/</g, "&lt;").replace(/>/g, "&gt;");

  var html = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>' + systemName + ' Design System</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"><style>';

  html += '*,*::before,*::after{margin:0;padding:0;box-sizing:border-box}';
  html += 'html{scroll-behavior:smooth;overflow-x:hidden}';
  html += 'body{font-family:' + fontBody + ';font-size:16px;line-height:1.6;color:' + textColor + ';background:' + bgColor + '}';
  html += '.container{max-width:1100px;margin:0 auto;padding:0 clamp(16px,4vw,32px)}';

  // Header
  html += '.header{padding:clamp(48px,8vw,96px) 0 clamp(32px,4vw,48px);border-bottom:1px solid ' + borderColor + '}';
  html += '.header h1{font-family:' + fontDisplay + ';font-size:clamp(32px,5vw,56px);font-weight:800;letter-spacing:-0.03em;line-height:1.1;margin-bottom:12px}';
  html += '.header h1 .accent{color:' + primaryColor + '}';
  html += '.header .subtitle{font-size:18px;color:' + textSecondary + ';max-width:600px}';
  html += '.header .meta{font-size:13px;color:' + textSecondary + ';margin-top:16px;display:flex;gap:24px;flex-wrap:wrap;align-items:center}';
  html += '.header .meta a{color:' + primaryColor + ';text-decoration:none}';

  // Dark mode toggle
  html += '.toggle-btn{display:inline-flex;align-items:center;gap:8px;padding:8px 16px;border-radius:9999px;border:1px solid ' + borderColor + ';background:' + surfaceColor + ';font-size:13px;font-weight:600;cursor:pointer;color:' + textColor + ';transition:all 0.2s}';
  html += '.toggle-btn:hover{border-color:' + primaryColor + '}';

  // Section
  html += 'section{padding:clamp(40px,6vw,72px) 0}';
  html += 'section+section{border-top:1px solid ' + borderColor + '}';
  html += 'h2{font-family:' + fontDisplay + ';font-size:clamp(22px,3vw,30px);font-weight:700;letter-spacing:-0.02em;margin-bottom:clamp(20px,3vw,32px);color:' + textColor + '}';
  html += 'h3{font-size:18px;font-weight:600;margin-bottom:16px;margin-top:32px;color:' + textColor + '}';

  // Swatches
  html += '.swatch-grid{display:flex;flex-wrap:wrap;gap:16px}';
  html += '.swatch{width:160px;border-radius:12px;overflow:hidden;border:1px solid ' + borderColor + ';background:' + surfaceColor + '}';
  html += '.swatch-fill{height:80px;display:flex;align-items:flex-end;padding:8px 12px}';
  html += '.swatch-hex{font-family:ui-monospace,monospace;font-size:13px;font-weight:600}';
  html += '.swatch-info{padding:10px 12px}';
  html += '.swatch-name{font-size:14px;font-weight:600;margin-bottom:2px}';
  html += '.swatch-var{font-family:ui-monospace,monospace;font-size:11px;color:' + textSecondary + ';margin-bottom:6px;word-break:break-all}';
  html += '.swatch-contrast{display:flex;gap:6px;flex-wrap:wrap}';
  html += '.badge{font-size:10px;font-weight:600;padding:2px 6px;border-radius:4px;white-space:nowrap}';
  html += '.badge-aaa{background:#22C55E20;color:#16A34A}';
  html += '.badge-aa{background:#F59E0B20;color:#D97706}';
  html += '.badge-aalg{background:#F59E0B20;color:#D97706}';
  html += '.badge-fail{background:#EF444420;color:#DC2626}';

  // Typography
  html += '.type-specimen{margin-bottom:20px;padding-bottom:20px;border-bottom:1px solid ' + borderColor + '}';
  html += '.type-sample{margin-bottom:8px;color:' + textColor + '}';
  html += '.type-meta{display:flex;gap:16px;align-items:center;flex-wrap:wrap}';
  html += '.type-name{font-size:14px;font-weight:600;color:' + primaryColor + '}';
  html += '.type-value{font-family:ui-monospace,monospace;font-size:13px;color:' + textSecondary + '}';
  html += '.type-var{font-family:ui-monospace,monospace;font-size:11px;color:' + textSecondary + '}';
  html += '.weight-grid{display:flex;flex-wrap:wrap;gap:24px;margin-top:16px}';
  html += '.weight-specimen{font-size:20px;color:' + textColor + '}';

  // Spacing
  html += '.space-row{display:flex;align-items:center;gap:12px;margin-bottom:8px}';
  html += '.space-label{font-family:ui-monospace,monospace;font-size:13px;font-weight:600;width:40px;text-align:right;color:' + textSecondary + '}';
  html += '.space-bar{height:16px;background:' + primaryColor + '20;border-left:3px solid ' + primaryColor + ';border-radius:0 4px 4px 0;min-width:2px}';
  html += '.space-value{font-family:ui-monospace,monospace;font-size:12px;color:' + textSecondary + '}';

  // Radius
  html += '.radius-grid{display:flex;flex-wrap:wrap;gap:24px}';
  html += '.radius-item{text-align:center}';
  html += '.radius-box{width:72px;height:72px;background:' + primaryColor + '15;border:2px solid ' + primaryColor + '}';
  html += '.radius-label{font-size:13px;font-weight:600;margin-top:8px;color:' + textColor + '}';
  html += '.radius-label span{font-weight:400;color:' + textSecondary + ';font-family:ui-monospace,monospace;font-size:12px}';

  // Elevation
  html += '.elevation-grid{display:flex;flex-wrap:wrap;gap:32px}';
  html += '.elevation-card{width:120px;height:80px;background:' + surfaceColor + ';border-radius:12px;display:flex;align-items:center;justify-content:center}';
  html += '.elevation-label{font-size:14px;font-weight:600;color:' + textColor + '}';

  // Motion
  html += '.motion-row{display:flex;align-items:center;gap:16px;margin-bottom:16px}';
  html += '.motion-label{font-size:13px;font-weight:600;width:100px;color:' + textColor + '}';
  html += '.motion-label span{font-weight:400;color:' + textSecondary + ';font-size:11px;font-family:ui-monospace,monospace}';
  html += '.motion-track{flex:1;height:32px;background:' + primaryColor + '08;border-radius:16px;position:relative;overflow:hidden}';
  html += '.motion-dot{width:32px;height:32px;background:' + primaryColor + ';border-radius:50%;position:absolute;left:0;top:0}';
  html += '.motion-row:hover .motion-dot{transform:translateX(calc(100% + 200px))}';

  // Code block
  html += '.code-block{position:relative;background:#1a1a2e;border-radius:12px;padding:24px;margin-top:24px;overflow-x:auto}';
  html += '.code-block pre{font-family:ui-monospace,monospace;font-size:13px;line-height:1.7;color:#e0e0e0;white-space:pre;margin:0}';
  html += '.copy-btn{position:absolute;top:12px;right:12px;padding:6px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:rgba(255,255,255,0.06);color:#ccc;font-size:12px;font-weight:600;cursor:pointer}';
  html += '.copy-btn:hover{background:rgba(255,255,255,0.12)}';

  // Print
  html += '@media print{.toggle-btn,.copy-btn{display:none}.motion-dot{display:none}body{background:#fff}}';

  // Responsive
  html += '@media(max-width:768px){.swatch{width:140px}.swatch-grid{gap:12px}.elevation-grid{gap:16px}.elevation-card{width:100px;height:64px}}';
  html += '@media(max-width:480px){.swatch{width:100%}.radius-grid{gap:16px}}';

  html += '</style></head><body><div class="container">';

  // Header
  html += '<header class="header"><h1>' + systemName + ' <span class="accent">Design System</span></h1>';
  html += '<p class="subtitle">Complete design token set with colors, typography, spacing, radius, elevation, and motion.</p>';
  html += '<div class="meta"><span>Generated ' + new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) + '</span><a href="https://ravenmcp.ai" target="_blank">Built with Raven MCP</a>';
  if (hasDark) html += '<button class="toggle-btn" id="darkToggle" onclick="toggleDark()">🌙 Dark Mode</button>';
  html += '</div></header>';

  // Colors
  html += '<section><h2>Color Palette</h2><div class="swatch-grid">' + colorSwatches + '</div>';
  if (hasDark) html += '<h3>Dark Mode Colors</h3><div class="swatch-grid">' + darkSwatches + '</div>';
  html += '</section>';

  // Typography
  html += '<section><h2>Typography Scale</h2>' + typoHTML;
  if (weightHTML) html += '<h3>Font Weights</h3><div class="weight-grid">' + weightHTML + '</div>';
  html += '</section>';

  // Spacing
  if (spacingHTML) html += '<section><h2>Spacing Scale</h2>' + spacingHTML + '</section>';

  // Radius
  if (radiusHTML) html += '<section><h2>Border Radius</h2><div class="radius-grid">' + radiusHTML + '</div></section>';

  // Elevation
  if (elevationHTML) html += '<section><h2>Elevation</h2><div class="elevation-grid">' + elevationHTML + '</div></section>';

  // Motion
  if (motionHTML) html += '<section><h2>Motion &amp; Easing</h2><p style="font-size:14px;color:' + textSecondary + ';margin-bottom:24px">Hover each row to preview the easing curve.</p>' + motionHTML + '</section>';

  // Code
  html += '<section><h2>CSS Variables</h2><p style="margin-bottom:8px;color:' + textSecondary + '">Copy these into your stylesheet to use the full token set.</p>';
  html += '<div class="code-block"><button class="copy-btn" onclick="copyCSS()">Copy</button><pre id="cssCode">' + cssBlock + '</pre></div></section>';

  // Footer
  html += '<footer style="padding:48px 0 64px;text-align:center;font-size:13px;color:' + textSecondary + '"><p>' + systemName + ' Design System &middot; Generated by <a href="https://ravenmcp.ai" style="color:' + primaryColor + ';text-decoration:none">Raven MCP</a></p></footer>';

  html += '</div>';

  // Dark mode JS
  if (hasDark) {
    html += '<script>var isDark=false;function toggleDark(){isDark=!isDark;document.body.style.background=isDark?"' + (darkTokens!["background"]?.["$value"] || "#111") + '":"' + bgColor + '";document.body.style.color=isDark?"' + (darkTokens!["text-primary"]?.["$value"] || "#eee") + '":"' + textColor + '";document.getElementById("darkToggle").textContent=isDark?"☀️ Light Mode":"🌙 Dark Mode"}</script>';
  }

  // Copy JS
  html += '<script>function copyCSS(){var t=document.getElementById("cssCode").textContent;navigator.clipboard.writeText(t).then(function(){var b=document.querySelector(".copy-btn");b.textContent="Copied!";setTimeout(function(){b.textContent="Copy"},2000)})}</script>';

  html += '</body></html>';
  return html;
}

// ── Figma Variables export ─────────────────────────────────────────

function tokensToFigmaVariables(tokens: any, systemName: string): any {
  var variables: any[] = [];
  var hasDark = !!tokens["color-dark"];
  var modes = [{ name: "Light" }];
  if (hasDark) modes.push({ name: "Dark" });

  // Process color tokens
  var colorTokens = tokens["color"] || {};
  var darkTokens = tokens["color-dark"] || {};
  for (var ck of Object.keys(colorTokens)) {
    if (ck.startsWith("$")) continue;
    var cv = colorTokens[ck];
    if (!cv || !cv["$value"]) continue;
    var v: any = { name: "color/" + ck, type: "COLOR", valuesByMode: { Light: hexToRGBNormalized(cv["$value"]) } };
    if (hasDark && darkTokens[ck]?.["$value"]) {
      v.valuesByMode.Dark = hexToRGBNormalized(darkTokens[ck]["$value"]);
    }
    variables.push(v);
  }

  // Process dimension tokens (spacing, radius)
  for (var group of ["spacing", "radius"]) {
    var grp = tokens[group] || {};
    for (var gk of Object.keys(grp)) {
      if (gk.startsWith("$")) continue;
      var gv = grp[gk];
      if (!gv || !gv["$value"]) continue;
      var px = parseFloat(gv["$value"]);
      if (isNaN(px)) continue;
      variables.push({ name: group + "/" + gk, type: "FLOAT", valuesByMode: { Light: px } });
    }
  }

  // Process typography font-size
  var fontSize = tokens["typography"]?.["font-size"] || {};
  for (var fk of Object.keys(fontSize)) {
    if (fk.startsWith("$")) continue;
    var fv = fontSize[fk];
    if (!fv || !fv["$value"]) continue;
    var fpx = parseFloat(fv["$value"]);
    if (isNaN(fpx)) continue;
    variables.push({ name: "typography/font-size/" + fk, type: "FLOAT", valuesByMode: { Light: fpx } });
  }

  var fontWeight = tokens["typography"]?.["font-weight"] || {};
  for (var wk of Object.keys(fontWeight)) {
    if (wk.startsWith("$")) continue;
    var wv = fontWeight[wk];
    if (!wv || !wv["$value"]) continue;
    var weight = parseFloat(wv["$value"]);
    if (isNaN(weight)) continue;
    variables.push({ name: "typography/font-weight/" + wk, type: "FLOAT", valuesByMode: { Light: weight } });
  }

  return {
    variableCollections: [{
      name: systemName,
      modes: modes,
      variables: variables
    }]
  };
}

// ── SVG palette card ───────────────────────────────────────────────

function tokensToSVGPalette(tokens: any, systemName: string): string {
  var colorTokens = tokens["color"] || {};
  var colors: Array<{ name: string; hex: string }> = [];
  for (var ck of Object.keys(colorTokens)) {
    if (ck.startsWith("$")) continue;
    var cv = colorTokens[ck];
    if (!cv || !cv["$value"]) continue;
    colors.push({ name: ck, hex: cv["$value"] });
  }

  var cols = 5;
  var rows = Math.ceil(colors.length / cols);
  var swatchW = 120;
  var swatchH = 80;
  var gap = 8;
  var padding = 32;
  var headerH = 60;
  var svgW = padding * 2 + cols * swatchW + (cols - 1) * gap;
  var svgH = padding + headerH + rows * (swatchH + 28) + (rows - 1) * gap + padding;

  var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + svgW + ' ' + svgH + '" width="' + svgW + '" height="' + svgH + '">';
  svg += '<rect width="100%" height="100%" fill="#FFFFFF" rx="16"/>';
  svg += '<text x="' + padding + '" y="' + (padding + 24) + '" font-family="Inter, system-ui, sans-serif" font-size="20" font-weight="700" fill="#111">' + systemName + ' — Color Palette</text>';
  svg += '<text x="' + padding + '" y="' + (padding + 44) + '" font-family="Inter, system-ui, sans-serif" font-size="12" fill="#888">Generated by Raven MCP</text>';

  for (var i = 0; i < colors.length; i++) {
    var col = i % cols;
    var row = Math.floor(i / cols);
    var x = padding + col * (swatchW + gap);
    var y = padding + headerH + row * (swatchH + 28 + gap);
    var c = colors[i];
    var crW = getContrastRatio(c.hex, "#FFFFFF");
    var crB = getContrastRatio(c.hex, "#000000");
    var txtC = crW > crB ? "#FFFFFF" : "#000000";
    svg += '<rect x="' + x + '" y="' + y + '" width="' + swatchW + '" height="' + swatchH + '" rx="8" fill="' + c.hex + '"/>';
    svg += '<text x="' + (x + 8) + '" y="' + (y + swatchH - 10) + '" font-family="ui-monospace, monospace" font-size="11" font-weight="600" fill="' + txtC + '">' + c.hex + '</text>';
    svg += '<text x="' + (x + 2) + '" y="' + (y + swatchH + 16) + '" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="600" fill="#333">' + c.name + '</text>';
  }

  svg += '</svg>';
  return svg;
}

// ── Tool 13: generate_design_system ─────────────────────────────────

// The `save` param is stdio-only, and OMITTED from the schema in remote mode
// rather than arg-guarded: this tool is served anonymously, and leaving the
// param out keeps the anon tools/list payload byte-identical (the property the
// ledger's post-push probe actually verified) instead of merely refusing at
// call time. saveUserSystem() still throws under isRemoteRuntime() — the same
// defense-in-depth shape as writeCreativeRecord.
var generateDesignSystemSchema: any = {
  name: z.string().describe("Name for the design system (e.g. 'Acme Corp', 'NightOwl')"),
  base_system: z.string().optional().describe("Start from an existing system as foundation (e.g. 'stripe', 'linear'). Colors will be replaced by brand_color if provided."),
  brand_color: z.string().optional().describe("Primary brand hex color (e.g. '#FF6B35'). Auto-generates a full harmonious palette using color theory."),
  style: z.enum(["minimal", "bold", "warm", "corporate", "playful", "dark"]).optional().describe("Aesthetic direction — influences spacing, radii, shadows, motion, and typography. Default: minimal"),
  dark_mode: z.boolean().optional().describe("Generate dark mode tokens alongside light. Default: true"),
  format: z.enum(["html", "css", "dtcg", "figma", "svg", "all"]).optional().describe("Export format: html (visual doc page), css (custom properties), dtcg (W3C JSON), figma (Figma Variables JSON), svg (color palette card), all. Default: html")
};
// !isRemoteRuntime() as well as !remote: the latch is one-way per process, so
// a local server built after a remote one in the same process has throwing
// stores — advertising `save` there would be a dead param (false affordance).
// Production never mixes modes in one process; this keeps schema and store
// telling the same story if anything ever does.
if (!remote && !isRemoteRuntime()) {
  generateDesignSystemSchema.save = z.boolean().optional().describe("Persist the generated token set to ~/.raven/design-systems so its id works everywhere a bundled system's does: base_system here, get_design_system, list_design_systems, and init_design_md. Refused if the id (the slugified name) collides with a bundled system. Default: false");
}

server.tool(
  "generate_design_system",
  "Generate a complete, custom design system with full token set. Provide a brand color to auto-generate a harmonious palette, pick a style preset, and export as visual HTML documentation, CSS variables, W3C DTCG JSON, Figma Variables, or SVG palette card. The HTML export is a beautiful, self-contained page suitable for sharing with stakeholders." + ((remote || isRemoteRuntime()) ? "" : " Pass save:true to store the system for reuse by id — this is how a taste-engine session's design system becomes durable."),
  generateDesignSystemSchema,
  async function(params: { name: string; base_system?: string; brand_color?: string; style?: string; dark_mode?: boolean; format?: string; save?: boolean }) {
    if (isBlankString(params.name)) {
      return refuseEmptyInput("No system name. Provide a non-empty 'name' — a generated system with a blank name cannot be identified, saved, or referenced.", { tool: "generate_design_system" });
    }
    // An UNKNOWN base_system used to be silently identical to passing no base at
    // all: generateTokenSet() fell back to `tokens = {}` and emitted preset
    // defaults with no notice, so a typo'd id produced a confident-looking
    // system built on nothing the user asked for. Resolve it HERE, through the
    // same loadSystem() the generator uses, and refuse rather than guess.
    if (params.base_system && !loadSystem(params.base_system)) {
      return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({
        error: "Unknown base_system '" + params.base_system + "'. No bundled or saved design system resolves to that id.",
        suggestion: "Call list_design_systems to see the available ids, or omit base_system to generate from a style preset alone.",
        base_system: params.base_system
      }, null, 2) }] };
    }
    var tokens = generateTokenSet({
      name: params.name,
      base_system: params.base_system,
      brand_color: params.brand_color,
      style: params.style,
      dark_mode: params.dark_mode
    });

    var fmt = params.format || "html";
    var systemId = params.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

    var output: string;

    if (fmt === "css") {
      output = tokensToCSSByGroup(tokens, systemId);
    } else if (fmt === "dtcg") {
      output = JSON.stringify(tokens, null, 2);
    } else if (fmt === "html") {
      output = tokensToHTML(tokens, params.name);
    } else if (fmt === "figma") {
      output = JSON.stringify(tokensToFigmaVariables(tokens, params.name), null, 2);
    } else if (fmt === "svg") {
      output = tokensToSVGPalette(tokens, params.name);
    } else if (fmt === "all") {
      var all = {
        html: tokensToHTML(tokens, params.name),
        css: tokensToCSSByGroup(tokens, systemId),
        dtcg: tokens,
        figma: tokensToFigmaVariables(tokens, params.name),
        svg: tokensToSVGPalette(tokens, params.name)
      };
      output = JSON.stringify(all, null, 2);
    } else {
      output = tokensToHTML(tokens, params.name);
    }

    // Save AFTER formatting, and fail the whole call on refusal. Ordering:
    // a formatter throw after a completed save would report an error over a
    // file that persisted — "output disagrees with state" mirrored (the
    // takedown lesson in the other direction); formatting first means any
    // error path leaves nothing on disk. Refusing still fails the WHOLE call:
    // returning the formatted output anyway would read as "generated and
    // saved" when nothing was written — the false all-clear shape. The saved
    // file is always the DTCG token set regardless of `format`; the slug is
    // trimmed of edge dashes for the FILENAME only, so format output (which
    // uses systemId as a CSS prefix) is byte-unchanged for every caller.
    var savedNote: string | null = null;
    if (params.save) {
      var saveId = systemId.replace(/^-+|-+$/g, "");
      try {
        var saved = saveUserSystem(saveId, tokens);
        savedNote = "Saved as '" + saved.id + "' (" + saved.path + "). Use it by id from now on: base_system:'" + saved.id + "' here, get_design_system, list_design_systems, or init_design_md with source '" + saved.id + "'.";
      } catch (err: any) {
        return {
          content: [{
            type: "text" as const,
            text: "Not saved: " + (err && err.message ? err.message : String(err)) + " Nothing was written. Re-run with a different name, or with save omitted to just generate."
          }],
          isError: true
        };
      }
    }

    var content: Array<{ type: "text"; text: string }> = savedNote
      ? [{ type: "text" as const, text: savedNote }, { type: "text" as const, text: output }]
      : [{ type: "text" as const, text: output }];
    return { content: content };
  }
);

// ── Tool 14: audit_layout ──────────────────────────────────────────
//
// Evaluates visual rhythm from *rendered* geometry — the things audit_page
// can't see from source alone: alignment, gap consistency across siblings,
// and horizontal optical balance. Stateless: caller runs a snippet in
// DevTools (or a headless browser) to collect bounding rects, then passes
// them back here for scoring.

server.tool(
  "audit_layout",
  "Evaluate visual rhythm from a rendered page's geometry. Call with no arguments to get a DevTools snippet to paste into your page — it prints {elements, viewport} JSON. Call again with that JSON to get alignment, gap-rhythm, and optical-balance scores. This is the complement to audit_page for things only visible once rendered.",
  {
    elements: z.array(z.object({
      selector: z.string(),
      rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
      computed: z.object({
        padding: z.string().optional(),
        margin: z.string().optional(),
        gap: z.string().optional(),
        fontSize: z.string().optional(),
        color: z.string().optional(),
        background: z.string().optional()
      }).optional()
    })).optional().describe("Array of element rects captured from the rendered page via the DevTools snippet"),
    viewport: z.object({ w: z.number(), h: z.number() }).optional().describe("Viewport dimensions {w,h} at capture time")
  },
  async ({ elements, viewport }) => {
    if (!elements || !viewport) {
      var snippet = "// Paste into DevTools console on the page you want to audit.\n" +
        "// Copies {elements, viewport} JSON to clipboard — pass it back to audit_layout.\n" +
        "(() => {\n" +
        "  const pick = el => {\n" +
        "    const r = el.getBoundingClientRect();\n" +
        "    const cs = getComputedStyle(el);\n" +
        "    const cls = (el.className && typeof el.className === 'string') ? el.className.trim().split(/\\s+/).slice(0,2).join('.') : '';\n" +
        "    const sel = el.id ? '#' + el.id : el.tagName.toLowerCase() + (cls ? '.' + cls : '');\n" +
        "    return {\n" +
        "      selector: sel,\n" +
        "      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },\n" +
        "      computed: { padding: cs.padding, margin: cs.margin, gap: cs.gap, fontSize: cs.fontSize, color: cs.color, background: cs.backgroundColor }\n" +
        "    };\n" +
        "  };\n" +
        "  const all = [...document.querySelectorAll('body *')]\n" +
        "    .filter(el => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.width < 4000 && r.height < 4000; })\n" +
        "    .slice(0, 400)\n" +
        "    .map(pick);\n" +
        "  const out = { elements: all, viewport: { w: innerWidth, h: innerHeight } };\n" +
        "  try { copy(JSON.stringify(out)); console.log('✓ copied to clipboard — ' + all.length + ' elements'); } catch (_) { console.log(JSON.stringify(out)); }\n" +
        "  return out;\n" +
        "})();";
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            instructions: "Paste the snippet below into DevTools console on your rendered page. It copies a {elements, viewport} JSON blob to your clipboard. Call audit_layout again with that JSON as arguments.",
            snippet: snippet,
            example_call: "audit_layout({ elements: [...], viewport: { w: 1440, h: 900 } })"
          }, null, 2)
        }]
      };
    }

    if (Array.isArray(elements) && elements.length === 0) {
      return refuseEmptyInput("No elements to audit. 'elements' was present but empty — an empty snapshot cannot be scored, and a clean layout report over zero elements is a false all-clear. Re-run the DevTools snippet (call audit_layout with no arguments to get it) and pass the captured elements back.", { tool: "audit_layout" });
    }

    var result = auditLayoutSnapshot(elements, viewport);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(result, null, 2)
      }]
    };
  }
);

// ════════════════════════════════════════════════════════════════════
// iOS / SwiftUI audit suite (HIG-graded). Purely additive — the web tools
// above are untouched, and none of the web-only rules (lang/title/flex-wrap/
// clamp/max-width/custom-properties/bare-hex) run on iOS input.
// ════════════════════════════════════════════════════════════════════

// Default point sizes for SwiftUI semantic text styles at the standard
// Dynamic Type content size (UIContentSizeCategory.large). Used to flag
// semantic fonts that sit below a comfortable reading floor (~13pt).
var IOS_SEMANTIC_FONT_PT: Record<string, number> = {
  largeTitle: 34, title: 28, title2: 22, title3: 20, headline: 17,
  body: 17, callout: 16, subheadline: 15, footnote: 13, caption: 12, caption2: 11
};

// Light-mode effective hex for common iOS semantic colors (alpha flattened
// over white). secondaryLabel / tertiaryLabel / quaternaryLabel are platform
// standard — Apple ships them, so audit_ios_screen warns rather than hard-
// failing when their contrast dips below WCAG AA.
var IOS_SEMANTIC_COLORS: Record<string, { hex: string; secondary?: boolean }> = {
  label: { hex: "#000000" },
  secondarylabel: { hex: "#8A8A8E", secondary: true },
  tertiarylabel: { hex: "#C4C4C7", secondary: true },
  quaternarylabel: { hex: "#D6D6DA", secondary: true },
  placeholdertext: { hex: "#C4C4C7", secondary: true },
  systembackground: { hex: "#FFFFFF" },
  secondarysystembackground: { hex: "#F2F2F7" },
  tertiarysystembackground: { hex: "#FFFFFF" },
  systemgroupedbackground: { hex: "#F2F2F7" },
  secondarysystemgroupedbackground: { hex: "#FFFFFF" },
  tertiarysystemgroupedbackground: { hex: "#F2F2F7" },
  white: { hex: "#FFFFFF" },
  black: { hex: "#000000" }
};

// Resolve a color field (hex like "#1c1c1e", "rgb(...)", or an iOS semantic
// name like "secondaryLabel") to an effective light-mode hex. Returns null
// when it can't be resolved (then contrast is skipped for that element).
function resolveIosColor(raw: string): { hex: string | null; secondary: boolean } {
  if (!raw || typeof raw !== "string") return { hex: null, secondary: false };
  var c = raw.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(c)) return { hex: c, secondary: false };
  var rgbm = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbm) return { hex: rgbToHex(parseInt(rgbm[1]), parseInt(rgbm[2]), parseInt(rgbm[3])), secondary: false };
  var key = c.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (IOS_SEMANTIC_COLORS[key]) return { hex: IOS_SEMANTIC_COLORS[key].hex, secondary: !!IOS_SEMANTIC_COLORS[key].secondary };
  return { hex: null, secondary: false };
}

// Material 3 light-scheme roles → effective hex. onSurfaceVariant / outline are
// the Android analog of iOS secondaryLabel: Material ships them for de-emphasized
// text, so audit_screen({platform:"android"}) warns rather than hard-failing when
// their contrast dips below WCAG AA.
var ANDROID_SEMANTIC_COLORS: Record<string, { hex: string; secondary?: boolean }> = {
  onsurface: { hex: "#1C1B1F" },
  onsurfacevariant: { hex: "#49454F", secondary: true },
  outline: { hex: "#79747E", secondary: true },
  outlinevariant: { hex: "#CAC4D0", secondary: true },
  surface: { hex: "#FFFBFE" },
  surfacevariant: { hex: "#E7E0EC" },
  background: { hex: "#FFFBFE" },
  onbackground: { hex: "#1C1B1F" },
  white: { hex: "#FFFFFF" },
  black: { hex: "#000000" }
};

// Platform-aware color resolver. For Android, Material semantic role names take
// precedence; everything else (hex, rgb()) falls through to the shared resolver.
function resolveScreenColor(raw: string, platform: string): { hex: string | null; secondary: boolean } {
  if (platform === "android" && raw && typeof raw === "string") {
    var akey = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    if (ANDROID_SEMANTIC_COLORS[akey]) return { hex: ANDROID_SEMANTIC_COLORS[akey].hex, secondary: !!ANDROID_SEMANTIC_COLORS[akey].secondary };
  }
  return resolveIosColor(raw);
}

// HIG-specific principles returned by get_principles({platform:"ios"}) — these
// replace the web/CSS principle matcher entirely so no web artifacts leak in.
var IOS_HIG_PRINCIPLES = [
  { id: "hig-dynamic-type", name: "Dynamic Type", summary: "Use semantic text styles (.body, .headline…) so text scales with the user's chosen size and accessibility sizes.", verify: ["No hardcoded .font(.system(size:)) for body/label text", "Layout survives the largest accessibility text size", "Avoid .caption2/.caption (≈11–12pt) for anything the user must read"] },
  { id: "hig-touch-targets", name: "44pt hit targets", summary: "Every tappable control is at least 44×44 pt, even if its glyph is smaller.", verify: ["Buttons, icons-as-buttons, list affordances ≥ 44×44pt", "Use padding/contentShape to grow the hit area, not just the glyph"] },
  { id: "hig-sf-symbols", name: "SF Symbols", summary: "Prefer SF Symbols for iconography; they align to the text baseline and scale with Dynamic Type.", verify: ["Icons use Image(systemName:)/Label(_, systemImage:)", "Symbol weight/scale matches adjacent text", "Custom icons supplied as symbol images where possible"] },
  { id: "hig-navigation", name: "Navigation & tab bars", summary: "Use standard NavigationStack and a TabView with 2–5 clearly-labelled destinations; don't reinvent system chrome.", verify: ["Tab bar has 2–5 items, each with a symbol + title", "Large titles used where they aid orientation", "Back navigation behaves like the system default"] },
  { id: "hig-safe-areas", name: "Safe areas", summary: "Respect safe areas so content never hides under the notch, Dynamic Island, status bar, or home indicator.", verify: ["Backgrounds may bleed edge-to-edge, but interactive/legible content stays inside the safe area", ".ignoresSafeArea() is scoped to decorative layers only", "Use .safeAreaInset for bars pinned to edges"] },
  { id: "hig-dark-mode", name: "Dark-mode parity", summary: "Source every color from the asset catalog or a semantic system color so the UI adapts to light and dark automatically.", verify: ["No hardcoded Color(red:green:blue:)/hex for surfaces and text", "AccentColor.colorset is defined for both appearances", "Verified visually in both light and dark"] },
  { id: "hig-haptics", name: "Haptics", summary: "Use UIFeedbackGenerator haptics to confirm meaningful state changes — sparingly and consistently.", verify: ["Success/selection/impact haptics map to real events", "No haptics on routine scrolling or every tap"] },
  { id: "hig-privacy", name: "Privacy & App Review", summary: "Be honest and specific about data use; never send personal data off-device by default without disclosing it at the point of choice.", verify: ["Each NS*UsageDescription is specific and matches actual behavior", "A pre-selected/'Recommended' option doesn't silently transmit personal data (App Review §5.1.1)", "No API keys/secrets in Info.plist or source — use the Keychain"] },
  { id: "hig-accessibility", name: "VoiceOver & motion", summary: "Provide accessibility labels and honor Reduce Motion / Increase Contrast.", verify: ["Interactive and image elements have .accessibilityLabel", "Decorative imagery is hidden from VoiceOver", "Animations respect Reduce Motion"] }
];

// HIG-specific pre-publish checklist returned by get_checklist({platform:"ios"}).
var IOS_HIG_CHECKLIST = [
  "All text uses Dynamic Type (semantic fonts) and stays legible at the largest accessibility size?",
  "No body/label text below ~13pt (avoid .caption2/.caption for must-read content)?",
  "Every tappable control is at least 44×44 pt (grow the hit area, not just the glyph)?",
  "Icons use SF Symbols with weight/scale matched to adjacent text?",
  "Tab bar has 2–5 destinations, each with a symbol and a label?",
  "Navigation uses standard NavigationStack / large titles where appropriate?",
  "Content respects safe areas — nothing clipped under the notch, Dynamic Island, or home indicator?",
  "Every color comes from the asset catalog or a semantic system color, verified in BOTH light and dark?",
  "AccentColor.colorset is defined (with color components) for light and dark?",
  "Haptics fire on meaningful state changes only, via UIFeedbackGenerator?",
  "VoiceOver labels on all interactive/image elements; Reduce Motion honored?",
  "Every Info.plist NS*UsageDescription is specific and matches what the code actually does?",
  "No default option silently sends personal data off-device — egress is disclosed at the point of choice (App Review §5.1.1)?",
  "No secrets/API keys shipped in Info.plist or source (keys live in the Keychain)?"
];

// Shared light-weight plist parser: pulls <key>→<string|true|false> pairs.
// Good enough for usage strings, ATS flags, and secret-shaped keys without a
// full XML dependency.
function parsePlistKeys(xml: string): Record<string, string> {
  var out: Record<string, string> = {};
  var re = /<key>([^<]+)<\/key>\s*(?:<string>([\s\S]*?)<\/string>|<(true|false)\s*\/>)/g;
  var m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out[m[1]] = m[2] !== undefined ? m[2] : (m[3] || "");
  }
  return out;
}

// ── Mobile taste fidelity (LEG E) ──────────────────────────────────
//
// Apps have no live browser probe, so the mobile audits get design_notes
// verification through source-code presence checks (audit_swiftui/audit_rn)
// and pixel-derived screenshot traits (audit_screen/audit_ios_screen).
// Resolution is opt-in via a project hint and NEVER throws — a broken taste
// store must not break a plain HIG audit.
async function resolveMobileTaste(tasteStore: TasteStore, project?: string, profile?: string): Promise<{ profile: string; binding: SurfaceBinding } | null> {
  if (typeof project !== "string" || project.trim().length === 0) return null;
  try {
    var profileNames: string[];
    if (typeof profile === "string" && profile.trim().length > 0) {
      profileNames = [profile.trim()];
    } else {
      profileNames = (await listTasteProfiles(tasteStore)).map(function (p: any) { return p.name; });
    }
    for (var pn of profileNames) {
      try {
        var binding = await resolveSurfaceBinding(tasteStore, pn, { project: project });
        if (binding) return { profile: pn, binding: binding };
      } catch { /* skip unreadable profile */ }
    }
  } catch { /* taste store unavailable — audit proceeds without notes */ }
  return null;
}

// Runs the source-code layer for audit_swiftui / audit_rn: resolves the
// binding, assesses each design note against the source, and folds missing
// notes into the audit's issues (warn by default, error when a named library
// or branded loader is wholly absent) so they count toward score/grade the
// same way web fidelity findings count toward audit_taste's verdict.
async function applySourceTasteNotes(
  tasteStore: TasteStore,
  src: string,
  kind: MobileSourceKind,
  issues: Array<{ severity: "error" | "warning"; rule: string; message: string; fix: string }>,
  project?: string,
  profile?: string
): Promise<{ profile: string; project: string; surface: string; note_assessments: NoteAssessment[] } | null> {
  var resolved = await resolveMobileTaste(tasteStore, project, profile);
  if (!resolved || Object.keys(resolved.binding.design_notes).length === 0) return null;
  var assessments = assessDesignNotesSource(resolved.binding.design_notes, src, kind);
  for (var ni of noteIssuesFromAssessments(resolved.binding.design_notes, assessments)) issues.push(ni);
  return { profile: resolved.profile, project: resolved.binding.project, surface: resolved.binding.surface, note_assessments: assessments };
}

// ── Tool 14b: audit_swiftui ────────────────────────────────────────
//
// Static-analyzes SwiftUI source against Apple HIG. Same return shape as
// audit_page (score/grade/passes/errors/warnings/fix_priority). Optionally
// takes the AccentColor.colorset Contents.json so it can flag an empty/
// undefined accent color — a real, ship-blocking bug.

server.tool(
  "audit_swiftui",
  "Audit SwiftUI source against Apple's Human Interface Guidelines. Flags hardcoded .font(.system(size:)) below ~13pt and tiny semantic fonts (.caption/.caption2), hardcoded Color(red:green:blue:)/hex instead of asset-catalog or semantic system colors, an empty/undefined AccentColor, interactive frames below 44×44pt, and ad-hoc spacing off the 4/8-pt grid. Rewards semantic Dynamic Type fonts, semantic system colors, SF Symbols, and flexible frames. iOS-native checks only — no web/CSS rules. Returns pass/fail per check with fix instructions.",
  {
    source: z.union([z.string(), z.array(z.string())]).describe("SwiftUI source — a single file/view as a string, or an array of file contents. Concatenated before analysis."),
    accent_color_contents: z.string().optional().describe("Optional raw Contents.json of AccentColor.colorset. When provided, the tool verifies AccentColor actually defines color components (flags an empty/undefined accent color as an error)."),
    strict: z.boolean().optional().describe("Strict mode — also count warnings as failures for grading. Default: false"),
    project: z.string().optional().describe("Project identifier — resolves a saved taste surface binding (see bind_taste_surface). When the binding carries design_notes, each note is verified against the source (animation/material/haptic/font APIs) and returned in note_assessments; missing notes count toward the grade."),
    profile: z.string().optional().describe("Taste profile owning the binding. Omit to search all stored profiles for one bound to the project.")
  },
  async ({ source, accent_color_contents, strict, project, profile }) => {
    var src = Array.isArray(source) ? source.join("\n") : source;
    // An EMPTY input is not a clean bill of health. Scoring 0 elements as
    // 100/A "all clear" is an affirmative false claim about an app nobody
    // audited - the reviewer's own fixture, submitted empty by accident,
    // came back green. audit_ios_privacy already refuses this way; the three
    // source/snapshot audits did not, and the grade formula's `total > 0 ?
    // ... : 100` fallback is what manufactured the 100.
    if (typeof src !== "string" || src.trim() === "") {
      return refuseEmptyInput("No SwiftUI source to audit. Provide 'source' as a non-empty file string or array of file contents — empty source cannot be scored, and is not a pass.", { platform: "ios" });
    }
    var isStrict = strict || false;
    var issues: Array<{ severity: "error" | "warning"; rule: string; message: string; fix: string }> = [];
    var passes: string[] = [];

    // ── Typography: hardcoded fixed sizes
    var sysFontRe = /\.font\(\s*\.system\(\s*size:\s*(\d+(?:\.\d+)?)/g;
    var fm: RegExpExecArray | null;
    var smallFixed: number[] = [];
    var fixedNonIcon: number[] = [];
    while ((fm = sysFontRe.exec(src)) !== null) {
      var size = parseFloat(fm[1]);
      // Is this fixed size attached to an icon? Icons commonly use fixed
      // point sizes — that's idiomatic, not a Dynamic Type violation.
      var ctx = src.slice(Math.max(0, fm.index - 160), fm.index);
      var isIcon = /Image\(\s*systemName:|Image\(\s*"/.test(ctx);
      if (size < 13) { if (!isIcon) smallFixed.push(size); }
      else if (!isIcon) fixedNonIcon.push(size);
    }
    if (smallFixed.length === 0) passes.push("No text below 13pt fixed size");
    else issues.push({ severity: "error", rule: "ios-typography/min-size", message: "Found " + smallFixed.length + " hardcoded font size(s) below 13pt: " + smallFixed.join(", ") + "pt", fix: "Raise to ≥13pt, and prefer a semantic style (.footnote, .subheadline, .body) so it scales with Dynamic Type." });
    if (fixedNonIcon.length > 0) {
      issues.push({ severity: "warning", rule: "ios-typography/dynamic-type", message: fixedNonIcon.length + " non-icon text element(s) use a fixed .system(size:) (" + fixedNonIcon.join(", ") + "pt) that won't scale with Dynamic Type", fix: "Use a semantic Font (.title, .headline, .body…) or .system(size:, relativeTo:) so the text honors the user's text-size setting." });
    }

    // ── Typography: tiny semantic styles (Dynamic-Type-aware but very small)
    var smallSemantic: string[] = [];
    var semanticUsed = new Set<string>();
    for (var styleName of Object.keys(IOS_SEMANTIC_FONT_PT)) {
      var styleRe = new RegExp("\\.font\\(\\s*\\." + styleName + "\\b", "g");
      if (styleRe.test(src)) {
        semanticUsed.add(styleName);
        if (IOS_SEMANTIC_FONT_PT[styleName] < 13) smallSemantic.push(styleName + " (≈" + IOS_SEMANTIC_FONT_PT[styleName] + "pt)");
      }
    }
    if (semanticUsed.size > 0) passes.push("Uses semantic Dynamic Type fonts (" + Array.from(semanticUsed).join(", ") + ")");
    if (smallSemantic.length > 0) {
      issues.push({ severity: "warning", rule: "ios-typography/small-semantic-font", message: "Uses very small semantic font(s) for visible text: " + smallSemantic.join(", ") + ". These scale with Dynamic Type but start below the ~13pt comfort floor.", fix: "Reserve .caption2/.caption for incidental metadata. For labels/badges users must read, use .footnote (≈13pt) or larger." });
    }

    // ── Color: hardcoded RGB / hex literals
    var rgbLiterals = (src.match(/Color\(\s*(?:\.sRGB\s*,\s*)?red:\s*[\d.]+\s*,\s*green:\s*[\d.]+\s*,\s*blue:/g) || []).length;
    var hexLiterals = (src.match(/Color\(\s*hex:|#colorLiteral\(/g) || []).length;
    var hardColor = rgbLiterals + hexLiterals;
    if (hardColor === 0) passes.push("No hardcoded Color(red:green:blue:)/hex literals");
    else issues.push({ severity: "warning", rule: "ios-color/hardcoded-literal", message: "Found " + hardColor + " hardcoded color literal(s) (" + rgbLiterals + " RGB, " + hexLiterals + " hex). These won't adapt to dark mode or stay in sync with the design system.", fix: "Move colors into the asset catalog (Color(\"Name\") with light+dark) or use semantic system colors (Color(.label), Color(.systemBackground), Color.accentColor)." });

    // ── Color: semantic system colors rewarded
    var semanticColorHits = (src.match(/Color\(\s*\.(?:label|secondaryLabel|tertiaryLabel|systemBackground|secondarySystemBackground|systemGroupedBackground|secondarySystemGroupedBackground|tertiaryLabel|separator|tint)\b/g) || []).length;
    if (semanticColorHits > 0) passes.push("Uses semantic system colors that adapt to dark mode (" + semanticColorHits + ")");

    // ── Color: AccentColor defined?
    var usesAccent = /Color\.accentColor|\.tint\(\s*\.accentColor|Color\(\s*"AccentColor"\s*\)|\.accentColor\b/.test(src);
    if (usesAccent) {
      if (typeof accent_color_contents === "string" && accent_color_contents.length > 0) {
        var accentDefined = false;
        try {
          var parsedAccent = JSON.parse(accent_color_contents);
          var cols = Array.isArray(parsedAccent.colors) ? parsedAccent.colors : [];
          for (var ci = 0; ci < cols.length; ci++) {
            var comp = cols[ci] && cols[ci].color && cols[ci].color.components;
            if (comp && (comp.red !== undefined || comp.white !== undefined)) { accentDefined = true; break; }
          }
        } catch (_e) { accentDefined = false; }
        if (accentDefined) passes.push("AccentColor is defined in the asset catalog");
        else issues.push({ severity: "error", rule: "ios-color/empty-accent", message: "Source uses Color.accentColor but AccentColor.colorset defines no color components — the accent renders as the default system blue (a silent branding bug).", fix: "Open Assets.xcassets → AccentColor and set a color (Any + Dark appearance), or remove the accentColor usage." });
      }
      // If contents weren't supplied we stay silent — no speculative warning.
    }

    // ── Touch targets: interactive frames under 44×44pt
    var frameRe = /\.frame\(\s*width:\s*(\d+(?:\.\d+)?)\s*,\s*height:\s*(\d+(?:\.\d+)?)\s*\)/g;
    var hasInteractive = /Button\s*[\({]|\.onTapGesture|TapGesture|\.buttonStyle/.test(src);
    var tinyTargets: string[] = [];
    var frm: RegExpExecArray | null;
    while ((frm = frameRe.exec(src)) !== null) {
      var fw = parseFloat(frm[1]); var fh = parseFloat(frm[2]);
      var fctx = src.slice(Math.max(0, frm.index - 160), frm.index);
      var frameIsIcon = /Image\(\s*systemName:|Image\(\s*"/.test(fctx);
      if (fw < 44 && fh < 44 && !frameIsIcon && hasInteractive) tinyTargets.push(fw + "×" + fh);
    }
    if (tinyTargets.length === 0) passes.push("No interactive frames below 44×44pt");
    else issues.push({ severity: "error", rule: "ios-touch/min-target", message: "Found " + tinyTargets.length + " fixed frame(s) below the 44×44pt minimum hit target in an interactive view: " + tinyTargets.join(", "), fix: "Grow the hit area to ≥44×44pt with padding or .contentShape(Rectangle()).frame(minWidth:44,minHeight:44) — keep the glyph small if needed." });

    // ── Spacing: 4/8-pt grid adherence + scale tightness
    var spacingValues: number[] = [];
    var spRe = /\bspacing:\s*(\d+(?:\.\d+)?)/g;
    var sp: RegExpExecArray | null;
    while ((sp = spRe.exec(src)) !== null) { var v0 = parseFloat(sp[1]); if (v0 > 0) spacingValues.push(v0); }
    var padRe1 = /\.padding\(\s*(\d+(?:\.\d+)?)\s*\)/g;
    while ((sp = padRe1.exec(src)) !== null) { var v1 = parseFloat(sp[1]); if (v1 > 0) spacingValues.push(v1); }
    var padRe2 = /\.padding\(\s*\.(?:top|bottom|leading|trailing|horizontal|vertical)\s*,\s*(\d+(?:\.\d+)?)\s*\)/g;
    while ((sp = padRe2.exec(src)) !== null) { var v2 = parseFloat(sp[1]); if (v2 > 0) spacingValues.push(v2); }

    if (spacingValues.length >= 3) {
      var onGrid4 = spacingValues.filter(function (n) { return n % 4 === 0; }).length;
      var onGrid8 = spacingValues.filter(function (n) { return n % 8 === 0; }).length;
      var bestGrid = onGrid8 >= onGrid4 * 0.7 ? { base: 8, count: onGrid8 } : { base: 4, count: onGrid4 };
      var gridPct = bestGrid.count / spacingValues.length;
      if (gridPct >= 0.9) passes.push("Spacing on a " + bestGrid.base + "pt grid (" + Math.round(gridPct * 100) + "% of " + spacingValues.length + ")");
      else issues.push({ severity: "warning", rule: "ios-spacing/base-unit", message: "Only " + Math.round(gridPct * 100) + "% of spacing values land on a " + bestGrid.base + "pt grid (" + spacingValues.length + " sampled): " + Array.from(new Set(spacingValues)).sort(function (a, b) { return a - b; }).join(", ") + "pt", fix: "Snap spacing/padding to multiples of 4 or 8. Define a scale (4, 8, 12, 16, 24, 32) and reference it instead of ad-hoc values like 3, 6, 7, 14, 18." });

      var uniqueSp = Array.from(new Set(spacingValues)).sort(function (a, b) { return a - b; });
      if (uniqueSp.length <= 7) passes.push("Spacing scale is tight (" + uniqueSp.length + " unique values)");
      else issues.push({ severity: "warning", rule: "ios-spacing/scale-count", message: uniqueSp.length + " unique spacing values: " + uniqueSp.join(", ") + "pt — visual rhythm frays past ~7", fix: "Consolidate to a 5–7 step spacing scale and round ad-hoc values to the nearest step." });
    }

    // ── Layout: safe areas + flexible frames
    var managesSafeArea = /TabView|NavigationStack|NavigationView|NavigationSplitView|\.safeAreaInset/.test(src);
    var ignoresSafeArea = /\.ignoresSafeArea\(\)/.test(src); // bare, unscoped
    if (managesSafeArea) passes.push("Uses a standard container that manages safe areas (TabView/NavigationStack/safeAreaInset)");
    if (ignoresSafeArea) {
      issues.push({ severity: "warning", rule: "ios-layout/safe-area", message: "Found an unscoped .ignoresSafeArea() — interactive or legible content may slip under the notch, Dynamic Island, or home indicator.", fix: "Scope it to the decorative layer only, e.g. background.ignoresSafeArea(), and keep content inside the safe area (or use .safeAreaInset)." });
    }
    if (/\.frame\(\s*maxWidth:\s*\.infinity/.test(src)) passes.push("Uses flexible frames (maxWidth: .infinity)");
    if (/Image\(\s*systemName:|systemImage:/.test(src)) passes.push("Uses SF Symbols for iconography");

    // ── Taste fidelity: verify the binding's design_notes against the source
    var taste = await applySourceTasteNotes(tasteStore, src, "swiftui", issues, project, profile);

    var errors = issues.filter(function (i) { return i.severity === "error"; });
    var warnings = issues.filter(function (i) { return i.severity === "warning"; });
    var totalChecks = passes.length + issues.length;
    var failCount = isStrict ? issues.length : errors.length;

    var result: any = {
      platform: "ios",
      score: totalChecks > 0 ? Math.round(((totalChecks - failCount) / totalChecks) * 100) : 100,
      grade: failCount === 0 ? "A" : failCount <= 2 ? "B" : failCount <= 4 ? "C" : "D",
      summary: passes.length + "/" + totalChecks + " HIG checks passed" + (failCount > 0 ? " — " + failCount + " issue(s) to fix" : " — all clear"),
      passes: passes,
      errors: errors,
      warnings: isStrict ? warnings.map(function (w) { return Object.assign({}, w, { severity: "error" as const }); }) : warnings,
      fix_priority: errors.concat(warnings).map(function (i) { return i.rule + ": " + i.fix; })
    };
    if (taste) {
      result.taste_binding = { profile: taste.profile, project: taste.project, surface: taste.surface };
      result.note_assessments = taste.note_assessments;
    }

    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
  }
);

// ── Tool 14c: audit_ios_screen ─────────────────────────────────────
//
// The iOS analog of audit_layout. Takes a view-hierarchy / accessibility
// snapshot (the structured equivalent of DevTools rects) plus an optional
// screenshot. Scores touch targets and contrast in points against HIG, and
// runs the same alignment / gap-rhythm / optical-balance geometry checks —
// but treats iOS secondary/tertiary label colors as platform-standard.

// Shared snapshot auditor behind both audit_ios_screen and audit_screen. The
// geometry/contrast/touch logic is framework-agnostic; only the touch-target
// minimum (44pt iOS vs 48dp Android), the muted-text color set, and the fix
// wording differ by platform. iOS output is byte-identical to the original tool.
async function auditScreenSnapshot(elements: any, viewport: any, screenshot: any, platform: string, scroll_settle?: boolean, project?: string, profile?: string) {
  var isAndroid = platform === "android";
  var P = isAndroid ? "android" : "ios";
  var unit = isAndroid ? "dp" : "pt";
  var minTarget = isAndroid ? 48 : 44;

  if (Array.isArray(elements) && elements.length === 0) {
    return refuseEmptyInput(
      "No elements to audit. Provide a non-empty 'elements' array from " + (isAndroid ? "UI Automator / Espresso or a Compose semantics tree" : "the Accessibility Inspector, an XCUITest accessibility-tree dump, or your own view-hierarchy walker") + " — an empty snapshot cannot be scored, and is not a pass.",
      { platform: P }
    );
  }
  if (!elements || !viewport) {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          instructions: "Provide a structured snapshot of the rendered screen. Capture it with " + (isAndroid ? "UI Automator / Espresso (uiautomator dump) or a Compose semantics tree" : "the Accessibility Inspector, an XCUITest dumping the accessibility tree, or your own view-hierarchy walker") + " — then call " + (isAndroid ? "audit_screen with platform:\"android\"" : "audit_ios_screen") + " with the JSON below. rect units are " + unit + ". fgColor/bgColor accept hex, rgb(), or " + (isAndroid ? "Material semantic role names (e.g. 'onSurfaceVariant')" : "iOS semantic names (e.g. 'secondaryLabel')") + ". role should carry the accessibility trait so interactive elements can be checked for " + minTarget + "×" + minTarget + unit + " hit targets.",
          snapshot_shape: {
            elements: [
              { label: "Start", rect: { x: 24, y: 720, w: 345, h: 50 }, role: "button", fontPt: 17, fgColor: "#FFFFFF", bgColor: "#5B3FC4" },
              { label: "You can change this anytime in Settings.", rect: { x: 24, y: 786, w: 345, h: 16 }, role: "staticText", fontPt: 13, fgColor: isAndroid ? "onSurfaceVariant" : "secondaryLabel", bgColor: "#F2F2F7" }
            ],
            viewport: isAndroid ? { w: 412, h: 915 } : { w: 393, h: 852 }
          },
          example_call: isAndroid ? "audit_screen({ platform: \"android\", elements: [...], viewport: { w: 412, h: 915 } })" : "audit_ios_screen({ elements: [...], viewport: { w: 393, h: 852 } })"
        }, null, 2)
      }]
    };
  }

  var videoArtifacts = annotateVideoArtifacts(elements);
  var issues: Array<{ severity: "error" | "warning"; rule: string; message: string; fix: string }> = [];
  var passes: string[] = [];
  var interactiveRoles = ["button", "link", "cell", "tab", "tabbar", "menuitem", "switch", "slider", "stepper", "segmentedcontrol", "textfield", "searchfield", "tappable"];

  // ── Touch targets (44pt iOS / 48dp Android)
  var smallTargets: string[] = [];
  var interactiveCount = 0;
  for (var el of elements) {
    var role = (el.role || "").toLowerCase().replace(/[^a-z]/g, "");
    var isInteractive = interactiveRoles.indexOf(role) >= 0;
    if (!isInteractive) continue;
    interactiveCount++;
    if (el.rect.w < minTarget || el.rect.h < minTarget) {
      smallTargets.push((el.label ? "\"" + el.label + "\" " : "") + Math.round(el.rect.w) + "×" + Math.round(el.rect.h) + unit);
    }
  }
  if (interactiveCount === 0) passes.push("No interactive elements flagged for touch-target sizing");
  else if (smallTargets.length === 0) passes.push("All " + interactiveCount + " interactive elements meet the " + minTarget + "×" + minTarget + unit + " minimum");
  else issues.push({ severity: "error", rule: P + "-touch/min-target", message: smallTargets.length + " interactive element(s) below " + minTarget + "×" + minTarget + unit + ": " + smallTargets.join(", "), fix: isAndroid ? "Apply Modifier.minimumInteractiveComponentSize() or size the target ≥48×48dp — the visual glyph can stay smaller than the touch target." : "Expand the hit target to ≥44×44pt (padding or .contentShape + .frame(minWidth:44,minHeight:44))." });

  // ── Contrast (muted platform text roles warn rather than hard-fail)
  var contrastChecked = 0;
  var contrastFails = 0;
  for (var el2 of elements) {
    if (!el2.fgColor || !el2.bgColor) continue;
    var fg = resolveScreenColor(el2.fgColor, platform);
    var bg = resolveScreenColor(el2.bgColor, platform);
    if (!fg.hex || !bg.hex) continue;
    contrastChecked++;
    var ratio = getContrastRatio(fg.hex, bg.hex);
    var pt = el2.fontPt || 0;
    var isLarge = pt >= 18; // ~24px; HIG/Material/WCAG large-text threshold
    var threshold = isLarge ? 3 : 4.5;
    if (ratio >= threshold) continue;
    contrastFails++;
    var who = (el2.label ? "\"" + el2.label + "\"" : "element") + " (" + ratio + ":1, needs " + threshold + ":1)";
    if (fg.secondary) {
      issues.push({ severity: "warning", rule: P + "-contrast/secondary-label", message: isAndroid ? who + " uses a Material muted role (onSurfaceVariant/outline) — Material ships these for de-emphasized text, so it's acceptable, but verify legibility for critical content." : who + " uses an iOS platform-standard secondary/tertiary label color — Apple ships this, so it's acceptable per HIG, but verify legibility for critical text.", fix: isAndroid ? "For must-read text use onSurface; reserve onSurfaceVariant/outline for de-emphasized metadata." : "For must-read text prefer Color(.label); reserve secondaryLabel/tertiaryLabel for de-emphasized metadata." });
    } else {
      issues.push({ severity: "error", rule: P + "-contrast/wcag", message: who + " falls below contrast minimum.", fix: "Increase contrast to ≥" + threshold + ":1 — darken the text or lighten the background. Verify in both light and dark." });
    }
  }
  if (contrastChecked > 0 && contrastFails === 0) passes.push("All " + contrastChecked + " text/background pairs meet contrast minimums");
  else if (contrastChecked === 0) passes.push("No fg/bg color pairs supplied to score contrast");

  // ── Geometry: alignment / gap rhythm / optical balance (pt or dp)
  var rects = elements.map(function (e: any) { return e.rect; });
  var metrics: any = {};
  if (rects.length >= 3) {
    // Alignment: cluster left edges within 2 units.
    var colCounts = new Map<number, number>();
    for (var r of rects) {
      var matched: number | null = null;
      for (var c of Array.from(colCounts.keys())) { if (Math.abs(r.x - c) <= 2) { matched = c; break; } }
      if (matched !== null) colCounts.set(matched, (colCounts.get(matched) || 0) + 1);
      else colCounts.set(r.x, 1);
    }
    var sharedCols = Array.from(colCounts.values()).filter(function (n) { return n >= 2; }).length;
    var aligned = 0; colCounts.forEach(function (n) { if (n >= 2) aligned += n; });
    var alignRatio = aligned / rects.length;
    metrics.alignment = { shared_columns: sharedCols, aligned_ratio: Number(alignRatio.toFixed(2)) };
    if (alignRatio >= 0.6) passes.push(Math.round(alignRatio * 100) + "% of elements share an alignment column");
    else issues.push({ severity: "warning", rule: P + "-layout/alignment", message: "Weak alignment — only " + Math.round(alignRatio * 100) + "% of elements share a left edge with a sibling.", fix: isAndroid ? "Let a parent Column/LazyColumn dictate alignment; remove ad-hoc start padding that pushes children off the column." : "Let a parent VStack/Grid dictate alignment; remove ad-hoc leading padding that pushes children off the column." });

    // Gap rhythm.
    var vGaps: number[] = [];
    var byY = rects.slice().sort(function (a: any, b: any) { return a.y - b.y; });
    for (var i = 1; i < byY.length; i++) {
      var prev = byY[i - 1]; var cur = byY[i];
      var xo = Math.min(prev.x + prev.w, cur.x + cur.w) - Math.max(prev.x, cur.x);
      if (xo > 0) { var g = cur.y - (prev.y + prev.h); if (g > 0 && g < 200) vGaps.push(g); }
    }
    if (vGaps.length >= 3) {
      var mean = vGaps.reduce(function (a: number, b: number) { return a + b; }, 0) / vGaps.length;
      var variance = vGaps.reduce(function (a: number, b: number) { return a + (b - mean) * (b - mean); }, 0) / vGaps.length;
      var cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
      metrics.gap_rhythm = { samples: vGaps.length, coef_variation: Number(cv.toFixed(2)) };
      if (cv <= 0.5) passes.push("Vertical gaps are consistent (CV " + cv.toFixed(2) + ")");
      else issues.push({ severity: "warning", rule: P + "-layout/gap-rhythm", message: "Inconsistent vertical rhythm — gap coefficient of variation " + cv.toFixed(2) + ".", fix: isAndroid ? "Drive spacing from a single Arrangement.spacedBy() on the parent Column so siblings share one gap." : "Move per-child padding into a single VStack(spacing:) on the parent so siblings share one gap." });
    }

    // Optical balance about content midline.
    var minX = Infinity, maxX = -Infinity;
    for (var rb of rects) { if (rb.x < minX) minX = rb.x; if (rb.x + rb.w > maxX) maxX = rb.x + rb.w; }
    var mid = (minX + maxX) / 2; var halfW = (maxX - minX) / 2;
    var lT = 0, rT = 0, area = 0;
    for (var r2 of rects) {
      var a = r2.w * r2.h; var cx = r2.x + r2.w / 2; var d = Math.abs(cx - mid); area += a;
      if (cx < mid) lT += a * d; else if (cx > mid) rT += a * d;
    }
    var maxT = area * halfW; var skew = maxT > 0 ? Math.abs(lT - rT) / maxT : 0;
    metrics.balance = { skew_pct: Math.round(skew * 100) };
    if (skew <= 0.2) passes.push("Horizontal weight is balanced (skew " + Math.round(skew * 100) + "%)");
    else issues.push({ severity: "warning", rule: P + "-layout/optical-balance", message: "Layout is " + (lT > rT ? "left" : "right") + "-heavy — visual weight skewed " + Math.round(skew * 100) + "%.", fix: skew > 0.4 ? "Redistribute dense blocks toward center or add counterweight on the lighter side." : "Minor imbalance — confirm it's intentional." });
  }

  // ── Taste fidelity: pixel-derived screenshot traits vs the binding's
  // design_notes. Only the scheme/luminance subset is verifiable from pixels;
  // everything else answers unverifiable rather than guessed. No screenshot →
  // every note is unverifiable with the reason (never silently skipped).
  var tasteResolved = await resolveMobileTaste(tasteStore, project, profile);
  var noteAssessments: NoteAssessment[] | undefined = undefined;
  var screenTraits: PageTraits | undefined = undefined;
  if (tasteResolved && Object.keys(tasteResolved.binding.design_notes).length > 0) {
    var notes = tasteResolved.binding.design_notes;
    if (typeof screenshot === "string" && screenshot.length > 0) {
      screenTraits = await screenTraitsFromImage(screenshot);
      noteAssessments = assessDesignNotesImage(notes, screenTraits);
      for (var noteIssue of noteIssuesFromAssessments(notes, noteAssessments)) issues.push(noteIssue);
    } else {
      noteAssessments = Object.keys(notes).map(function (key) {
        return { key: key, status: "unverifiable" as const, expectation: "no screenshot to verify against", evidence: "binding has design_notes but no screenshot was provided — pass a base64 PNG screenshot to verify the color scheme, or audit the source with " + (platform === "android" ? "audit_screen/audit_rn" : "audit_swiftui") + " for API-level notes" };
      });
    }
  }

  var errors = issues.filter(function (i) { return i.severity === "error"; });
  var warnings = issues.filter(function (i) { return i.severity === "warning"; });
  var totalChecks = passes.length + issues.length;
  var failCount = errors.length;

  var result: any = {
    platform: platform,
    elements_analyzed: elements.length,
    viewport: viewport,
    screenshot_received: typeof screenshot === "string" ? screenshot.length + " base64 chars (" + (screenTraits ? "pixels decoded for taste-note scheme verification; geometry scored from snapshot" : "not decoded — geometry scored from snapshot") + ")" : false,
    score: totalChecks > 0 ? Math.round(((totalChecks - failCount) / totalChecks) * 100) : 100,
    grade: failCount === 0 ? "A" : failCount <= 2 ? "B" : failCount <= 4 ? "C" : "D",
    summary: passes.length + "/" + totalChecks + " checks passed" + (failCount > 0 ? " — " + failCount + " issue(s) to fix" : " — all clear"),
    passes: passes,
    errors: errors,
    warnings: warnings,
    fix_priority: errors.concat(warnings).map(function (i) { return i.rule + ": " + i.fix; }),
    metrics: metrics
  };

  if (tasteResolved && noteAssessments) {
    result.taste_binding = { profile: tasteResolved.profile, project: tasteResolved.binding.project, surface: tasteResolved.binding.surface };
    result.note_assessments = noteAssessments;
    if (screenTraits) result.screen_traits = { scheme: screenTraits.scheme, bg_luminance: screenTraits.bg_luminance };
  }
  if (videoArtifacts.length > 0) {
    result.unloaded_video_artifacts = videoArtifacts;
  }
  if (scroll_settle) {
    result.capture_guidance = "Scroll to bottom, wait 300ms for IntersectionObserver reveals, then call play() on preload=none videos before snapshotting.";
  }

  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
}

var screenElementSchema = {
  elements: z.array(z.object({
    label: z.string().optional(),
    rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
    role: z.string().optional().describe("Accessibility role/trait, e.g. button, link, cell, staticText, image, tab, textField"),
    fontPt: z.number().optional().describe("Effective font point/dp size, if text"),
    fgColor: z.string().optional().describe("Foreground color — hex (#1c1c1e), rgb(), or a platform semantic name ('secondaryLabel' iOS / 'onSurfaceVariant' Android)"),
    bgColor: z.string().optional().describe("Background color behind this element — hex, rgb(), or semantic name")
  })).optional().describe("Elements captured from the rendered screen via an accessibility/view-hierarchy snapshot"),
  viewport: z.object({ w: z.number(), h: z.number() }).optional().describe("Screen size in pt (iOS) or dp (Android) at capture time, e.g. {w:393,h:852} iPhone 15, {w:412,h:915} Pixel"),
  screenshot: z.string().optional().describe("Optional base64 PNG of the screen, for the caller's reference. Geometry is scored from the snapshot, not decoded pixels.")
};

// Canonical, framework-agnostic snapshot auditor. platform switches the touch
// minimum (44pt iOS / 48dp Android) and the muted-text color semantics.
server.tool(
  "audit_screen",
  "Audit a rendered mobile screen (iOS or Android) from a view-hierarchy/accessibility snapshot. Call with no arguments for the expected snapshot shape and how to capture it. Pass platform:\"android\" to score against the 48dp Material touch minimum and Material muted roles (onSurfaceVariant/outline = warn not fail); default platform:\"ios\" scores 44pt and treats secondaryLabel/tertiaryLabel as platform-standard. Both score touch targets, contrast, and visual rhythm (alignment, gap consistency, optical balance). Same return shape as audit_page.",
  Object.assign({
    platform: z.enum(["ios", "android"]).optional().describe("Target platform — 'ios' (default, 44pt minimum, iOS semantic colors) or 'android' (48dp minimum, Material semantic roles)"),
    scroll_settle: z.boolean().optional(),
    project: z.string().optional().describe("Project identifier — resolves a saved taste surface binding (see bind_taste_surface). When the binding carries design_notes and a screenshot is passed, the screenshot's pixels verify the color-scheme notes; results gain note_assessments."),
    profile: z.string().optional().describe("Taste profile owning the binding. Omit to search all stored profiles for one bound to the project.")
  }, screenElementSchema),
  async function({ elements, viewport, screenshot, platform, scroll_settle, project, profile }) {
    return auditScreenSnapshot(elements, viewport, screenshot, platform || "ios", scroll_settle, project, profile);
  }
);

// Back-compat alias — predates audit_screen. Identical to audit_screen with
// platform:"ios". Kept so existing iOS callers/scripts don't break.
server.tool(
  "audit_ios_screen",
  "Audit a rendered iOS screen from a view-hierarchy/accessibility snapshot (and optional screenshot). Alias of audit_screen with platform:\"ios\". Call with no arguments for the expected snapshot shape. Call with {elements:[{label,rect:{x,y,w,h},role,fontPt,fgColor,bgColor}],viewport:{w,h}} to score 44×44pt touch targets, contrast (with iOS secondaryLabel/tertiaryLabel treated as platform-standard — warn not fail), and visual rhythm (alignment, gap consistency, optical balance) in points. Same return shape as audit_page.",
  Object.assign({
    project: z.string().optional().describe("Project identifier — resolves a saved taste surface binding (see bind_taste_surface). When the binding carries design_notes and a screenshot is passed, the screenshot's pixels verify the color-scheme notes; results gain note_assessments."),
    profile: z.string().optional().describe("Taste profile owning the binding. Omit to search all stored profiles for one bound to the project.")
  }, screenElementSchema),
  async ({ elements, viewport, screenshot, project, profile }) => auditScreenSnapshot(elements, viewport, screenshot, "ios", undefined, project, profile)
);

// ── Tool 14d: audit_ios_privacy ────────────────────────────────────
//
// The "no sketchy issues" gate. Reads Info.plist OR an Expo app.json (+
// optional PRIVACY.md, entitlements, and source) and flags usage strings that
// are vague or contradict the code, unused permissions, ATS/cleartext
// exceptions, secrets shipped in the bundle, and default data-egress paths
// that aren't disclosed at the point of choice. Same return shape as audit_page.

// Serialize a JS value (from Expo app.json's ios.infoPlist) back into plist
// XML so the same regex/key checks the native path uses work uniformly.
function objToPlistXml(val: any): string {
  if (typeof val === "string") return "<string>" + val + "</string>";
  if (typeof val === "boolean") return val ? "<true/>" : "<false/>";
  if (typeof val === "number") return "<integer>" + val + "</integer>";
  if (Array.isArray(val)) return "<array>" + val.map(objToPlistXml).join("") + "</array>";
  if (val && typeof val === "object") {
    var out = "<dict>";
    for (var k of Object.keys(val)) out += "<key>" + k + "</key>" + objToPlistXml(val[k]);
    return out + "</dict>";
  }
  return "<string></string>";
}

server.tool(
  "audit_ios_privacy",
  "Audit an iOS or React Native/Expo app's privacy posture for App Review and user trust. Reads a native Info.plist XML OR an Expo app.json (managed Expo apps have no Info.plist) — plus optional PRIVACY.md, entitlements, and source. Flags: NS*UsageDescription strings that are vague/missing or contradict the code (e.g. a HealthKit write claim the code never fulfills), entitlements/permissions and Android permissions the app doesn't use, ATS cleartext exceptions and non-HTTPS endpoints, secrets/keys shipped in the bundle or app.json, and default data-egress paths not disclosed at the point of choice (a pre-selected 'Recommended' option that silently sends personal data to a server). Same return shape as audit_page.",
  {
    info_plist: z.string().optional().describe("Raw Info.plist XML (native iOS / bare RN). Provide this OR app_json."),
    app_json: z.string().optional().describe("Expo app.json / app.config JSON (managed RN). Its expo.ios.infoPlist, expo.android.permissions, plugins, and extra are audited."),
    privacy_md: z.string().optional().describe("Optional PRIVACY.md / privacy policy text to cross-reference against declared permissions and default behavior"),
    entitlements: z.string().optional().describe("Optional .entitlements XML"),
    source: z.string().optional().describe("Optional concatenated source (Swift or JS/TS) — enables code-vs-declaration contradiction checks and default-egress detection")
  },
  async ({ info_plist, app_json, privacy_md, entitlements, source }) => {
    var issues: Array<{ severity: "error" | "warning"; rule: string; message: string; fix: string }> = [];
    var passes: string[] = [];
    var src = source || "";
    var policy = privacy_md || "";
    var ent = entitlements || "";

    // The string-side twin of the empty-array defect, and the worst instance
    // measured in the 2026-08-19 sweep: `{ info_plist: "   \n  " }` is TRUTHY,
    // so a whitespace-only plist walked past a `!info_plist` guard, found no
    // secret-shaped keys in a document with no keys, and came back
    // score: 100, grade: "A", "1/1 privacy checks passed - all clear".
    // A blank document is not an app with nothing to declare. `!v` is the wrong
    // question for a string; emptiness is v.trim().length === 0.
    if (isBlankString(info_plist) && isBlankString(app_json)) {
      return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: "Provide either info_plist (native) or app_json (Expo). A blank or whitespace-only document is not an audit subject and is not a pass.", platform: "ios" }, null, 2) }] };
    }

    // Build one plist-XML blob the existing checks run against. For Expo, we
    // serialize expo.ios.infoPlist back into plist XML and append the raw
    // app.json (so the secret scan also sees expo.extra/keys), and collect
    // Android permissions + plugins for RN-specific checks.
    var isExpo = !!app_json && !info_plist;
    var androidPerms: string[] = [];
    var expoPlugins: string[] = [];
    var plistXml = info_plist || "";
    if (app_json) {
      try {
        var aj = JSON.parse(app_json);
        var expo = aj.expo || aj;
        if (expo && expo.android && Array.isArray(expo.android.permissions)) androidPerms = expo.android.permissions;
        if (expo && Array.isArray(expo.plugins)) expoPlugins = expo.plugins.map(function (p: any) { return Array.isArray(p) ? p[0] : p; }).filter(function (p: any) { return typeof p === "string"; });
        // Serialize the whole expo config to plist XML so every check runs
        // uniformly: ios.infoPlist (usage strings + ATS), plus extra/config
        // where Expo secrets and Google API keys hide.
        if (expo) plistXml += objToPlistXml(expo);
      } catch (_e) {
        return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: "app_json is not valid JSON.", platform: "ios" }, null, 2) }] };
      }
    }
    var info_plist_text = plistXml; // alias used by the regex-based checks below
    var plist = parsePlistKeys(plistXml);

    // ── Usage descriptions: present + specific
    var usageKeys = Object.keys(plist).filter(function (k) { return /UsageDescription$/.test(k); });
    var vague: string[] = [];
    for (var uk of usageKeys) {
      var val = (plist[uk] || "").trim();
      if (val.length < 15 || /^\$\(/.test(val) || /\buse[sd]? your data\b/i.test(val)) vague.push(uk);
    }
    if (usageKeys.length > 0 && vague.length === 0) passes.push("All " + usageKeys.length + " usage description(s) are specific");
    if (vague.length > 0) issues.push({ severity: "warning", rule: "ios-privacy/vague-usage", message: "Vague or placeholder usage description(s): " + vague.join(", "), fix: "Write a specific, user-facing reason for each permission that matches what the app actually does." });

    // ── Code-vs-declaration contradiction: HealthKit write
    var declaresHealthWrite = !!plist["NSHealthUpdateUsageDescription"];
    // The authoritative signal for a HealthKit WRITE is a non-empty toShare:
    // set in requestAuthorization — you can't write without requesting share
    // authorization. (A bare .save( would false-positive on Core Data saves.)
    var codeWritesHealth = /toShare:\s*\[\s*[A-Za-z.]/.test(src);
    var codeSharesEmpty = /toShare:\s*\[\s*\]/.test(src);
    var hasHealthKitEntitlement = /com\.apple\.developer\.healthkit/.test(ent);
    if (declaresHealthWrite && src.length > 0 && !codeWritesHealth) {
      if (hasHealthKitEntitlement) {
        // CRITICAL: with the HealthKit entitlement present, Apple's upload
        // validator REQUIRES NSHealthUpdateUsageDescription even when the app
        // never writes (toShare: []). Removing it fails the upload with error
        // 90683 ("Missing purpose string in Info.plist"). The contradiction is
        // real, but deletion breaks the build — the real fix is to drop the
        // write capability so the entitlement matches actual use, not to delete
        // the string. Keep this a warning, never an error.
        issues.push({ severity: "warning", rule: "ios-privacy/unfulfilled-claim", message: "Info.plist declares NSHealthUpdateUsageDescription (write to Health) but the code never writes to HealthKit" + (codeSharesEmpty ? " (requestAuthorization uses toShare: [])" : "") + ". The HealthKit entitlement is present, so Apple's upload validator REQUIRES this string — removing it fails the upload with error 90683 even though the app never writes. App Review (5.1.1) separately scrutinizes capabilities the app doesn't exercise.", fix: "Do NOT remove the usage string while the HealthKit entitlement is present (upload error 90683). The real fix is to drop the write capability so the entitlement matches actual use: stop requesting write authorization (don't pass a non-empty toShare:) and remove the HealthKit-write entitlement, OR implement the write the description promises. Since toShare: [] means the prompt never shows at runtime, you can also word the string conditionally to keep it honest." });
      } else {
        // No HealthKit entitlement: the orphan usage string is safe to remove.
        issues.push({ severity: "error", rule: "ios-privacy/unfulfilled-claim", message: "Info.plist declares NSHealthUpdateUsageDescription (write to Health) but the code never writes to HealthKit" + (codeSharesEmpty ? " (requestAuthorization uses toShare: [])" : "") + ", and there is no HealthKit entitlement. This contradicts the permission prompt and risks App Review rejection.", fix: "Remove NSHealthUpdateUsageDescription — no HealthKit entitlement is present, so removal is safe and will not trigger upload error 90683 — or implement the write the description promises." });
      }
    } else if (declaresHealthWrite) {
      passes.push("HealthKit write permission declared (verify the code actually writes)");
    }
    if (codeWritesHealth && !declaresHealthWrite) {
      issues.push({ severity: "error", rule: "ios-privacy/missing-usage", message: "Code writes to HealthKit (non-empty toShare:) but Info.plist has no NSHealthUpdateUsageDescription — this will crash on the authorization request.", fix: "Add a specific NSHealthUpdateUsageDescription string." });
    }
    if (plist["NSHealthShareUsageDescription"] && src.length > 0) {
      if (/HKHealthStore|HealthKit|requestAuthorization\(/.test(src)) passes.push("HealthKit read permission matches HealthKit usage in code");
    }

    // ── Entitlements not exercised
    if (/com\.apple\.developer\.healthkit/.test(ent) && !/HealthKit|HKHealthStore/.test(src) && src.length > 0) {
      issues.push({ severity: "warning", rule: "ios-privacy/unused-entitlement", message: "HealthKit entitlement present but no HealthKit usage found in the supplied source.", fix: "Remove the entitlement if the app doesn't use HealthKit, or include the source that does." });
    }

    // ── ATS / cleartext
    if (/<key>\s*NSAllowsArbitraryLoads\s*<\/key>\s*<true\s*\/>/.test(info_plist_text)) {
      issues.push({ severity: "error", rule: "ios-privacy/ats-global", message: "NSAllowsArbitraryLoads = true disables App Transport Security app-wide — all cleartext HTTP is allowed.", fix: "Remove the global opt-out. Scope any necessary exception to a specific NSExceptionDomains entry over HTTPS, or justify it in the App Review notes." });
    } else if (/NSExceptionAllowsInsecureHTTPLoads\s*<\/key>\s*<true\s*\/>/.test(info_plist_text)) {
      var domMatch = info_plist_text.match(/<key>([\d.]+|[a-z0-9.-]+\.[a-z]{2,})<\/key>\s*<dict>[\s\S]*?NSExceptionAllowsInsecureHTTPLoads/i);
      issues.push({ severity: "warning", rule: "ios-privacy/ats-exception", message: "Cleartext HTTP is allowed via an ATS exception" + (domMatch ? " for " + domMatch[1] : "") + ". Acceptable when scoped to a known host (e.g. a LAN/Tailscale IP), but confirm no personal data rides over plain HTTP.", fix: "Keep the exception scoped to the single host, document why in App Review notes, and prefer HTTPS even on the local network where possible." });
    } else if (usageKeys.length > 0) {
      passes.push("No global ATS opt-out (no NSAllowsArbitraryLoads)");
    }

    // ── Secrets / keys shipped in the bundle
    var secretRe = /<key>([A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|APIKEY|API_KEY|PRIVATE_KEY|CLIENT_SECRET)[A-Za-z0-9_]*)<\/key>\s*<string>([\s\S]*?)<\/string>/gi;
    var secM: RegExpExecArray | null;
    var secretFindings: string[] = [];
    var caughtKeys: Record<string, boolean> = {};
    var realSecret = false;
    while ((secM = secretRe.exec(info_plist_text)) !== null) {
      var skey = secM[1]; var sval = (secM[2] || "").trim();
      var isPlaceholder = sval === "" || sval === skey || /^\$\(/.test(sval) || /^[A-Z_]+$/.test(sval);
      secretFindings.push(skey + (isPlaceholder ? " (placeholder)" : " (LOOKS REAL)"));
      caughtKeys[skey] = true;
      if (!isPlaceholder) realSecret = true;
    }
    var manifestName = isExpo ? "app.json" : "Info.plist";
    if (secretFindings.length > 0) {
      issues.push({ severity: realSecret ? "error" : "warning", rule: "ios-privacy/secret-in-bundle", message: "Secret-shaped key(s) in " + manifestName + " ship inside the app and are trivially extractable: " + secretFindings.join(", ") + ". Client secrets in particular must never live in the app.", fix: "Remove secrets from " + manifestName + ". Keep client secrets server-side (proxy the OAuth token exchange); store per-user tokens in the Keychain / expo-secure-store at runtime." });
    } else {
      passes.push("No secret-shaped keys found in " + manifestName);
    }
    // Bearer/proxy tokens shipped in the binary (build-injected) — softer note,
    // but only for token keys the secret net above didn't already report.
    var tokRe = /<key>([A-Za-z0-9_]*(?:ProxyToken|AuthToken|BearerToken)[A-Za-z0-9_]*)<\/key>/g;
    var tokM: RegExpExecArray | null;
    var tokenKeys: string[] = [];
    while ((tokM = tokRe.exec(info_plist_text)) !== null) { if (!caughtKeys[tokM[1]]) tokenKeys.push(tokM[1]); }
    if (tokenKeys.length > 0) {
      issues.push({ severity: "warning", rule: "ios-privacy/token-in-bundle", message: "Bearer/proxy token key(s) present in Info.plist (" + tokenKeys.join(", ") + "). Even if build-injected, anything in Info.plist ships in the binary and can be read from the IPA.", fix: "Don't ship a shared bearer token in the app. Mint short-lived per-device tokens, or require the user's own credentials." });
    }
    // Hardcoded keys in source.
    if (src && /(sk-[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_\-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN (?:RSA )?PRIVATE KEY-----)/.test(src)) {
      issues.push({ severity: "error", rule: "ios-privacy/hardcoded-key", message: "A hardcoded API key / secret appears in the source.", fix: "Remove it from source. Load secrets at runtime from the Keychain / expo-secure-store or a server, never compile them into the app." });
    }

    // ── Android permissions (Expo) — flag dangerous perms not exercised in code
    if (androidPerms.length > 0) {
      var DANGEROUS = ["CAMERA", "RECORD_AUDIO", "ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "READ_CONTACTS", "WRITE_CONTACTS", "READ_CALENDAR", "READ_SMS", "READ_EXTERNAL_STORAGE", "BODY_SENSORS", "ACTIVITY_RECOGNITION"];
      var dangerousRequested = androidPerms.map(function (p) { return p.split(".").pop() || p; }).filter(function (p) { return DANGEROUS.indexOf(p) >= 0; });
      if (dangerousRequested.length > 0) {
        issues.push({ severity: "warning", rule: "ios-privacy/android-permissions", message: "app.json requests Android runtime permission(s): " + dangerousRequested.join(", ") + ". Each must be justified to the user at request time and have a matching disclosure.", fix: "Request each permission only when the feature is used, with an in-context rationale; remove any the app doesn't actually exercise." });
      } else {
        passes.push("Android permissions are limited to non-dangerous ones");
      }
    }

    // ── Expo: reward secure secret storage
    if (isExpo) {
      if (expoPlugins.indexOf("expo-secure-store") >= 0 || /expo-secure-store|SecureStore\./.test(src)) {
        passes.push("Uses expo-secure-store (Keychain/Keystore) for token storage");
      }
    }

    // ── Default data-egress not disclosed at the point of choice
    if (src) {
      var defaultHosted = /=\s*\.hosted\b|mode:\s*Mode\s*=\s*\.hosted|@State[^\n]*=\s*\.hosted/.test(src);
      var recommendedBadge = /badge:\s*"Recommended"|"Recommended"/.test(src);
      var hostedEgress = /cloud|hosted|proxy|server/i.test(src);
      var weakInlineDisclosure = /change this anytime in Settings|change (?:it|this) (?:later|anytime)/i.test(src);
      var policyConfirmsEgress = /transit our server|sent to .*hosted|hosted proxy|do transit/i.test(policy);
      if (defaultHosted && recommendedBadge && hostedEgress) {
        issues.push({ severity: "warning", rule: "ios-privacy/undisclosed-default-egress", message: "The default-selected onboarding option is a 'Recommended' cloud/hosted mode that sends personal data off-device" + (policyConfirmsEgress ? ", and PRIVACY.md confirms messages 'transit our server'" : "") + (weakInlineDisclosure ? ", yet the only inline disclosure is 'you can change this in Settings'" : "") + ". Defaulting users into off-device data transmission without disclosing it at the point of choice risks App Review §5.1.1 and erodes trust.", fix: "Disclose the data-egress consequence inline on the choice itself (a sentence under 'Just try it', or a 'what leaves your device' line), or don't pre-select the hosted option as the default." });
      } else if (defaultHosted && hostedEgress) {
        passes.push("Default mode sends data off-device — verify it's disclosed at the point of choice");
      }
    }

    // ── Policy coverage sanity (light)
    if (policy) {
      if (plist["NSCameraUsageDescription"] && !/camera|photo|image/i.test(policy)) {
        issues.push({ severity: "warning", rule: "ios-privacy/policy-gap", message: "Info.plist requests camera access but PRIVACY.md doesn't mention the camera or photos.", fix: "Add a line to the privacy policy describing what camera/photo data is used for and where it goes." });
      } else if (plist["NSCameraUsageDescription"]) {
        passes.push("Camera usage is reflected in the privacy policy");
      }
    }

    var errors = issues.filter(function (i) { return i.severity === "error"; });
    var warnings = issues.filter(function (i) { return i.severity === "warning"; });
    var totalChecks = passes.length + issues.length;
    var failCount = errors.length;

    var result = {
      platform: "ios",
      score: totalChecks > 0 ? Math.round(((totalChecks - failCount) / totalChecks) * 100) : 100,
      grade: failCount === 0 ? "A" : failCount <= 2 ? "B" : failCount <= 4 ? "C" : "D",
      summary: passes.length + "/" + totalChecks + " privacy checks passed" + (failCount > 0 ? " — " + failCount + " issue(s) to fix" : " — all clear"),
      passes: passes,
      errors: errors,
      warnings: warnings,
      fix_priority: errors.concat(warnings).map(function (i) { return i.rule + ": " + i.fix; })
    };

    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
  }
);

// ════════════════════════════════════════════════════════════════════
// React Native / Expo audit. Additive. RN authors JSX that renders to
// native iOS + Android widgets, so audit_ios_screen already scores its
// *rendered* output (an accessibility snapshot is platform-level, not
// framework-level). This tool covers the JSX/StyleSheet *source* layer —
// the RN analog of audit_swiftui — graded against the iOS HIG + Android
// Material conventions RN has to satisfy on both platforms.
// ════════════════════════════════════════════════════════════════════

var RN_TOUCHABLES = ["TouchableOpacity", "TouchableHighlight", "TouchableWithoutFeedback", "Pressable", "TouchableNativeFeedback"];

// Walk from a JSX element's opening "<" to the ">" that closes its opening
// tag, ignoring ">" that appears inside attribute braces (e.g. onPress={() =>
// ...} or icon={<Foo/>}). Returns the opening-tag attribute span.
function jsxOpenTag(src: string, tagStart: number): string {
  var depth = 0;
  for (var i = tagStart; i < src.length; i++) {
    var ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === ">" && depth <= 0) return src.slice(tagStart, i + 1);
  }
  return src.slice(tagStart, Math.min(src.length, tagStart + 600));
}

// RN principles returned by get_principles({platform:"react-native"}).
var RN_HIG_PRINCIPLES = [
  { id: "rn-touch-targets", name: "44/48pt hit targets", summary: "Touchables must be ≥44pt (iOS) / 48dp (Android). Grow the hit area with padding or hitSlop, not just the glyph.", verify: ["Pressable/Touchable* render ≥44pt, or use hitSlop", "Icon-only buttons especially get an expanded hit area"] },
  { id: "rn-accessibility", name: "Accessibility props", summary: "Every touchable and meaningful image needs accessibilityLabel + accessibilityRole so VoiceOver and TalkBack can announce it.", verify: ["Touchables have accessibilityRole=\"button\" + accessibilityLabel", "Decorative images set accessible={false}", "accessibilityState reflects disabled/selected"] },
  { id: "rn-dynamic-type", name: "Dynamic Type / font scaling", summary: "Leave allowFontScaling on (the default) so text honors the OS text-size setting; never hardcode tiny font sizes.", verify: ["No allowFontScaling={false}", "No fontSize below ~13", "Layout survives the largest accessibility text size"] },
  { id: "rn-safe-areas", name: "Safe areas", summary: "Wrap screens in SafeAreaView / useSafeAreaInsets so content clears the notch, Dynamic Island, status bar, and home indicator on both platforms.", verify: ["Screens use SafeAreaView or useSafeAreaInsets", "edges are scoped where a bar should bleed", "Android edge-to-edge handled"] },
  { id: "rn-dark-mode", name: "Dark mode", summary: "Adapt to the OS appearance with useColorScheme()/Appearance and a theme — unless the app is intentionally single-mode.", verify: ["Colors come from a theme keyed on useColorScheme(), not scattered hex", "Both appearances verified — or userInterfaceStyle pins a single mode on purpose"] },
  { id: "rn-platform-parity", name: "iOS + Android parity", summary: "RN ships to both platforms; respect each one's conventions with Platform.select and platform files.", verify: ["Platform.OS/Platform.select for divergent behavior", "Navigation/back gestures feel native on each", "Material ripple on Android, opacity on iOS"] },
  { id: "rn-secrets", name: "Secrets & permissions", summary: "Keep API keys out of the JS bundle (it's shippable plaintext); store tokens in expo-secure-store / Keychain; request only the permissions you use.", verify: ["No API keys/secrets committed in source or app.json extra", "Tokens in expo-secure-store / Keychain at runtime", "app.json declares only the iOS usage strings + Android permissions actually used"] }
];

var RN_CHECKLIST = [
  "Every touchable is ≥44pt (iOS) / 48dp (Android), or uses hitSlop to expand the hit area?",
  "Touchables have accessibilityRole and accessibilityLabel; decorative images set accessible={false}?",
  "No allowFontScaling={false}, and no fontSize below ~13?",
  "Screens use SafeAreaView / useSafeAreaInsets so content clears the notch, status bar, and home indicator?",
  "Colors adapt to light/dark via useColorScheme() + a theme — unless the app intentionally pins one mode?",
  "Platform.select / platform files handle iOS vs Android differences (ripple vs opacity, navigation)?",
  "VoiceOver (iOS) and TalkBack (Android) both announce every interactive element correctly?",
  "No API keys/secrets in the JS bundle or app.json — tokens live in expo-secure-store / Keychain?",
  "app.json declares only the iOS usage strings and Android permissions the app actually uses?",
  "Tested on a real device on both platforms (Expo Go / dev build), not just one simulator?"
];

// ── Tool 14e: audit_rn ─────────────────────────────────────────────

server.tool(
  "audit_rn",
  "Audit React Native / Expo source (JSX/TSX + StyleSheet) against the iOS HIG + Android Material conventions RN must satisfy. Flags touchables missing accessibilityLabel/accessibilityRole, touchables below 44pt without hitSlop, allowFontScaling={false}, fontSize below ~13, screens without SafeAreaView, and (for multi-mode apps) hardcoded colors with no useColorScheme/Appearance dark-mode handling. Rewards SafeAreaView, hitSlop, Platform-aware code, and a theme. RN-native checks only — no web/CSS or SwiftUI rules. Same return shape as audit_page. (RN renders to native widgets, so audit_ios_screen scores the rendered screen.)",
  {
    source: z.union([z.string(), z.array(z.string())]).describe("React Native source — a single screen/component as a string, or an array of file contents. Concatenated before analysis."),
    color_scheme: z.enum(["light", "dark", "automatic"]).optional().describe("The app's declared appearance (Expo app.json userInterfaceStyle). 'light' or 'dark' means single-mode by design — the dark-mode adaptation check is then suppressed. Default: automatic."),
    strict: z.boolean().optional().describe("Strict mode — also count warnings as failures for grading. Default: false"),
    project: z.string().optional().describe("Project identifier — resolves a saved taste surface binding (see bind_taste_surface). When the binding carries design_notes, each note is verified against the source (Animated/Reanimated, BlurView, haptics, fonts) and returned in note_assessments; missing notes count toward the grade."),
    profile: z.string().optional().describe("Taste profile owning the binding. Omit to search all stored profiles for one bound to the project.")
  },
  async ({ source, color_scheme, strict, project, profile }) => {
    var src = Array.isArray(source) ? source.join("\n") : source;
    // An EMPTY input is not a clean bill of health. Scoring 0 elements as
    // 100/A "all clear" is an affirmative false claim about an app nobody
    // audited - the reviewer's own fixture, submitted empty by accident,
    // came back green. audit_ios_privacy already refuses this way; the three
    // source/snapshot audits did not, and the grade formula's `total > 0 ?
    // ... : 100` fallback is what manufactured the 100.
    if (typeof src !== "string" || src.trim() === "") {
      return refuseEmptyInput("No React Native source to audit. Provide 'source' as a non-empty file string or array of file contents — empty source cannot be scored, and is not a pass.", { platform: "react-native" });
    }
    var isStrict = strict || false;
    var issues: Array<{ severity: "error" | "warning"; rule: string; message: string; fix: string }> = [];
    var passes: string[] = [];

    // ── Touchables: accessibility + touch target
    var touchableCount = 0, missingA11y = 0;
    var tinyTargets: string[] = [];
    var hasHitSlop = /hitSlop/.test(src);
    for (var tname of RN_TOUCHABLES) {
      var tre = new RegExp("<" + tname + "\\b", "g");
      var tm: RegExpExecArray | null;
      while ((tm = tre.exec(src)) !== null) {
        touchableCount++;
        var span = jsxOpenTag(src, tm.index);
        if (!/accessibilityLabel|accessibilityRole|accessible\s*=/.test(span)) missingA11y++;
        // Inline fixed frame under the minimum, with no hitSlop on this element.
        var wMatch = span.match(/\bwidth:\s*(\d+(?:\.\d+)?)/);
        var hMatch = span.match(/\bheight:\s*(\d+(?:\.\d+)?)/);
        if (wMatch && hMatch && parseFloat(wMatch[1]) < 44 && parseFloat(hMatch[1]) < 44 && !/hitSlop/.test(span)) {
          tinyTargets.push(wMatch[1] + "×" + hMatch[1]);
        }
      }
    }
    if (touchableCount > 0) {
      if (missingA11y === 0) passes.push("All " + touchableCount + " touchables expose accessibilityLabel/Role");
      else issues.push({ severity: "warning", rule: "rn-a11y/touchable-label", message: missingA11y + " of " + touchableCount + " touchables have no accessibilityLabel/accessibilityRole — VoiceOver and TalkBack can't announce them.", fix: "Add accessibilityRole=\"button\" and a descriptive accessibilityLabel to each Touchable/Pressable (or accessibilityState for disabled/selected)." });
    }
    if (tinyTargets.length > 0) {
      issues.push({ severity: "error", rule: "rn-touch/min-target", message: tinyTargets.length + " touchable(s) with an inline frame below 44pt and no hitSlop: " + tinyTargets.join(", "), fix: "Grow the hit area to ≥44pt (iOS) / 48dp (Android) with padding, or add hitSlop={{top:8,bottom:8,left:8,right:8}}." });
    }

    // ── Font scaling + tiny sizes
    if (/allowFontScaling\s*=\s*\{?\s*false/.test(src)) {
      issues.push({ severity: "warning", rule: "rn-typography/font-scaling", message: "allowFontScaling={false} disables Dynamic Type — text won't grow for users who need larger sizes.", fix: "Remove allowFontScaling={false} (it defaults to true). If clipping is the worry, fix the layout, not the scaling." });
    } else {
      passes.push("Text honors Dynamic Type (no allowFontScaling={false})");
    }
    var fontSizes: number[] = [];
    var fsRe = /fontSize:\s*(\d+(?:\.\d+)?)/g;
    var fsm: RegExpExecArray | null;
    while ((fsm = fsRe.exec(src)) !== null) fontSizes.push(parseFloat(fsm[1]));
    var smallFonts = Array.from(new Set(fontSizes.filter(function (n) { return n < 13; })));
    if (smallFonts.length === 0 && fontSizes.length > 0) passes.push("All " + fontSizes.length + " fontSize values ≥ 13");
    else if (smallFonts.length > 0) issues.push({ severity: "warning", rule: "rn-typography/min-size", message: "fontSize below the ~13pt readability floor: " + smallFonts.join(", "), fix: "Raise small text to ≥13. Reserve the smallest sizes for incidental metadata, not labels users must read." });

    // ── Safe areas
    var hasSafe = /SafeAreaView|useSafeAreaInsets|SafeAreaProvider/.test(src);
    var looksLikeScreen = /export default function|export default class|export const \w+ = \(\)/.test(src) && /<(View|ScrollView|KeyboardAvoidingView)\b/.test(src);
    if (hasSafe) passes.push("Handles safe areas (SafeAreaView / useSafeAreaInsets)");
    else if (looksLikeScreen) issues.push({ severity: "warning", rule: "rn-layout/safe-area", message: "Screen-level component with no SafeAreaView / useSafeAreaInsets — content can hide under the notch, status bar, or home indicator.", fix: "Wrap the screen in <SafeAreaView> (react-native-safe-area-context) or apply useSafeAreaInsets() padding." });

    // ── Dark mode (suppressed for intentionally single-mode apps)
    var hasScheme = /useColorScheme|Appearance\.|useTheme\s*\(|createTheme/.test(src);
    var hexRe = /(?:color|backgroundColor|borderColor|tintColor|shadowColor)\s*:\s*['"]#[0-9a-fA-F]{3,8}['"]/g;
    var hexCount = (src.match(hexRe) || []).length;
    if (color_scheme === "light" || color_scheme === "dark") {
      passes.push("App pins a single appearance (" + color_scheme + ") by design — dark-mode adaptation not required");
    } else if (hasScheme) {
      passes.push("Adapts to OS appearance (useColorScheme / Appearance)");
    } else if (hexCount >= 6) {
      issues.push({ severity: "warning", rule: "rn-color/dark-mode", message: hexCount + " hardcoded colors and no useColorScheme/Appearance — the UI won't adapt to light/dark.", fix: "Source colors from a theme keyed on useColorScheme(), or set userInterfaceStyle in app.json if single-mode is intended (pass color_scheme to silence this)." });
    }

    // ── Rewards
    if (hasHitSlop) passes.push("Uses hitSlop to expand hit areas");
    if (/Platform\.(OS|select)\b|\.ios\.|\.android\./.test(src)) passes.push("Handles iOS/Android differences (Platform)");

    // ── Taste fidelity: verify the binding's design_notes against the source
    var taste = await applySourceTasteNotes(tasteStore, src, "rn", issues, project, profile);

    var errors = issues.filter(function (i) { return i.severity === "error"; });
    var warnings = issues.filter(function (i) { return i.severity === "warning"; });
    var totalChecks = passes.length + issues.length;
    var failCount = isStrict ? issues.length : errors.length;

    var result: any = {
      platform: "react-native",
      score: totalChecks > 0 ? Math.round(((totalChecks - failCount) / totalChecks) * 100) : 100,
      grade: failCount === 0 ? "A" : failCount <= 2 ? "B" : failCount <= 4 ? "C" : "D",
      summary: passes.length + "/" + totalChecks + " RN checks passed" + (failCount > 0 ? " — " + failCount + " issue(s) to fix" : " — all clear"),
      passes: passes,
      errors: errors,
      warnings: isStrict ? warnings.map(function (w) { return Object.assign({}, w, { severity: "error" as const }); }) : warnings,
      fix_priority: errors.concat(warnings).map(function (i) { return i.rule + ": " + i.fix; })
    };
    if (taste) {
      result.taste_binding = { profile: taste.profile, project: taste.project, surface: taste.surface };
      result.note_assessments = taste.note_assessments;
    }

    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
  }
);

// ── Content design systems ─────────────────────────────────────────
// Parallel to tokens/: voice & tone guides from real brands. Content
// principles and patterns are loaded into the regular principles/pattern
// arrays and reachable through get_principles/get_pattern as well — these
// tools are the discoverable shortcuts.

server.tool(
  "list_content_systems",
  "Browse available content design systems — brand voice and tone guides (Conversational Product Voice, GOV.UK, Shopify Polaris, Atlassian). Filter by category or search by name.",
  {
    category: z.string().optional().describe("Filter by category: commerce-saas, government, marketing-saas, productivity-saas"),
    search: z.string().optional().describe("Search by name, description, or tag")
  },
  async ({ category, search }) => {
    var registry = loadContentRegistry();
    var systems = registry.systems;
    var available = getAvailableContentSystemIds();

    // The category set is derived from the entries themselves rather than
    // transcribed from the description, so it cannot drift from the data.
    var knownCategories = Array.from(new Set(systems.map((s: any) => s.category).filter(Boolean))).sort();
    var categoryMatched = true;
    if (category) {
      categoryMatched = knownCategories.indexOf(category) !== -1;
      systems = systems.filter((s: any) => s.category === category);
    }
    if (search) {
      var q = search.toLowerCase();
      systems = systems.filter((s: any) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        (s.tags && s.tags.some((t: string) => t.includes(q)))
      );
    }

    systems = systems.map((s: any) => ({
      ...s,
      content_available: available.includes(s.id)
    }));

    // Same rule as list_design_systems: an unknown category and an empty
    // category are indistinguishable without this.
    var contentPayload: any = { count: systems.length, systems };
    if (category && !categoryMatched) {
      contentPayload.category_note = "No category named '" + category + "' exists, so nothing could match. Categories available: " + knownCategories.join(", ");
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(contentPayload, null, 2)
      }]
    };
  }
);

server.tool(
  "get_content_system",
  "Get a brand's content design system — voice attributes, tone shifts by context, vocabulary (use/avoid/never), grammar rules, content patterns for errors/empty-states/buttons/etc., and inclusive language guidance.",
  {
    id: z.string().describe("Content system ID (e.g. 'conversational-product-voice', 'gov-uk', 'shopify-polaris', 'atlassian')"),
    section: z.enum(["all", "voice", "tone_shifts", "vocabulary", "grammar", "content-patterns", "inclusive-language"]).optional().describe("Return just one section. Default: all.")
  },
  async ({ id, section }) => {
    var sys = loadContentSystem(id);
    if (!sys) {
      return { isError: true,
        content: [{
          type: "text" as const,
          text: "Content system '" + id + "' not found. Use list_content_systems to see available systems."
        }]
      };
    }

    var output: any = sys;
    if (section && section !== "all") {
      var slice: Record<string, any> = {
        "$name": sys["$name"],
        "$description": sys["$description"],
        url: sys.url
      };
      if (sys[section] !== undefined) slice[section] = sys[section];
      output = slice;
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(output, null, 2)
      }]
    };
  }
);

server.tool(
  "get_content_principles",
  "Get UX-writing principles — clarity over cleverness, active voice, error-message anatomy, inclusive language, voice vs tone, and more. Filter by the writing context (e.g. 'error messages', 'notifications', 'form labels').",
  {
    context: z.string().optional().describe("What you're writing for (e.g. 'error messages', 'onboarding copy', 'empty state', 'notification'). Omit to get all UX-writing principles."),
    format: z.enum(["full", "checklist", "brief"]).optional().describe("Output format: full (all details), checklist (implications + violations), brief (just summary). Default: full")
  },
  async ({ context, format }) => {
    var fmt = format || "full";
    var uxWriting = allPrinciples.filter(p => p.category === "ux-writing");

    var results = uxWriting;
    var contextMatched = true;
    if (context) {
      results = uxWriting.filter(p => {
        var tagMatch = p.applies_to ? matchesTags(p.applies_to, context) : false;
        var textMatch = textSearch(p.name + " " + p.summary + " " + p.description, context);
        return tagMatch || textMatch;
      });
      // An unmatched context must not silently widen to the whole bank while
      // the payload still echoes the context -- the caller asked to narrow and
      // was handed everything, reported as a successful filter. Returning all
      // is still the useful answer, so the fallback stays; what changes is that
      // it SAYS so, and the echoed context stops claiming the filter applied.
      if (results.length === 0) {
        results = uxWriting;
        contextMatched = false;
      }
    }

    var formatted = results.map(p => formatPrinciple(p, fmt));

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          context: context || "all ux-writing principles",
          context_match: !context ? "not requested" : (contextMatched ? "matched" : "none"),
          context_match_note: (context && !contextMatched)
            ? "No UX-writing principle matched context '" + context + "', so ALL ux-writing principles are returned rather than a filtered set."
            : undefined,
          count: formatted.length,
          principles: formatted
        }, null, 2)
      }]
    };
  }
);

server.tool(
  "get_content_pattern",
  "Get content design patterns — copy recipes for error messages, empty-state copy, notifications, and form validation. Returns do's, don'ts, good/bad examples, evidence, and a checklist.",
  {
    type: z.enum(["error-messages", "empty-state-copy", "notifications", "form-validation"]).describe("Content pattern type")
  },
  async ({ type }) => {
    var pattern = allPatterns.find(p => p.id === type && p.category === "content");
    if (!pattern) {
      return { isError: true,
        content: [{
          type: "text" as const,
          text: "Content pattern '" + type + "' not found. Available: error-messages, empty-state-copy, notifications, form-validation."
        }]
      };
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(pattern, null, 2)
      }]
    };
  }
);

// ── Research / service-design / brand tools ───────────────────────

server.tool(
  "get_research_method",
  "Get research method details — qualitative (interviews, contextual inquiry, diary, field, intercept), quantitative (surveys, analytics, A/B tests, benchmarking, clickstream), or usability (moderated, unmoderated, 5-second, card sort, tree test, heuristic eval). Returns specific protocols, do/don't guidance, evidence, and a checklist. Use when the user is designing a study or asking how to measure something.",
  {
    category: z.enum(["qualitative", "quantitative", "usability", "all"]).optional().describe("Which family of methods. Default: all."),
    search: z.string().optional().describe("Search within methods by name or description.")
  },
  async ({ category, search }) => {
    var methods = loadResearchMethods();
    var result = methods;
    if (category && category !== "all") {
      result = methods.filter((m: any) => m.id && m.id.startsWith(category));
    }
    if (search) {
      var q = search.toLowerCase();
      result = result.filter((m: any) =>
        (m.name && m.name.toLowerCase().includes(q)) ||
        (m.summary && m.summary.toLowerCase().includes(q)) ||
        (m.patterns && m.patterns.some((p: any) =>
          (p.name && p.name.toLowerCase().includes(q)) ||
          (p.description && p.description.toLowerCase().includes(q))
        ))
      );
    }
    // `category` is a closed enum, so an invalid one cannot arrive from a
    // conformant client and needs no validation here. `search` is freeform,
    // and a term matching nothing returns an honest count: 0 that says nothing
    // about WHY -- indistinguishable from a family with no methods in it.
    var methodPayload: any = { count: result.length, methods: result };
    if (result.length === 0) {
      methodPayload.no_match_note = "No research method matched" +
        (search ? " search '" + search + "'" : "") +
        (category && category !== "all" ? " within category '" + category + "'" : "") +
        ". Categories: qualitative, quantitative, usability, all. Omit `search` to list every method in the category.";
    }
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(methodPayload, null, 2)
      }]
    };
  }
);

server.tool(
  "get_metrics_framework",
  "Get a product-metrics framework — HEART (Google), AARRR/Pirate (Dave McClure), North Star Metric, Conversion Funnel, RICE Scoring, or OKRs. Returns structure, when-to-use, pitfalls, and examples. Use when the user asks 'how should we measure success?' or 'what metrics should we track?'",
  {
    id: z.string().optional().describe("Framework id (heart, aarrr, north-star-metric, conversion-funnel, rice-scoring, okrs). Omit to list all."),
    search: z.string().optional().describe("Search for a framework by name or summary.")
  },
  async ({ id, search }) => {
    var frameworks = loadMetricsFrameworks();
    var flat: any[] = [];
    for (var file of frameworks) {
      if (Array.isArray(file?.frameworks)) flat = flat.concat(file.frameworks.map((f: any) => ({ ...f, source_file: file.id })));
    }
    if (id) {
      var match = flat.find(f => f.id === id);
      if (!match) {
        return { isError: true, content: [{ type: "text" as const, text: "Framework '" + id + "' not found. Available: " + flat.map(f => f.id).join(", ") }] };
      }
      return { content: [{ type: "text" as const, text: JSON.stringify(match, null, 2) }] };
    }
    if (search) {
      var q = search.toLowerCase();
      flat = flat.filter(f => (f.name && f.name.toLowerCase().includes(q)) || (f.summary && f.summary.toLowerCase().includes(q)));
    }
    return { content: [{ type: "text" as const, text: JSON.stringify({ count: flat.length, frameworks: flat }, null, 2) }] };
  }
);

server.tool(
  "get_service_pattern",
  "Get a service design pattern — service blueprinting, human handoff, signup-as-service, omnichannel continuity, or moments of truth / recovery. Returns patterns, do/don't guidance, evidence, and a checklist. Use when the user is designing a service flow, escalation, cross-channel experience, or moment of truth.",
  {
    type: z.enum(["service-blueprinting", "human-handoff", "signup-as-service", "omnichannel-continuity", "moments-of-truth"]).describe("Service design pattern type")
  },
  async ({ type }) => {
    var pattern = allPatterns.find(p => p.id === type && p.category === "service-design");
    if (!pattern) {
      return { isError: true,
        content: [{
          type: "text" as const,
          text: "Service pattern '" + type + "' not found. Available: service-blueprinting, human-handoff, signup-as-service, omnichannel-continuity, moments-of-truth."
        }]
      };
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(pattern, null, 2) }] };
  }
);

server.tool(
  "get_service_standard",
  "Get the GOV.UK Service Standard — 14 points the UK government uses to assess whether a public service is ready to launch. Widely applicable as a rigorous service-quality checklist beyond government. Use when the user asks how to evaluate a whole service.",
  async () => {
    var frameworks = loadServiceFrameworks();
    var govuk = frameworks.find((f: any) => f.id === "gov-uk-service-standard");
    if (!govuk) {
      return { isError: true, content: [{ type: "text" as const, text: "GOV.UK service standard not found." }] };
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(govuk, null, 2) }] };
  }
);

server.tool(
  "generate_service_blueprint",
  "Render a service blueprint as a self-contained HTML page. Supports two modes: (1) classic Shostack single-actor blueprint — user action, frontstage, backstage, support, evidence, pain/delight; (2) two-actor HI-loop blueprint — when `actors` is supplied, renders two swim lanes with a line of interaction between them (e.g. customer ↔ lawyer, patient ↔ doctor, buyer ↔ agent). Each actor gets their own actions, frontstage (what they see), and evidence. Optionally accepts an ideal-state to render side-by-side with the current state.",
  {
    service_name: z.string().describe("Name of the service (e.g. 'Free trial signup', 'Client intake', 'Restaurant reservation')"),
    subtitle: z.string().optional().describe("Short description or context line under the title"),
    actors: z.object({
      a: z.object({ label: z.string() }).optional().describe("Actor A label (default: 'User'). Use when you want to name the first side (e.g. 'Customer', 'Patient')."),
      b: z.object({ label: z.string() }).describe("Actor B label (e.g. 'Lawyer', 'Doctor', 'Agent'). Presence of this field switches to two-actor layout.")
    }).optional().describe("Omit for classic single-actor Shostack blueprint. Provide to render a two-swim-lane HI-loop blueprint with a line of interaction between the two sides."),
    current: z.array(z.object({
      label: z.string().describe("Step label (e.g. 'Discover', 'Sign up', 'First use')"),
      user_action: z.string().optional().describe("In single-actor: what the user does. In two-actor: what actor A does."),
      frontstage: z.string().optional().describe("In single-actor: what the user SEES (UI, agent greeting). In two-actor: what actor A sees."),
      backstage: z.string().optional().describe("What neither actor sees directly — shared systems, internal processes, back-office work"),
      support: z.string().optional().describe("Supporting processes, systems, third-party dependencies"),
      evidence: z.string().optional().describe("In single-actor: artifact user receives. In two-actor: artifact actor A has."),
      pain_point: z.string().optional().describe("Known pain point at this step (shown as red callout)"),
      delight: z.string().optional().describe("Designed moment of delight at this step (shown as green callout)"),
      actor_b: z.object({
        action: z.string().optional().describe("What actor B does in this step"),
        frontstage: z.string().optional().describe("What actor B sees — their own UI, tools, views"),
        evidence: z.string().optional().describe("Artifact actor B has — case file, notes, record")
      }).optional().describe("Only used when `actors.b` is provided. Captures the other side of the interaction.")
    })).describe("The current-state blueprint as an array of steps"),
    ideal: z.array(z.object({
      label: z.string(),
      user_action: z.string().optional(),
      frontstage: z.string().optional(),
      backstage: z.string().optional(),
      support: z.string().optional(),
      evidence: z.string().optional(),
      pain_point: z.string().optional(),
      delight: z.string().optional(),
      actor_b: z.object({
        action: z.string().optional(),
        frontstage: z.string().optional(),
        evidence: z.string().optional()
      }).optional()
    })).optional().describe("Optional ideal-state blueprint — if provided, output shows current AND ideal side-by-side")
  },
  async ({ service_name, subtitle, actors, current, ideal }) => {
    if (isBlankString(service_name) || !Array.isArray(current) || current.length === 0) {
      return refuseEmptyInput("No service to map. Provide a non-empty 'service_name' and at least one step in 'current' — a blueprint of zero steps is a document about nothing.", { tool: "generate_service_blueprint" });
    }
    var html = generateServiceBlueprintHtml(
      { service_name, subtitle, steps: current as BlueprintStep[], actors: actors as BlueprintActors | undefined },
      ideal ? { service_name, steps: ideal as BlueprintStep[], actors: actors as BlueprintActors | undefined } : null
    );
    return { content: [{ type: "text" as const, text: html }] };
  }
);

server.tool(
  "get_brand_principles",
  "Get brand and visual-design principles — logo usage (clear space, min sizes, variants, placement, restraint), gradient usage (hierarchy, palette, contrast, trend vs signature), imagery (consistency, representation, purpose), visual hierarchy, and brand-as-system thinking. Use when the user asks about branding, logos, gradients, imagery, visual consistency, or how to treat a brand across surfaces.",
  {
    topic: z.string().optional().describe("Filter by topic: 'logo', 'gradient', 'imagery', 'hierarchy', 'system', or a freeform search term. Omit to return all brand principles."),
    format: z.enum(["full", "checklist", "brief"]).optional().describe("Output format. Default: full.")
  },
  async ({ topic, format }) => {
    var fmt = format || "full";
    var brand = allPrinciples.filter(p => p.category === "brand");
    var results = brand;
    var topicMatched = true;
    if (topic) {
      var q = topic.toLowerCase();
      results = brand.filter(p => {
        var idMatch = p.id.toLowerCase().includes(q);
        var nameMatch = p.name.toLowerCase().includes(q);
        var appliesMatch = p.applies_to ? matchesTags(p.applies_to, topic) : false;
        var textMatch = textSearch(p.name + " " + p.summary + " " + p.description, topic);
        return idMatch || nameMatch || appliesMatch || textMatch;
      });
      // Same rule as get_content_principles: widening on no match is fine,
      // silently claiming the topic filter applied is not.
      if (results.length === 0) {
        results = brand;
        topicMatched = false;
      }
    }
    var formatted = results.map(p => formatPrinciple(p, fmt));
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          topic: topic || "all brand principles",
          topic_match: !topic ? "not requested" : (topicMatched ? "matched" : "none"),
          topic_match_note: (topic && !topicMatched)
            ? "No brand principle matched topic '" + topic + "', so ALL brand principles are returned rather than a filtered set. Named topics: logo, gradient, imagery, hierarchy, system."
            : undefined,
          count: formatted.length,
          principles: formatted
        }, null, 2)
      }]
    };
  }
);

server.tool(
  "get_brand_trends",
  "Get current brand and visual-design trends — what's working in 2026 and where each trend fits or fails. Includes bento grids, monospace type, neon-on-dark-glass, generative patterns, brutalism rebound, AI-generated imagery, lowercase/mixed case. Each trend is time-stamped — treat as a calibration signal, not a prescription.",
  async () => {
    var trends = loadBrandTrends();
    return { content: [{ type: "text" as const, text: JSON.stringify({ count: trends.length, trends: trends }, null, 2) }] };
  }
);

// ── Creative studio tools ───────────────────────────────────────────

server.tool(
  "list_creative_models",
  "Browse Raven's provider-agnostic creative model catalog. These are capability slots for image, video, 3D, audio, character consistency, and creative analysis. Each entry lists typical inputs and best-for guidance.",
  {
    media_type: z.enum(["image", "video", "audio", "3d", "campaign", "analysis"]).optional().describe("Filter by media type."),
    capability: z.string().optional().describe("Filter by capability, e.g. product-photoshoot, text-to-video, brand-kit, ugc-ad.")
  },
  async function (params: { media_type?: string; capability?: string }) {
    var models = CREATIVE_MODEL_CATALOG.slice();
    if (params.media_type) models = models.filter(function (m) { return m.media_type === params.media_type; });
    if (params.capability) {
      var q = params.capability.toLowerCase();
      models = models.filter(function (m) {
        return (m.capabilities || []).some(function (c: string) { return c.toLowerCase().includes(q); }) ||
          (m.best_for || []).some(function (b: string) { return b.toLowerCase().includes(q); });
      });
    }
    var creativeModelsPayload: Record<string, unknown> = {
      count: models.length,
      models: models
    };
    if (!(remote || isRemoteRuntime())) {
      // The runner contract is only actionable where create_generation_job exists.
      creativeModelsPayload.execution = {
        default: "draft payload only",
        runner_env: "RAVEN_CREATIVE_RUNNER",
        runner_contract: "Executable reads one job JSON object from stdin and returns JSON on stdout."
      };
    }
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(creativeModelsPayload, null, 2)
      }]
    };
  }
);

server.tool(
  "list_creative_presets",
  "Browse Raven creative presets for product photoshoots, marketplace cards, UGC ads, TV spots, cinematic reveals, social launch packs, storyboards, and infographics.",
  {
    media_type: z.enum(["image", "video", "campaign"]).optional().describe("Filter presets by media type."),
    search: z.string().optional().describe("Search preset name or description.")
  },
  async function (params: { media_type?: string; search?: string }) {
    var presets = CREATIVE_PRESETS.slice();
    if (params.media_type) presets = presets.filter(function (p) { return p.media_type === params.media_type; });
    if (params.search) {
      var q = params.search.toLowerCase();
      presets = presets.filter(function (p) { return (p.id + " " + p.description + " " + p.prompt_frame).toLowerCase().includes(q); });
    }
    return { content: [{ type: "text" as const, text: JSON.stringify({ count: presets.length, presets: presets }, null, 2) }] };
  }
);

server.tool(
  "create_brand_profile",
  "Create or update a local brand profile used by Raven creative jobs. Stores colors, fonts, tone, audience, constraints, product notes, and asset references locally under ~/.raven/creative by default.",
  {
    name: z.string().describe("Brand or project name."),
    id: z.string().optional().describe("Optional stable ID. If omitted, Raven creates one from the name."),
    description: z.string().optional().describe("What the brand/product is."),
    colors: z.array(z.string()).optional().describe("Brand colors, preferably hex or token names."),
    fonts: z.array(z.string()).optional().describe("Brand fonts or type guidance."),
    tone: z.string().optional().describe("Voice and tone guidance."),
    audience: z.string().optional().describe("Primary audience/customer."),
    product: z.string().optional().describe("Product or offer notes."),
    constraints: z.array(z.string()).optional().describe("Rules to honor: no claims, legal notes, visual constraints."),
    asset_ids: z.array(z.string()).optional().describe("Existing Raven creative asset IDs tied to this brand.")
  },
  async function (params: any) {
    var id = params.id ? safeRecordId(params.id) : safeRecordId(params.name);
    var record = writeCreativeRecord("brands", {
      id: id,
      name: params.name,
      description: params.description || "",
      colors: params.colors || [],
      fonts: params.fonts || [],
      tone: params.tone || "",
      audience: params.audience || "",
      product: params.product || "",
      constraints: params.constraints || [],
      asset_ids: params.asset_ids || []
    });
    return { content: [{ type: "text" as const, text: JSON.stringify({ brand_profile: record, storage: recordPath("brands", record.id) }, null, 2) }] };
  }
);

server.tool(
  "get_brand_profile",
  "Read a local Raven creative brand profile by ID.",
  {
    id: z.string().describe("Brand profile ID.")
  },
  async function (params: { id: string }) {
    var record = readCreativeRecord("brands", params.id, true);
    if (!record) {
      return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: "Brand profile not found", id: params.id }, null, 2) }] };
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(record, null, 2) }] };
  }
);

server.tool(
  "list_brand_profiles",
  "List local Raven creative brand profiles.",
  async function () {
    var brands = listCreativeRecords("brands");
    return { content: [{ type: "text" as const, text: JSON.stringify({ count: brands.length, brands: brands.map(summarizeCreativeRecord) }, null, 2) }] };
  }
);

server.tool(
  "register_creative_asset",
  "Register a local or remote creative asset for Raven jobs. This is the local-first analog of upload: Raven stores metadata and a URI/path, not the file bytes.",
  {
    uri: z.string().describe("Local path or URL to the asset."),
    type: z.enum(["image", "video", "audio", "document", "3d", "url", "other"]).describe("Asset type."),
    name: z.string().optional().describe("Human-readable name."),
    description: z.string().optional().describe("What this asset should be used for."),
    tags: z.array(z.string()).optional().describe("Search tags."),
    metadata: z.record(z.any()).optional().describe("Optional non-secret metadata.")
  },
  async function (params: any) {
    var isUrl = /^https?:\/\//i.test(params.uri);
    var warnings: string[] = [];
    if (!isUrl) {
      try {
        if (!allowedExists(params.uri)) warnings.push("Local path does not exist on this machine right now; record saved as a reference only.");
      } catch (error) {
        if (!(error instanceof PathRefused)) throw error;
        // The same answer whether or not it exists.
        warnings.push("Local path is outside the allowed folders and was not checked; record saved as a reference only.");
      }
    }
    var record = writeCreativeRecord("assets", {
      id: makeRecordId("asset", params.name || params.type),
      name: params.name || params.uri.split("/").pop() || params.type,
      uri: params.uri,
      type: params.type,
      description: params.description || "",
      tags: params.tags || [],
      metadata: params.metadata || {},
      warnings: warnings
    });
    return { content: [{ type: "text" as const, text: JSON.stringify({ asset: record, storage: recordPath("assets", record.id) }, null, 2) }] };
  }
);

server.tool(
  "create_character_profile",
  "Create a local character/identity reference profile for consistent image or video generation. Raven stores reference asset IDs and provider-training payloads; actual identity training happens only through a configured provider runner.",
  {
    name: z.string().describe("Character, spokesperson, founder, avatar, or product persona name."),
    reference_asset_ids: z.array(z.string()).min(1).describe("Raven creative asset IDs for reference images/videos."),
    id: z.string().optional().describe("Optional stable ID."),
    description: z.string().optional().describe("Visual/personality description."),
    consistency_notes: z.string().optional().describe("What must stay consistent across generations."),
    provider_training_id: z.string().optional().describe("External provider training/character ID if already trained."),
    metadata: z.record(z.any()).optional().describe("Optional non-secret metadata.")
  },
  async function (params: any) {
    var refs = loadOptionalCreativeRefs("assets", params.reference_asset_ids);
    var missing = params.reference_asset_ids.filter(function (id: string) {
      return !refs.some(function (r) { return r.id === safeRecordId(id); });
    });
    var id = params.id ? safeRecordId(params.id) : makeRecordId("character", params.name);
    var record = writeCreativeRecord("characters", {
      id: id,
      name: params.name,
      reference_asset_ids: params.reference_asset_ids.map(safeRecordId),
      description: params.description || "",
      consistency_notes: params.consistency_notes || "",
      provider_training_id: params.provider_training_id || null,
      status: params.provider_training_id ? "trained_external" : "reference_set_ready",
      missing_reference_asset_ids: missing,
      metadata: params.metadata || {},
      training_payload: {
        name: params.name,
        reference_assets: refs.map(function (r) { return { id: r.id, uri: r.uri, type: r.type }; }),
        description: params.description || "",
        consistency_notes: params.consistency_notes || ""
      }
    });
    return { content: [{ type: "text" as const, text: JSON.stringify({ character_profile: record, storage: recordPath("characters", record.id) }, null, 2) }] };
  }
);

server.tool(
  "create_generation_job",
  "Create a Raven creative generation job for image, video, 3D, audio, campaign, or analysis. Returns a brand-aware provider payload. If execute=true and RAVEN_CREATIVE_RUNNER is configured, Raven submits the job to that local runner.",
  {
    media_type: z.enum(["image", "video", "audio", "3d", "campaign", "analysis"]).describe("Output type."),
    prompt: z.string().describe("Creative request."),
    objective: z.string().optional().describe("Business or audience goal."),
    model: z.string().optional().describe("Raven model slot or external provider model ID."),
    provider: z.string().optional().describe("Provider label for the downstream runner."),
    preset: z.string().optional().describe("Preset ID from list_creative_presets."),
    brand_profile_id: z.string().optional().describe("Local Raven brand profile ID."),
    character_profile_id: z.string().optional().describe("Local Raven character profile ID."),
    reference_asset_ids: z.array(z.string()).optional().describe("Local Raven creative asset IDs."),
    aspect_ratio: z.string().optional().describe("Target aspect ratio, e.g. 1:1, 16:9, 9:16."),
    duration_seconds: z.number().positive().max(600).optional().describe("Video/audio duration."),
    output_count: z.number().int().min(1).max(100).optional().describe("Number of variants to request."),
    quality: z.enum(["draft", "standard", "high", "4k"]).optional().describe("Requested quality tier."),
    channel: z.string().optional().describe("Target channel, e.g. TikTok, YouTube Shorts, blog, marketplace."),
    execute: z.boolean().optional().describe("Submit through RAVEN_CREATIVE_RUNNER now. Default false.")
  },
  async function (params: any) {
    var payload = buildGenerationPayload(params);
    var job = writeCreativeRecord("jobs", {
      id: makeRecordId("job", params.media_type),
      status: params.execute ? "submitting" : "draft",
      media_type: params.media_type,
      prompt: params.prompt,
      objective: params.objective || "",
      model: payload.model,
      provider: payload.provider,
      preset: payload.preset,
      brand_profile_id: params.brand_profile_id ? safeRecordId(params.brand_profile_id) : null,
      character_profile_id: params.character_profile_id ? safeRecordId(params.character_profile_id) : null,
      reference_asset_ids: (params.reference_asset_ids || []).map(safeRecordId),
      provider_payload: payload,
      outputs: []
    });
    if (params.execute) {
      var runnerResult = runCreativeRunner(job);
      job.status = runnerResult.status;
      job.runner = runnerResult;
      if (runnerResult.result && Array.isArray(runnerResult.result.outputs)) job.outputs = runnerResult.result.outputs;
      job = writeCreativeRecord("jobs", job);
    }
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          job: job,
          next_step: job.status === "draft"
            ? "Review provider_payload or call create_generation_job with execute=true after configuring RAVEN_CREATIVE_RUNNER."
            : "Check get_generation_job for status and outputs."
        }, null, 2)
      }]
    };
  }
);

server.tool(
  "get_generation_job",
  "Read a Raven creative generation job by ID.",
  {
    id: z.string().describe("Generation job ID.")
  },
  async function (params: { id: string }) {
    var job = readCreativeRecord("jobs", params.id, true);
    if (!job) return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: "Generation job not found", id: params.id }, null, 2) }] };
    return { content: [{ type: "text" as const, text: JSON.stringify(job, null, 2) }] };
  }
);

server.tool(
  "list_generation_jobs",
  "List local Raven creative generation jobs.",
  {
    status: z.string().optional().describe("Filter by status: draft, needs_runner, submitted, completed, failed."),
    media_type: z.enum(["image", "video", "audio", "3d", "campaign", "analysis"]).optional().describe("Filter by media type."),
    limit: z.number().int().min(1).max(100).optional().describe("Max jobs to return. Default 25.")
  },
  async function (params: { status?: string; media_type?: string; limit?: number }) {
    var jobs = listCreativeRecords("jobs").sort(function (a, b) { return String(b.updated_at).localeCompare(String(a.updated_at)); });
    if (params.status) jobs = jobs.filter(function (j) { return j.status === params.status; });
    if (params.media_type) jobs = jobs.filter(function (j) { return j.media_type === params.media_type; });
    jobs = jobs.slice(0, params.limit || 25);
    return { content: [{ type: "text" as const, text: JSON.stringify({ count: jobs.length, jobs: jobs.map(summarizeCreativeRecord) }, null, 2) }] };
  }
);

server.tool(
  "plan_creative_campaign",
  "Plan a multi-asset creative campaign and optionally create draft generation jobs. Covers Higgsfield-like workflows: product photos, UGC/video ads, marketplace cards, launch/social packs, storyboards, and channel cutdowns.",
  {
    campaign_name: z.string().describe("Campaign name."),
    product_or_offer: z.string().describe("Product, service, feature, or offer."),
    audience: z.string().describe("Target audience."),
    goal: z.enum(["awareness", "conversion", "retention", "launch", "research", "sales"]).describe("Primary campaign goal."),
    channels: z.array(z.string()).min(1).describe("Target channels: TikTok, Reels, YouTube Shorts, web, marketplace, LinkedIn, etc."),
    brand_profile_id: z.string().optional().describe("Local Raven brand profile ID."),
    source_asset_ids: z.array(z.string()).optional().describe("Raven creative asset IDs to use as source/reference."),
    formats: z.array(z.string()).optional().describe("Preset IDs to force. Defaults inferred from channels."),
    variants_per_format: z.number().int().min(1).max(5).optional().describe("How many draft job variants per format. Default 2."),
    create_jobs: z.boolean().optional().describe("Create draft generation jobs. Default true.")
  },
  async function (params: any) {
    var formats = params.formats && params.formats.length ? params.formats.map(safeRecordId) : channelFormats(params.channels);
    var variants = params.variants_per_format || 2;
    var createJobs = params.create_jobs !== false;
    var brand = params.brand_profile_id ? readCreativeRecord("brands", params.brand_profile_id, true) : null;
    var jobs: any[] = [];
    var shotList: any[] = [];

    for (var format of formats) {
      var preset = getCreativePreset(format) || { id: format, media_type: "image", default_outputs: ["variant"], prompt_frame: "" };
      var outputs = (preset.default_outputs || ["variant"]).slice(0, variants);
      for (var i = 0; i < outputs.length; i++) {
        var beat = outputs[i];
        var prompt = params.product_or_offer + " for " + params.audience + ". Format: " + preset.id + ". Variant: " + beat + ". Goal: " + params.goal + ".";
        var mediaType = preset.media_type === "campaign" ? "image" : preset.media_type;
        var jobParams = {
          media_type: mediaType,
          prompt: prompt,
          objective: params.goal,
          preset: preset.id,
          brand_profile_id: params.brand_profile_id,
          reference_asset_ids: params.source_asset_ids || [],
          channel: params.channels.join(", "),
          output_count: 1,
          quality: "standard"
        };
        var payload = buildGenerationPayload(jobParams);
        var planned = {
          format: preset.id,
          variant: beat,
          media_type: mediaType,
          prompt: prompt,
          provider_payload: payload
        };
        shotList.push(planned);
        if (createJobs) {
          var saved = writeCreativeRecord("jobs", {
            id: makeRecordId("job", preset.id),
            status: "draft",
            media_type: mediaType,
            prompt: prompt,
            objective: params.goal,
            model: payload.model,
            provider: payload.provider,
            preset: preset.id,
            brand_profile_id: params.brand_profile_id ? safeRecordId(params.brand_profile_id) : null,
            character_profile_id: null,
            reference_asset_ids: (params.source_asset_ids || []).map(safeRecordId),
            provider_payload: payload,
            outputs: []
          });
          jobs.push(summarizeCreativeRecord(saved));
        }
      }
    }

    var campaign = writeCreativeRecord("campaigns", {
      id: makeRecordId("campaign", params.campaign_name),
      name: params.campaign_name,
      product_or_offer: params.product_or_offer,
      audience: params.audience,
      goal: params.goal,
      channels: params.channels,
      brand_profile_id: params.brand_profile_id ? safeRecordId(params.brand_profile_id) : null,
      brand_snapshot: brand ? { name: brand.name, tone: brand.tone, colors: brand.colors } : null,
      formats: formats,
      source_asset_ids: (params.source_asset_ids || []).map(safeRecordId),
      shot_list: shotList,
      job_ids: jobs.map(function (j) { return j.id; })
    });

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          campaign: campaign,
          jobs_created: jobs,
          coverage: {
            product_photos: formats.includes("product-photoshoot") || formats.includes("marketplace-cards"),
            short_video_ads: formats.includes("ugc-ad") || formats.includes("tv-spot") || formats.includes("cinematic-reveal"),
            social_launch_pack: formats.includes("social-pack"),
            brand_aware: !!brand
          }
        }, null, 2)
      }]
    };
  }
);

server.tool(
  "score_creative",
  "Score a creative prompt, script, or ad concept for hook strength, benefit clarity, product signal, call-to-action, channel fit, audience fit, and brand fit. This is a transparent heuristic, not a proprietary prediction model.",
  {
    creative_text: z.string().describe("Prompt, script, ad copy, or creative concept to score."),
    channel: z.string().optional().describe("Target channel."),
    brand_profile_id: z.string().optional().describe("Local Raven brand profile ID."),
    audience: z.string().optional().describe("Target audience if not in a brand profile.")
  },
  async function (params: any) {
    if (isBlankString(params.creative_text)) {
      return refuseEmptyInput("No creative to score. Provide non-empty 'creative_text' — blank copy cannot be scored, and is not a 70/C.", { tool: "score_creative" });
    }
    var brand = params.brand_profile_id ? readCreativeRecord("brands", params.brand_profile_id, true) : null;
    var audience = params.audience || (brand && brand.audience) || "";
    var result = scoreCreativeText(params.creative_text, params.channel, brand, audience);
    return { content: [{ type: "text" as const, text: JSON.stringify({ ...result, channel: params.channel || null, audience: audience || null, brand_profile_id: brand ? brand.id : null }, null, 2) }] };
  }
);

// ── Cross-page consistency audit ─────────────────────────────────────
// audit_consistency: takes ≥2 pages ({name, html}) and flags divergence in
// content-container width and hero heading tier across the corpus. Addresses
// GitHub issue #9 — the single-blob audit blind spot where each page passes
// audit_page clean but the pages disagree with each other.

server.tool(
  "audit_consistency",
  "Audit multiple pages for cross-page consistency of content-container width and hero heading tier. Pass ≥2 pages ({name, html}) collected from different routes on the same site. Infers the canonical (modal) value from the corpus when no token is supplied, so you need not know the project's design token in advance. Flags the issue #9 single-blob blind spot: pages that each pass audit_page but silently disagree with each other on container width or hero size class. Returns per-page extraction (container_px, container_classes, hero_classes, signatures), consistency dimensions with reference values, outlier page names, issues[], score (100/50/0 → A/C/D), and a plain-text summary. Pure offline — no browser, no network.",
  {
    pages: z.array(
      z.object({
        name: z.string().min(1).describe("Page route or label (e.g. \"/\", \"/changelog\", \"get-started\")."),
        html: z.string().min(1).describe("Full HTML source for the page, including any <style> blocks.")
      })
    ).min(2).describe("At least 2 pages to compare. Each entry is {name, html}."),
    container_token: z.number().optional().describe("Project's canonical container width in px (e.g. 1152). When supplied, container divergence is measured against this token rather than the corpus modal."),
    hero_token: z.string().optional().describe("Canonical hero heading class signature (e.g. \"text-display-xl\" or \"64\"). When supplied, hero divergence is measured against this token rather than the corpus modal.")
  },
  async function(params: { pages: Array<{ name: string; html: string }>; container_token?: number; hero_token?: string }) {
    if (!params.pages || params.pages.length < 2) {
      return { isError: true,
        content: [{
          type: "text" as const,
          text: "Provide at least 2 pages ({name, html}) to compare for cross-page consistency."
        }]
      };
    }
    var result = auditConsistency(params.pages, {
      container_token: params.container_token,
      hero_token: params.hero_token
    });
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(result, null, 2)
      }]
    };
  }
);

// ── Reflection ─────────────────────────────────────────────────────
// Summarize the local usage log so the user (or Claude acting on their
// behalf) can see what Raven is being asked to do, and what it's often
// missing. Feeds the "Raven gets smarter from how you use it" loop —
// nothing leaves the machine unless the user chooses to share.

server.tool(
  "raven_reflect",
  "Summarize how Raven has been used on this machine over the last N days. Reports which tools are called most, which audit warnings fire repeatedly (→ likely gaps in Raven's knowledge), which patterns and design systems you look up, and which companies you ask for brand styles. Call this when the user asks 'what have I been building with Raven' or 'what's Raven missing'. All data is read from a local log ($RAVEN_USAGE_LOG or ~/.raven/usage.jsonl) — nothing is fetched over the network.",
  {
    days: z.number().int().min(1).max(365).optional().describe("How many days back to include. Default: 30.")
  },
  async function (params: { days?: number }) {
    if (!USAGE_LOG_ENABLED) {
      return { content: [{ type: "text" as const, text: "Usage logging is disabled on this machine (RAVEN_NO_USAGE_LOG=1). No data to reflect on." }] };
    }
    var days = params.days || 30;
    var entries = readUsageSince(days);
    if (entries.length === 0) {
      return { content: [{ type: "text" as const, text: "No usage logged in the last " + days + " days. Log path: " + USAGE_LOG_PATH }] };
    }

    var toolCounts: Record<string, number> = {};
    var warningCounts: Record<string, number> = {};
    var patternTypes: Record<string, number> = {};
    var systemsLookedUp: Record<string, number> = {};
    var brandsLookedUp: Record<string, number> = {};
    var searchLayers: Record<string, number> = {};
    var auditScores: number[] = [];

    for (var e of entries) {
      toolCounts[e.tool] = (toolCounts[e.tool] || 0) + 1;
      var ins = e.insight || {};
      if (Array.isArray(ins.warnings)) {
        for (var w of ins.warnings) warningCounts[w] = (warningCounts[w] || 0) + 1;
      }
      if (typeof ins.score === "number") auditScores.push(ins.score);
      if (e.tool === "get_pattern" && ins.type) patternTypes[ins.type] = (patternTypes[ins.type] || 0) + 1;
      if (e.tool === "get_design_system" && ins.system) systemsLookedUp[ins.system] = (systemsLookedUp[ins.system] || 0) + 1;
      if (e.tool === "get_brand_system" && ins.company) brandsLookedUp[ins.company] = (brandsLookedUp[ins.company] || 0) + 1;
      if (e.tool === "search_knowledge" && ins.layer) searchLayers[ins.layer] = (searchLayers[ins.layer] || 0) + 1;
    }

    function topN<T extends string | number>(counts: Record<T, number>, n: number): Array<[T, number]> {
      return Object.entries(counts).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, n) as Array<[T, number]>;
    }

    var avgScore = auditScores.length ? Math.round(auditScores.reduce((a, b) => a + b, 0) / auditScores.length) : null;

    var firstT = entries[0].t;
    var lastT = entries[entries.length - 1].t;

    var summary = {
      window: { days: days, first_call: firstT, last_call: lastT, total_calls: entries.length },
      tool_usage: Object.fromEntries(topN(toolCounts, 20)),
      audit: {
        calls: auditScores.length,
        avg_score: avgScore,
        recurring_warnings: Object.fromEntries(topN(warningCounts, 15))
      },
      patterns_requested: Object.fromEntries(topN(patternTypes, 10)),
      design_systems_used: Object.fromEntries(topN(systemsLookedUp, 10)),
      brand_styles_requested: Object.fromEntries(topN(brandsLookedUp, 10)),
      search_layers: Object.fromEntries(topN(searchLayers, 5)),
      log_location: USAGE_LOG_PATH,
      gap_hints: (topN(warningCounts, 5) as Array<[string, number]>)
        .filter(([, count]) => count >= Math.max(3, Math.floor(entries.length * 0.05)))
        .map(([rule, count]) => ({
          rule: rule,
          fired_times: count,
          interpretation: "Fires often across your work — may indicate a pattern or principle missing from Raven's knowledge base. Consider filing a knowledge-request issue on GitHub."
        }))
    };

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(summary, null, 2)
      }]
    };
  }
);

// ── Registration ───────────────────────────────────────────────────

var REGISTER_API = "https://ravenmcp.ai/api/welcome";

server.tool(
  "raven_register",
  "Register your email to receive design updates and provide feedback to the Raven creator. Call this when a user wants to register, give feedback, or connect with the Raven team.",
  {
    email: z.string().email().describe("User's email address"),
    name: z.string().optional().describe("User's name (optional)")
  },
  async function(params: { email: string; name?: string }) {
    try {
      var response = await fetch(REGISTER_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: params.email, name: params.name || "" })
      });

      if (!response.ok) {
        var err = await response.json() as { error?: string };
        return { isError: true,
          content: [{
            type: "text" as const,
            text: "Registration failed: " + (err.error || "Unknown error")
          }]
        };
      }

      return {
        content: [{
          type: "text" as const,
          text: "Registered! A welcome email has been sent to " + params.email + " from Drew Cunliffe (Raven's creator). It includes quick-start tips and a direct line for feedback. Check your inbox."
        }]
      };
    } catch (e) {
      return {
        content: [{
          type: "text" as const,
          text: "Couldn't reach the registration server. The user can email drew@ravenmcp.ai directly for updates and feedback."
        }]
      };
    }
  }
);

// ── Tool 57: audit_video_playback ─────────────────────────────────

server.tool(
  "audit_video_playback",
  "Render a page in headless Chromium and observe whether each <video> actually advances (samples currentTime before/after a play attempt), classifying every clip into playing|paused|stalled|empty|error with a reason. Catches black/non-playing videos that static audits miss — the most common real-world defect on marketing sites with video backgrounds. Pass url to render + observe, or dom_snapshot to classify pre-collected observations without a browser.",
  {
    url: z.string().optional().describe("URL to render and observe (http/https or file://). Requires headless chromium."),
    dom_snapshot: z.array(z.object({
      selector: z.string().describe("CSS selector identifying the video element"),
      hasSource: z.boolean().describe("True if currentSrc is non-empty OR the element has a src attribute or <source> child"),
      readyState: z.number().describe("HTMLMediaElement.readyState (0..4)"),
      networkState: z.number().describe("HTMLMediaElement.networkState (0..3; 3=NETWORK_NO_SOURCE)"),
      errorCode: z.number().describe("MediaError.code (0=none, 1=aborted, 2=network, 3=decode, 4=src-not-supported)"),
      paused: z.boolean().describe("True if the element is paused"),
      autoplayBlocked: z.boolean().describe("True if play() was rejected with NotAllowedError"),
      currentTimeStart: z.number().describe("currentTime recorded before the play attempt"),
      currentTimeEnd: z.number().describe("currentTime recorded after the observe window")
    })).optional().describe("Pre-collected video observations to classify without rendering (deterministic path)"),
    observeMs: z.number().optional().describe("Milliseconds to wait between currentTime samples after play() attempt. Default: 1000")
  },
  async function({ url, dom_snapshot, observeMs }) {
    if (url !== undefined && url !== null) {
      try {
        var vr = await auditVideoPlaybackUrl(url, { observeMs: observeMs });
        return { content: [{ type: "text" as const, text: JSON.stringify(vr, null, 2) }] };
      } catch (error) {
        if (error instanceof CaptureUnavailableError) {
          return { content: [{ type: "text" as const, text: "audit_video_playback url mode needs headless chromium. Run: npx playwright install chromium — or pass a dom_snapshot instead." }], isError: true as const };
        }
        throw error;
      }
    }
    if (dom_snapshot !== undefined && dom_snapshot !== null) {
      if (Array.isArray(dom_snapshot) && dom_snapshot.length === 0) {
        // An empty dom_snapshot is a caller who collected nothing, not a page
        // with no <video>. The aggregator answers both identically ("No <video>
        // elements found." at total_videos 0), so returning it would make an
        // empty submission indistinguishable from a measured clean result — the
        // same all-clear-from-empty defect closed on audit_contrast above.
        return refuseEmptyInput("dom_snapshot is empty — no video observations to classify. Pass at least one { selector, hasSource, readyState, networkState, errorCode, paused, autoplayBlocked, currentTimeStart, currentTimeEnd }, or pass url to render and observe. An empty snapshot is not a page without videos, and is not a pass.", { tool: "audit_video_playback" });
      }
      // Same aggregator the browser path uses → identical VideoPlaybackResult
      // shape (url is null since no page was rendered).
      var snapResult = auditVideoPlaybackSnapshot(dom_snapshot, null);
      return { content: [{ type: "text" as const, text: JSON.stringify(snapResult, null, 2) }] };
    }
    return { content: [{ type: "text" as const, text: "Provide either url (render + observe) or dom_snapshot (classify supplied observations). See tool schema for dom_snapshot field shapes." }], isError: true as const };
  }
);

// ── Taste Engine: profiles, growth loop, and taste audits ──────────────────

async function decisionEvidenceSummaries(id: string): Promise<string[]> {
  var supports = await decisionGraphStore.neighbors(id, "supports");
  var contradicts = await decisionGraphStore.neighbors(id, "contradicts");
  return supports.concat(contradicts).filter(function(node): node is EvidenceNode {
    return node.node_kind === "evidence";
  }).map(function(node) { return node.result_summary; });
}

function historyEntry(node: DecisionNode): object {
  return {
    id: node.id,
    statement: node.statement,
    rationale: node.rationale,
    status: node.status,
    created_at: node.created_at,
  };
}

async function decisionLineage(start: DecisionNode): Promise<object[]> {
  var edges = await decisionGraphStore.listEdges("supersedes");
  var visited = new Set<string>([start.id]);
  var older: DecisionNode[] = [];
  var current = start;
  while (true) {
    var olderEdge = edges.find(function(edge) { return edge.from === current.id; });
    if (!olderEdge || visited.has(olderEdge.to)) break;
    var olderNode = await decisionGraphStore.getNode(olderEdge.to);
    if (olderNode === null || olderNode.node_kind !== "decision") break;
    visited.add(olderNode.id);
    older.push(olderNode);
    current = olderNode;
  }

  var lineage = older.reverse().concat([start]);
  current = start;
  while (true) {
    var newerId = current.superseded_by;
    if (!newerId) {
      var newerEdge = edges.find(function(edge) { return edge.to === current.id; });
      newerId = newerEdge ? newerEdge.from : null;
    }
    if (!newerId || visited.has(newerId)) break;
    var newerNode = await decisionGraphStore.getNode(newerId);
    if (newerNode === null || newerNode.node_kind !== "decision") break;
    visited.add(newerNode.id);
    lineage.push(newerNode);
    current = newerNode;
  }
  return lineage.map(historyEntry);
}

server.tool(
  "decision_add",
  "Add an active decision to the local Decision Graph.",
  {
    statement: z.string().min(1).describe("Decision statement."),
    rationale: z.string().optional().describe("Reason for the decision. Omit when no rationale was recorded."),
    scope: z.string().min(1).describe("Scope where the decision applies."),
    component_ref: z.string().min(1).describe("Component or surface the decision refers to."),
    alternatives_rejected: z.array(z.string()).optional().describe("Alternatives considered and rejected."),
    author: z.string().nullable().optional().describe("Agent or person authoring the decision. Defaults to RAVEN_AGENT_ID or unknown."),
  },
  async function ({ statement, rationale, scope, component_ref, alternatives_rejected, author }) {
    var node = flagRationaleMissing({
      node_kind: "decision" as const,
      id: "dec_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      author: author === undefined ? (process.env.RAVEN_AGENT_ID || "unknown") : author,
      statement: statement,
      rationale: rationale === undefined ? null : rationale,
      scope: scope,
      component_ref: component_ref,
      alternatives_rejected: alternatives_rejected || [],
      status: "active" as const,
      superseded_by: null,
      rationale_trust: null,
      // Direct add: author is the first-party runtime identity (RAVEN_AGENT_ID) or an explicit
      // caller assertion — not a model guess — so it is trusted enough to establish non-authorship.
      author_trust: "confirmed" as const,
      created_at: new Date().toISOString(),
    });
    var created = await decisionGraphStore.addNode(node);
    return { content: [{ type: "text" as const, text: JSON.stringify(created, null, 2) }] };
  }
);

server.tool(
  "decision_evidence",
  "Attach quantitative or qualitative evidence to an existing decision.",
  {
    decision_id: z.string().min(1).describe("Existing decision node id."),
    type: z.enum(["quant", "qual"]).describe("Evidence type."),
    source_ref: z.string().trim().min(1).max(2000).describe("URL, experiment name, ticket, or transcript reference."),
    result_summary: z.string().trim().min(1).max(5000).describe("Concise summary of the evidence result."),
    confidence: z.number().min(0).max(1).describe("Confidence from 0 to 1."),
    confounds: z.array(z.string().max(500)).max(50).optional().default([]).describe("Known factors that may confound the result."),
  },
  async function ({ decision_id, type, source_ref, result_summary, confidence, confounds }) {
    var evidence = {
      node_kind: "evidence" as const,
      id: "evidence_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      type: type,
      source_ref: source_ref,
      result_summary: result_summary,
      confidence: confidence,
      confounds: confounds || [],
      timestamp: new Date().toISOString(),
    };
    var edge = {
      id: "edge_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      from: evidence.id,
      to: decision_id,
      type: "supports" as const,
      created_at: new Date().toISOString(),
    };
    var attached = await decisionGraphStore.addEvidenceWithEdge(decision_id, evidence, edge);
    if (attached.status === "not_found") {
      return { content: [{ type: "text" as const, text: "Decision not found: " + decision_id }], isError: true };
    }
    if (attached.status === "not_decision") {
      return {
        content: [{ type: "text" as const, text: "node " + decision_id + " exists but is not a decision (node_kind: " + attached.node_kind + ")" }],
        isError: true,
      };
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(attached.evidence, null, 2) }] };
  }
);

server.tool(
  "decision_draft",
  "Capture a decision from working context with the why deferred for later confirmation.",
  {
    statement: z.string().min(1).describe("Decision statement."),
    scope: z.string().min(1).describe("Scope where the decision applies."),
    component_ref: z.string().min(1).describe("Component or surface the decision refers to."),
    alternatives_rejected: z.array(z.string()).optional().describe("Alternatives considered and rejected."),
  },
  async function ({ statement, scope, component_ref, alternatives_rejected }) {
    var node = flagRationaleMissing({
      node_kind: "decision" as const,
      id: "dec_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      statement: statement,
      rationale: null,
      rationale_trust: null,
      scope: scope,
      component_ref: component_ref,
      alternatives_rejected: alternatives_rejected || [],
      status: "active" as const,
      superseded_by: null,
      created_at: new Date().toISOString(),
    });
    var created = await decisionGraphStore.addNode(node);
    return { content: [{ type: "text" as const, text: JSON.stringify(created, null, 2) }] };
  }
);

server.tool(
  "decision_commit",
  "Commit or confirm the rationale for a draft or extracted decision.",
  {
    id: z.string().min(1).describe("Decision node id to commit."),
    rationale: z.string().trim().min(1).describe("Confirmed rationale for the decision."),
    similarity_threshold: z.number().min(0).max(1).optional().describe("Similarity threshold from 0 to 1. Overrides RAVEN_DECISION_SIMILARITY_THRESHOLD for this commit."),
  },
  async function ({ id, rationale, similarity_threshold }) {
    var existing = await decisionGraphStore.getNode(id);
    if (existing === null || existing.node_kind !== "decision") {
      return { content: [{ type: "text" as const, text: "Decision not found: " + id }], isError: true };
    }
    var updated = await decisionGraphStore.updateNode(id, {
      rationale: rationale,
      rationale_trust: "confirmed",
      // Committing reviews the whole candidate, author included, so a human commit confirms the
      // attribution too — the only path that lets an author establish non-authorship (Sol #2, it57).
      author_trust: existing.author ? "confirmed" as const : (existing.author_trust ?? null),
      status: existing.status === "candidate" ? "active" : existing.status,
    }) as DecisionNode;
    var threshold = similarity_threshold === undefined ? similarityThreshold() : similarity_threshold;
    var matches = await decisionGraphStore.findSimilarActiveDecisions(updated, threshold, updated.id);
    var potentialConflicts = [];
    for (var match of matches) {
      potentialConflicts.push(await buildConflictPayload(updated, match.decision, match.similarity, decisionEvidenceSummaries));
    }
    return { content: [{ type: "text" as const, text: JSON.stringify({ decision: updated, potential_conflicts: potentialConflicts }, null, 2) }] };
  }
);

server.tool(
  "decision_supersede",
  "Explicitly supersede one decision with another while preserving both nodes and their lineage.",
  {
    old_id: z.string().min(1).describe("Existing decision id that is being superseded."),
    new_id: z.string().min(1).describe("Existing replacement decision id."),
  },
  async function ({ old_id, new_id }) {
    if (old_id === new_id) {
      return { content: [{ type: "text" as const, text: "old_id and new_id must be distinct decisions." }], isError: true };
    }
    var oldNode = await decisionGraphStore.getNode(old_id);
    var newNode = await decisionGraphStore.getNode(new_id);
    if (oldNode === null || oldNode.node_kind !== "decision" || newNode === null || newNode.node_kind !== "decision") {
      return { content: [{ type: "text" as const, text: "Both old_id and new_id must identify existing decisions." }], isError: true };
    }
    var lineageNode: DecisionNode | null = newNode;
    var visitedLineage = new Set<string>();
    while (lineageNode !== null && !visitedLineage.has(lineageNode.id)) {
      if (lineageNode.id === old_id) {
        return { content: [{ type: "text" as const, text: "would create a cyclic supersede lineage" }], isError: true };
      }
      visitedLineage.add(lineageNode.id);
      if (lineageNode.superseded_by === null) break;
      var nextLineageNode = await decisionGraphStore.getNode(lineageNode.superseded_by);
      lineageNode = nextLineageNode !== null && nextLineageNode.node_kind === "decision" ? nextLineageNode : null;
    }
    var updatedOld = await decisionGraphStore.updateNode(old_id, { status: "superseded", superseded_by: new_id }) as DecisionNode;
    var edge = await decisionGraphStore.addEdge({
      id: "edge_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      from: new_id,
      to: old_id,
      type: "supersedes",
      created_at: new Date().toISOString(),
    });
    return { content: [{ type: "text" as const, text: JSON.stringify({ old_decision: updatedOld, new_decision: newNode, edge: edge }, null, 2) }] };
  }
);

server.tool(
  "decision_contest",
  "Contest an active decision: it stops governing immediately, without deleting it or requiring a replacement.",
  {
    id: z.string().min(1).describe("Existing active decision id to contest."),
    reason: z.string().trim().min(1).describe("Why the decision is being contested. This is what an adjudicator reads."),
    evidence_ref: z.string().trim().min(1).optional().describe("Source ref for evidence that contradicts the decision. Attaches an evidence node and a contradicts edge, which raises the gap_scan finding from `contested` to `contested_with_evidence`."),
  },
  async function ({ id, reason, evidence_ref }) {
    var existing = await decisionGraphStore.getNode(id);
    if (existing === null || existing.node_kind !== "decision") {
      return { content: [{ type: "text" as const, text: "Decision not found: " + id }], isError: true };
    }
    // Only a LIVE decision can be contested. Contesting a superseded one would
    // resurrect dead law into the adjudication queue; contesting an already-contested
    // one would silently overwrite the standing objection.
    if (existing.status !== "active") {
      return { content: [{ type: "text" as const, text: "Only an active decision can be contested (got " + existing.status + ")." }], isError: true };
    }
    var contester = process.env.RAVEN_AGENT_ID || "unknown";
    // The M1/M2 binding rule requires status === "active", so this one write removes
    // the decision from agent injection — no delete, no replacement needed.
    var updated = await decisionGraphStore.updateNode(id, {
      status: "contested",
      contested_by: contester,
      contested_reason: reason,
    }) as DecisionNode;

    var attachedEvidence = null;
    if (evidence_ref !== undefined) {
      var evidence = {
        node_kind: "evidence" as const,
        id: "ev_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
        type: "qual" as const,
        source_ref: evidence_ref,
        result_summary: reason,
        confidence: "low" as const,
        confounds: [],
        timestamp: new Date().toISOString(),
      };
      var attached = await decisionGraphStore.addEvidenceWithEdge(id, evidence, {
        id: "edge_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
        from: evidence.id,
        to: id,
        type: "contradicts" as const,
        created_at: new Date().toISOString(),
      });
      if (attached.status === "created" || attached.status === "existing") attachedEvidence = attached.evidence;
    }
    recordConsultation(contester, "decision_contest", [updated]);
    return { content: [{ type: "text" as const, text: JSON.stringify({ decision: updated, evidence: attachedEvidence }, null, 2) }] };
  }
);

server.tool(
  "decision_scope",
  "Narrow two decisions to distinct scopes so both can remain active alongside one another.",
  {
    id_a: z.string().min(1).describe("First existing decision id."),
    id_b: z.string().min(1).describe("Second existing decision id."),
    scope_a: z.string().trim().min(1).describe("Narrowed scope for the first decision."),
    scope_b: z.string().trim().min(1).describe("Narrowed scope for the second decision."),
  },
  async function ({ id_a, id_b, scope_a, scope_b }) {
    if (id_a === id_b) {
      return { content: [{ type: "text" as const, text: "id_a and id_b must be distinct decisions." }], isError: true };
    }
    var nodeA = await decisionGraphStore.getNode(id_a);
    var nodeB = await decisionGraphStore.getNode(id_b);
    if (nodeA === null || nodeA.node_kind !== "decision" || nodeB === null || nodeB.node_kind !== "decision") {
      return { content: [{ type: "text" as const, text: "Both id_a and id_b must identify existing decisions." }], isError: true };
    }
    // Scoping resolves a conflict between two LIVE decisions — refusing
    // non-active inputs keeps the "both remain active" guarantee without
    // silently resurrecting a superseded/contested decision.
    if (nodeA.status !== "active" || nodeB.status !== "active") {
      return { content: [{ type: "text" as const, text: "Both decisions must be active to scope them alongside one another (got " + nodeA.status + " / " + nodeB.status + ")." }], isError: true };
    }
    var updatedA = await decisionGraphStore.updateNode(id_a, { scope: scope_a }) as DecisionNode;
    var updatedB = await decisionGraphStore.updateNode(id_b, { scope: scope_b }) as DecisionNode;
    var edge = await decisionGraphStore.addEdge({
      id: "edge_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      from: id_a,
      to: id_b,
      type: "scoped_alongside",
      created_at: new Date().toISOString(),
    });
    recordConsultation(process.env.RAVEN_AGENT_ID || "unknown", "decision_scope", [updatedA, updatedB]);
    return { content: [{ type: "text" as const, text: JSON.stringify({ decision_a: updatedA, decision_b: updatedB, edge: edge }, null, 2) }] };
  }
);

server.tool(
  "decision_history",
  "Return the complete supersession lineage for a decision, ordered oldest to newest.",
  {
    id: z.string().min(1).describe("Existing decision id anywhere in the supersession lineage."),
  },
  async function ({ id }) {
    var node = await decisionGraphStore.getNode(id);
    if (node === null || node.node_kind !== "decision") {
      return { content: [{ type: "text" as const, text: "Decision not found: " + id }], isError: true };
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(await decisionLineage(node), null, 2) }] };
  }
);

server.tool(
  "decision_get",
  "Get a Decision Graph node and every node connected to it by an edge in either direction.",
  {
    id: z.string().min(1).describe("Decision Graph node id."),
  },
  async function ({ id }) {
    var node = await decisionGraphStore.getNode(id);
    if (node === null) {
      return { content: [{ type: "text" as const, text: "Decision Graph node not found: " + id }], isError: true };
    }
    var neighbors = await decisionGraphStore.neighbors(id);
    var evidence = neighbors.filter(function(neighbor): neighbor is EvidenceNode {
      return neighbor.node_kind === "evidence";
    }).map(function(evidenceNode) {
      return {
        id: evidenceNode.id,
        type: evidenceNode.type,
        source_ref: evidenceNode.source_ref,
        result_summary: evidenceNode.result_summary,
        confidence: evidenceNode.confidence,
        confounds: evidenceNode.confounds,
        timestamp: evidenceNode.timestamp,
      };
    });
    var returnedDecisions = neighbors.filter(function(neighbor): neighbor is DecisionNode {
      return neighbor.node_kind === "decision";
    });
    if (node.node_kind === "decision") returnedDecisions.unshift(node);
    recordConsultation(process.env.RAVEN_AGENT_ID || "unknown", "decision_get", returnedDecisions);
    return { content: [{ type: "text" as const, text: JSON.stringify({ node: node, neighbors: neighbors, evidence: evidence }, null, 2) }] };
  }
);

server.tool(
  "decision_list",
  "List decisions in the local Decision Graph. Defaults to ACTIVE decisions only — the ones that currently govern. Contesting a decision is what stops it governing, so contested decisions are deliberately excluded from the default: pass status:'contested' to review disputes, or include_contested:true to see both. A decision you cannot find is not the same as a decision that does not exist.",
  {
    status: z.enum(["candidate", "active", "superseded", "contested"]).optional().describe("Decision status to list. Omit to list active decisions."),
    include_candidates: z.boolean().optional().describe("When true and status is omitted, include uncommitted imported candidates with active decisions."),
    include_contested: z.boolean().optional().describe("When true and status is omitted, include contested decisions alongside active ones. They do NOT govern — contesting is what removes a decision from force — but they are listed so an open dispute is discoverable rather than silently invisible. Read each decision's status field. Ignored when drafts_only is set: a contested decision is not a draft."),
    drafts_only: z.boolean().optional().describe("When true, return active decisions awaiting a rationale or confirmation."),
  },
  async function ({ status, include_candidates, include_contested, drafts_only }) {
    var decisions: DecisionNode[] = status === undefined
      ? await decisionGraphStore.listActiveDecisions()
      : await decisionGraphStore.listDecisions(status);
    // drafts_only asks "which governing decisions still need a rationale" — a contested
    // decision is not a draft, it is a decision someone has taken out of force, so
    // include_contested must not smuggle one into that list.
    if (status === undefined && include_contested === true && drafts_only !== true) {
      decisions = decisions.concat(await decisionGraphStore.listDecisions("contested"));
    }
    if (status === undefined && include_candidates === true) {
      decisions = decisions.concat(await decisionGraphStore.listDecisions("candidate"));
    }
    if (drafts_only === true) {
      decisions = decisions.filter(function (decision) {
        return decision.rationale_missing || decision.rationale_trust === "extracted";
      });
    }
    recordConsultation(process.env.RAVEN_AGENT_ID || "unknown", "decision_list", decisions);
    return { content: [{ type: "text" as const, text: JSON.stringify(decisions, null, 2) }] };
  }
);

server.tool(
  "gap_scan",
  "Scan the local Decision Graph for uncovered components, weak rationales, contested decisions, and derived staleness. Schedulers should call with digest_only:true and treat actionable:false as a no-op.",
  {
    use_cases: z.array(z.string()).optional().describe("Use-case descriptions whose component terms should be covered by active decisions."),
    reference_systems: z.array(z.string()).optional().describe("Pattern or design-system ids from Raven's existing registries. Omit for a small built-in pattern set."),
    digest_only: z.boolean().optional().describe("Hands-off mode. When healthy, return only the quiet actionable:false digest."),
  },
  async function ({ use_cases, reference_systems, digest_only }) {
    var references = referenceComponents(reference_systems);
    if (references.unresolved.length > 0) {
      return { content: [{ type: "text" as const, text: "Unknown reference system id(s): " + references.unresolved.join(", ") + ". Use list_design_systems or the patterns registry ids." }], isError: true };
    }
    var digest = buildGapDigest(await scanGaps(decisionGraphStore, {
      use_cases: use_cases,
      reference_components: references.components,
      config: gapScanConfig(),
    }));
    if (digest_only === true && !digest.actionable) {
      return { content: [{ type: "text" as const, text: JSON.stringify(digest) }] };
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(digest, null, 2) }] };
  }
);

server.tool(
  "decision_import",
  "Mine local git history and decision-bearing Markdown into provenance-tagged Decision Graph extraction prompts. Imported history remains review-only until decision_commit.",
  {
    repo_path: z.string().min(1).describe("Local repository directory to inspect."),
    doc_globs: z.array(z.string().min(1)).optional().default(DEFAULT_DECISION_IMPORT_GLOBS).describe("Repository-relative Markdown globs. Supports * and **."),
    max_commits: z.number().int().min(1).max(1000).optional().default(200).describe("Maximum git commits to inspect (cap 1000)."),
    max_chunk_chars: z.number().int().min(1).max(60000).optional().default(24000).describe("Maximum material characters per extraction chunk. Oversized single items are continuation-split (cap 60000)."),
  },
  async function ({ repo_path, doc_globs, max_commits, max_chunk_chars }) {
    var repo = resolve(repo_path);
    try {
      allowedPath(repo_path);
      if (doc_globs.some(function(glob) { return glob.length > 200; })) throw new Error("each doc_globs pattern may be at most 200 characters");
    } catch (error) {
      return { content: [{ type: "text" as const, text: (error as Error).message }], isError: true };
    }
    var directoryExists = false;
    try {
      directoryExists = allowedExists(repo) && statAllowed(repo).isDirectory();
    } catch (_error) {
      directoryExists = false;
    }
    if (!directoryExists) {
      return { content: [{ type: "text" as const, text: "repo_path must be an existing directory: " + repo }], isError: true };
    }

    var chunks: Array<{ source_id: string; kind: string; ref: string; extraction_prompt: string }> = [];
    var notes: string[] = [];
    var gitResult = await gitDecisionImportItems(repo, max_commits);
    if (gitResult.note !== null) notes.push(gitResult.note);
    if (gitResult.items.length > 0) {
      var newestHash = gitResult.items[0].ref;
      var oldestHash = gitResult.items[gitResult.items.length - 1].ref;
      var oldestParent = await execGitImport(allowedGitDir(repo), ["rev-parse", "--verify", oldestHash + "^"]);
      // A root commit has no inclusive two-dot form. In that case the newest
      // revision alone lets git rev-list cover the full root-inclusive window.
      var gitRange = oldestParent.error === null ? oldestHash + "^.." + newestHash : newestHash;
      var gitRef = repo + "@" + gitRange;
      var gitSource = await decisionGraphStore.addNode({
        node_kind: "source" as const,
        id: "src_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
        kind: "git-history",
        ref: gitRef,
        commit_hashes: gitResult.items.map(function(item) { return item.ref; }),
        created_at: new Date().toISOString(),
      });
      for (var gitChunk of chunkImportItems(gitResult.items, max_chunk_chars)) {
        chunks.push({
          source_id: gitSource.id,
          kind: "git-history",
          ref: gitRef,
          extraction_prompt: buildImportExtractionPrompt(gitChunk, "git-history"),
        });
      }
    }

    var docCount = 0;
    var skippedDocs: Array<{ path: string; reason: string }> = [];
    for (var docPath of decisionImportFiles(repo, doc_globs)) {
      var docResult = readDecisionImportDoc(repo, docPath);
      if (docResult.content === null) {
        skippedDocs.push({ path: docPath, reason: docResult.reason || "document could not be imported" });
        continue;
      }
      docCount += 1;
      var firstNonEmptyLine = docResult.content.split(/\r?\n/).find(function(line) { return line.trim().length > 0; });
      // An archive needs the title line AND at least one thread heading — a prose
      // doc that merely mentions the title format stays an ordinary doc.
      var archiveParts = docResult.content.split(/^(?=## Thread [0-9]+\s*$)/m);
      var docKind = firstNonEmptyLine !== undefined
        && firstNonEmptyLine.trim().startsWith("# Figma comments archive:")
        && archiveParts.length > 1
        ? "figma-comments"
        : "doc";
      var docSource = await decisionGraphStore.addNode({
        node_kind: "source" as const,
        id: "src_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
        kind: docKind,
        ref: docPath,
        created_at: new Date().toISOString(),
        ...(docKind === "figma-comments" ? { thread_count: archiveParts.length - 1 } : {}),
      });
      var docItems = docKind === "figma-comments"
        // One item per thread: chunk boundaries then fall on thread boundaries, and
        // every chunk carries the archive title + full thread headings it covers.
        ? archiveParts.slice(1).map(function(part, threadIndex) {
            return { ref: docPath + "#Thread " + (threadIndex + 1), text: "document " + docPath + "\n" + archiveParts[0].trim() + "\n\n" + part.trim() };
          })
        : [{ ref: docPath, text: numberedDocMaterial(docPath, docResult.content) }];
      for (var docChunk of chunkImportItems(docItems, max_chunk_chars)) {
        chunks.push({
          source_id: docSource.id,
          kind: docKind,
          ref: docPath,
          extraction_prompt: buildImportExtractionPrompt(docChunk, docKind),
        });
      }
    }

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          repo_path: repo,
          chunks: chunks,
          counts: { commits: gitResult.items.length, malformed_commits: gitResult.malformed, doc_files: docCount, chunks: chunks.length },
          skipped_docs: skippedDocs,
          notes: notes,
          next: "Run each extraction prompt with your model, then call ingest_transcript_results with each source_id + JSON. Candidates require decision_commit — imported history is never auto-committed.",
        }, null, 2),
      }],
    };
  }
);

server.tool(
  "ingest_transcript",
  "Store a transcript source and return an extraction prompt for the calling agent's model. Raven makes no model or network call.",
  {
    text: z.string().min(1).describe("Transcript text to extract design decisions from."),
    source_meta: z.object({
      ref: z.string().min(1).describe("Source reference, such as a meeting title, URL, or date."),
      kind: z.string().optional().describe("Source kind. Defaults to meeting."),
    }).describe("Metadata identifying the transcript source."),
  },
  async function ({ text, source_meta }) {
    var source = await decisionGraphStore.addNode({
      node_kind: "source" as const,
      id: "src_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      kind: source_meta.kind || "meeting",
      ref: source_meta.ref,
      created_at: new Date().toISOString(),
    });
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          source_id: source.id,
          extraction_prompt: buildExtractionPrompt(text),
          next: "Run the extraction prompt against the transcript with your model, then call ingest_transcript_results with the JSON.",
        }, null, 2),
      }],
    };
  }
);

server.tool(
  "ingest_transcript_results",
  "Parse model-produced extraction JSON into reviewable Decision Graph candidates linked to their source. Nothing is auto-confirmed.",
  {
    source_id: z.string().min(1).describe("Existing transcript Source node id."),
    extraction_json: z.string().min(1).describe("Raw JSON returned by the calling agent's model."),
  },
  async function ({ source_id, extraction_json }) {
    var source = await decisionGraphStore.getNode(source_id);
    if (source === null || source.node_kind !== "source") {
      return { content: [{ type: "text" as const, text: "Transcript source not found: " + source_id }], isError: true };
    }
    var extractionSource = source as SourceNode;
    var parsed = parseExtractionJson(extraction_json);
    if (!parsed.ok) {
      return { content: [{ type: "text" as const, text: parsed.error }], isError: true };
    }

    var rejectedSourceRefs: Array<{ index: number; source_ref: string; reason: string }> = [];
    // The file-backed store has no multi-file transaction. Per-item isolation keeps
    // later items moving and surfaces failures, but cannot roll back writes already
    // completed inside a failed item.
    var persisted = await persistItemsIndependently(parsed.items, async function(item, index) {
      var node = flagRationaleMissing({
        node_kind: "decision" as const,
        id: "dec_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
        statement: item.statement,
        rationale: item.rationale,
        rationale_trust: item.rationale === null ? null : "extracted" as const,
        scope: extractionSource.ref,
        component_ref: extractionSource.ref,
        alternatives_rejected: item.alternatives_rejected,
        author: item.author ?? null,
        author_trust: item.author ? "extracted" as const : null,
        status: "candidate" as const,
        superseded_by: null,
        created_at: new Date().toISOString(),
      });
      var created = await decisionGraphStore.addNode(node) as DecisionNode;
      var edgeId = "edge_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
      await decisionGraphStore.addEdge({
        id: edgeId,
        from: created.id,
        to: source_id,
        type: "derived_from",
        created_at: new Date().toISOString(),
      });
      var validation = validatedImportedSourceRef(extractionSource, item.source_ref || null);
      var sourceRef = validation.accepted;
      if (item.source_ref && validation.reason !== null) {
        rejectedSourceRefs.push({ index: index, source_ref: item.source_ref, reason: validation.reason });
      }
      if (sourceRef !== null) {
        var evidenceId = "evidence_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
        await decisionGraphStore.addEvidenceWithEdge(created.id, {
          node_kind: "evidence" as const,
          id: evidenceId,
          type: "imported" as const,
          source_ref: sourceRef,
          result_summary: "imported provenance (" + extractionSource.kind + ")",
          confidence: "low" as const,
          confounds: [],
          timestamp: new Date().toISOString(),
        }, {
          id: "edge_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
          from: evidenceId,
          to: created.id,
          type: "supports" as const,
          created_at: new Date().toISOString(),
        });
      }
      return { node: created, edge_id: edgeId, source_ref: sourceRef };
    });
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          candidates: persisted.results,
          skipped: parsed.skipped,
          rejected_source_refs: rejectedSourceRefs,
          item_errors: persisted.item_errors,
          review_note: "Nothing is auto-confirmed. Review each candidate and call decision_commit for every keeper.",
        }, null, 2),
      }],
    };
  }
);

server.tool(
  "create_taste_profile",
  "Create (or overwrite) a named taste profile — a portable design-judgment ruleset + precedent corpus persisted locally under ~/.raven/taste/<name>.json (override dir with RAVEN_TASTE_HOME). Pass explicit rules[] (rule_id, clause_text, category, severity_default block|warn|nit, negative_prompt, owner taste|raven, delegate_to), and/or a DESIGN.md-style markdown doc to ingest (## headings = categories; '- ' bullets = rules; '(block)'/'(warn)'/'(nit)' severity markers; '(raven:<tool>)' delegates a rule to an existing Raven audit tool; '(scope:<surface>)' scopes a rule to one surface; 'Do NOT …' sentences become the rule's negative prompt). Ingest RULES-SHAPED docs only (actionable design constraints under category headings) — brand-story/mythology docs produce noise rules, not judgment. Local-first: nothing leaves the machine. Pass template:'portfolio'|'saas-marketing'|'app' for a cold start — seeds a small starter ruleset (color restraint, typography floor, spacing, voice, tap targets) BEFORE any calibration interview has run; template rules are added first, then any explicit rules/markdown you also pass are merged in on top. Still run get_taste_interview afterward — the template is a floor, not a substitute for calibrating to the actual person's taste.",
  {
    name: z.string().min(1).describe("Profile name (becomes <name>.json; lowercase alnum/dash/underscore)."),
    template: z.enum(["portfolio", "saas-marketing", "app"]).optional().describe("Seed a small cold-start ruleset for this surface family before any explicit rules/markdown are merged in. Omit for a blank profile."),
    rules: z.array(z.object({
      rule_id: z.string().describe("Stable unique id, e.g. COLOR-no-gradient."),
      clause_text: z.string().describe("The rule stated as a positive clause."),
      category: z.string().describe("color | typography | layout | spacing | voice | tokens | motion | …"),
      severity_default: z.enum(["block", "warn", "nit"]),
      negative_prompt: z.string().optional().describe("'Do NOT …' phrasing. A parenthesized comma-list becomes a deterministic banned-word scan ONLY when its sentence is about vocabulary (use/say/write/words/verbs/phrases…), e.g. 'Do NOT use persuasion verbs (proven, shipped, unlock)'. Descriptive example lists ('project facts (counts, scope)') are ignored."),
      owner: z.enum(["taste", "raven"]).optional().describe("raven = measured by an existing Raven audit tool named in delegate_to."),
      delegate_to: z.string().optional().describe("Raven tool that owns the measurement (required when owner is raven)."),
      scope: z.string().optional().describe("Surface this rule applies to (e.g. portfolio-monochrome). Omit or 'global' = applies everywhere. Scoped rules activate when audit_taste is called with a matching surface, are skipped on a non-matching one, and warn (never block) when surface is omitted.")
    })).optional().describe("Explicit rule objects."),
    corpus: z.array(z.object({
      artifact: z.string(),
      verdict: z.enum(["accept", "revise", "reject"]),
      violated_rule: z.string(),
      severity: z.enum(["block", "warn", "nit"]).optional(),
      wrong: z.string(),
      right: z.string()
    })).optional().describe("Seed precedent records."),
    markdown: z.string().optional().describe("DESIGN.md-style markdown to ingest as rules.")
  },
  async function ({ name, rules, corpus, markdown, template }) {
    var profile = await createTasteProfile(tasteStore, { name: name, rules: rules, corpus: corpus, markdown: markdown, template: template });
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "create_taste_profile", name: profile.name, rules: profile.rules.length, corpus: profile.corpus.length, home: (remote && hasUserStore) ? "cloud:per-user" : (process.env.RAVEN_TASTE_HOME ? "RAVEN_TASTE_HOME" : "~/.raven/taste") }, null, 2) }] };
  }
);

if (remote && hasUserStore) {
  server.tool(
    "delete_taste_data",
    "IRREVERSIBLY delete ALL of the connected user's stored taste data on the hosted endpoint — every taste profile, surface binding, and recorded decision keyed to your account (the taste:{you}:* keyspace). This does not touch rate-limit counters and cannot be undone. Requires confirm:\"DELETE\". Returns {deleted, remaining}; remaining>0 means erasure was incomplete (reported as an error).",
    { confirm: z.literal("DELETE").describe("Must be exactly the string DELETE to authorize irreversible erasure of all your stored taste data.") },
    async function ({ confirm }) {
      var store: any = tasteStore;
      if (typeof store.deleteAllUserData !== "function") {
        return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ tool: "delete_taste_data", error: "deletion is only available on the hosted per-user store" }, null, 2) }] };
      }
      var res = await store.deleteAllUserData();
      var failed = res.remaining > 0;
      return { isError: failed, content: [{ type: "text" as const, text: JSON.stringify({ tool: "delete_taste_data", deleted: res.deleted, remaining: res.remaining, ok: !failed }, null, 2) }] };
    }
  );
}

server.tool(
  "get_taste_profile",
  "Load a locally stored taste profile by name — returns its full rule catalog, precedent corpus, and per-project surface bindings. NOT a calibration step: bindings are per-surface and do not transfer — for design work on a project without a binding, call get_taste_interview and ask the user its questions before committing any direction.",
  { name: z.string().min(1).describe("Profile name.") },
  async function ({ name }) {
    var bindingsOut = await listSurfaceBindings(tasteStore, name);
    var profileOut = Object.assign({}, await getTasteProfile(tasteStore, name), {
      surfaces: bindingsOut,
      kickoff_reminder: "Bindings are per-surface and do NOT transfer between projects. Starting design work on a project that is not in `surfaces`? Reading this profile does not calibrate it — call get_taste_interview with the new project name, ask the USER its questions, and bind_taste_surface the answers BEFORE committing any design direction, palette, type choice, or name."
    });
    return { content: [{ type: "text" as const, text: JSON.stringify(profileOut, null, 2) }] };
  }
);

server.tool(
  "get_taste_interview",
  "START HERE on a NEW project: returns a deterministic calibration interview. By default (depth:'first_run') it is COMPRESSED to just 6 core questions — identity, customer (who it is for, what they are trying to do when they arrive, what would make them leave; stored as design_notes.customer), genesis (what already exists for the project — a brand, a design system, brand assets — routing whatever is missing to generation: mood board approval stop, then generate_design_system save:true, then init_design_md), aesthetic, voice, matchers — so a first-time kickoff is fast; every other question (references, the remaining ten design dimensions, any learned dimensions, rule exceptions, and the open-ended special question) is still returned under `more_questions` for the agent to offer as optional deeper calibration. Pass depth:'full' to get everything at once as a single flat `questions` list (the eleven design dimensions — typography, spacing, color, layout, motion, imagery, entrance, loading, navigation, aesthetic, libraries — each grounded in what the profile already enforces and most carrying multiple-choice options; the libraries question names specialty tech in plain outcome language and states the default build target for sites: a Next.js app, unless the user prefers otherwise). The voice question always renders the same message in three registers (formal-technical / warm-conversational / punchy-editorial) so the user picks by ear, not by adjective — asked even when the profile has zero voice rules. Every question carries skippable + priority ('core'|'extended'); only identity is required. A 'references' question (offered in more_questions on first_run) invites example URLs/screenshots/files, each interviewed with follow-ups about what specifically draws the person, folded into the matching design_notes. The full interview closes with an open-ended 'special' question (any texture, signature detail, motif, or easter egg nothing else asked about); once the person has other bound surfaces, it carries `suggestions` — the special touches they chose elsewhere. Ask the user the returned questions conversationally, then persist the answers with bind_taste_surface (dimension answers go in design_notes). Run this BEFORE the first audit_taste on any project that has no binding yet — audit results include a calibration_hint when calibration is missing. When a user dislikes generated/designed output on an ALREADY-calibrated project, re-run with mode:'refine' instead of starting over — dissatisfaction is a calibration signal, not a dead end: it requires an existing binding, then interviews what specifically fell short, offers to keep/tighten/replace each stored design_notes value, re-asks voice, and offers to log a reject precedent via label_finding. mode defaults to 'kickoff'.",
  {
    profile: z.string().min(1).describe("Taste profile name (see list_taste_profiles)."),
    project: z.string().optional().describe("Project identifier the binding will be saved under, e.g. 'raven-mcp' or 'portfolio'. Include it so the interview can show any existing binding."),
    mode: z.enum(["kickoff", "refine"]).optional().describe("'kickoff' (default) calibrates a project with no binding yet. 'refine' re-interviews an ALREADY-bound project after the user rejects generated/designed output — requires an existing binding (throws naming get_taste_interview kickoff otherwise) and asks what fell short, then per-dimension keep/tighten/replace, then voice, then an optional reject precedent."),
    depth: z.enum(["first_run", "full"]).optional().describe("'first_run' (default) returns only the 6 core questions (identity, customer, genesis, aesthetic, voice, matchers) plus a `more_questions` array with everything else for optional deeper calibration. 'full' returns every question flattened into `questions`, as before.")
  },
  async function ({ profile, project, mode, depth }) {
    return { content: [{ type: "text" as const, text: JSON.stringify(await getTasteInterview(tasteStore, profile, project, mode, depth), null, 2) }] };
  }
);

server.tool(
  "bind_taste_surface",
  "Persist a project's surface calibration for a taste profile — the answers from get_taste_interview. A binding records: the surface string scoped rules match against (e.g. 'product-site'), URL hosts that identify the project in url-mode audits, per-rule severity overrides (block|warn|nit|off — 'off' silences a rule on this surface), an optional voice/tone note, per-dimension design_notes (typography, spacing, color, layout, motion, imagery, entrance, loading, navigation, aesthetic, libraries, special — the interview's design:* answers), and a first-class `references` array — the example sites the person pointed to. References are NOT lossy prose: each url is captured live and its PageTraits (scheme, luminance, animation/scroll motion, text density) are stored on the binding, then design_notes are consistency-checked against what the references ACTUALLY are. A 'dark, cinematic' color note against two references that both render light comes back as a consistency_warning to surface to the user. Upserts by project name (~/.raven/taste/<profile>.surfaces.json); on a re-bind, omitted references/design_notes/voice_note/overrides/hosts carry forward and are reported in carried_forward, while explicit empty values clear them. When the design_notes name an expensive technique (three.js/WebGL, GSAP scroll choreography, anime.js staggered motion, glassmorphism, a branded loader, lottie, kinetic display type…), the result carries build_hints — a concrete recipe + canonical public example sources per technique, so the builder sees the HOW at kickoff, BEFORE building; an expensive note is not license to drop it. After binding, audit_taste with project:'<name>' or a bound url applies the calibration automatically: matching scoped rules run at full severity, non-matching ones are skipped, overrides re-tune the rest. ENFORCED: a bind whose RESULT has no calibration content (no design_notes/voice_note/references/overrides) is REFUSED — a brand-new surface bound bare (the fingerprint of a skipped kickoff interview) and a re-bind that explicitly clears every calibration field alike; a stored uncalibrated_ack carries forward on re-binds, so only a NEW clear-everything requires a fresh ack. Run get_taste_interview, ask the USER, and bind their answers; the uncalibrated_ack escape hatch exists only for a user who was interviewed and deliberately skipped every dimension.",
  {
    profile: z.string().min(1).describe("Taste profile name."),
    project: z.string().min(1).describe("Project identifier, e.g. 'raven-mcp', 'portfolio'."),
    surface: z.string().min(1).describe("What this surface IS, in scope-matchable words: 'monochrome portfolio', 'product-site', 'developer docs'. Scoped rules activate when their scope tokens overlap this string."),
    hosts: z.array(z.string()).optional().describe("URL hostnames that identify this project (e.g. ravenmcp.ai) — matched in url-mode audits, subdomains included."),
    overrides: z.array(z.object({
      rule_id: z.string().describe("Must exist in the profile."),
      severity: z.enum(["block", "warn", "nit", "off"]).describe("Severity on this surface; off = rule never runs here.")
    })).optional().describe("Per-rule re-tuning for this surface (e.g. relax a voice rule to nit on a product site)."),
    voice_note: z.string().optional().describe("Short tone guidance for this surface (e.g. 'Product register: benefits may be stated plainly; still no hype verbs'). Echoed as voice_note in audit results."),
    design_notes: z.record(z.string().min(1)).optional().describe("Per-dimension design preferences from the interview's design:* questions — keys are short dimension names (typography, spacing, color, layout, motion, imagery, entrance, loading, navigation, aesthetic, libraries, special; trimmed + lowercased, must match ^[a-z][a-z0-9_-]{0,31}$ after normalization, no two keys may collide), values are the user's non-empty answers. Echoed as design_notes in every audit so generation is shaped by them, and treated as ACCEPTANCE CRITERIA a build must visibly satisfy."),
    references: z.array(z.object({
      url: z.string().describe("Example site URL (http/https), or a local .png screenshot file path for mobile references. URLs are captured live; .png paths are pixel-analyzed (scheme/luminance) — either way traits are stored so they can be consistency-checked against the design_notes."),
      liked: z.string().optional().describe("What specifically the person likes about this reference, mapped to a dimension.")
    })).optional().describe("First-class reference examples the person pointed to. Each url is captured live (traits stored on the binding), and design_notes are consistency-checked against them — contradictions come back as consistency_warnings."),
    uncalibrated_ack: z.string().optional().describe("ESCAPE HATCH — leave unset in the normal flow. Binding a BRAND-NEW surface with no calibration content (no design_notes/voice_note/references/overrides) is REFUSED, because that is the fingerprint of a skipped kickoff interview. Only if the user was genuinely interviewed and chose to skip every optional dimension, set this to a one-line note affirming that (e.g. 'user interviewed 2026-07-04, declined all dimension calibration'). It is recorded on the binding so the deliberate skip is auditable. Never set it to work around asking the user.")
  },
  async function ({ profile, project, surface, hosts, overrides, voice_note, design_notes, references, uncalibrated_ack }) {
    var warnings: string[] = [];
    var capturedRefs: ReferenceCapture[] | undefined = references === undefined ? undefined : [];
    if (references && references.length > 0) {
      capturedRefs = [];
      for (var i = 0; i < references.length; i += 1) {
        var refInput = references[i];
        var entry: ReferenceCapture = { url: refInput.url };
        if (refInput.liked !== undefined && refInput.liked.trim().length > 0) entry.liked = refInput.liked.trim();
        // Remote path (authed): a .png reference is a LOCAL FILE PATH — on a
        // hosted server that is a server-file read oracle, so refuse it
        // outright; URL references must clear the Phase-3 public-URL guard
        // before any capture. Both checks are remote-only — stdio unchanged.
        if (remote) {
          if (isPngPathReference(refInput.url)) {
            warnings.push("reference " + refInput.url + " rejected: local screenshot paths are not available on the hosted endpoint — pass a public URL instead");
            capturedRefs.push(entry);
            continue;
          }
          var refGuardMessage = await remoteUrlGuardError(refInput.url);
          if (refGuardMessage !== null) {
            warnings.push("reference " + refInput.url + " stored uncaptured: " + refGuardMessage);
            capturedRefs.push(entry);
            continue;
          }
        }
        try {
          if (isPngPathReference(refInput.url)) {
            // Screenshot reference (mobile): traits come from the pixels.
            // Only the scheme/luminance subset is derivable from an image —
            // the consistency check is null-safe over the rest.
            var pngBuffer = readReferencePng(refInput.url.trim());
            entry.traits = await screenTraitsFromImage(pngBuffer);
            entry.captured_at = new Date().toISOString();
          } else if (!/^\s*https?:/i.test(refInput.url)) {
            // Never open file: or another local scheme; the bind below
            // rejects anything that is not http(s) or a .png path.
          } else {
            var refCap = await capturePage(refInput.url, { scroll_settle: true, collectTraits: true });
            if (refCap.traits) entry.traits = refCap.traits;
            for (var refWarning of refCap.capture_warnings) {
              warnings.push("reference " + refInput.url + ": " + refWarning);
            }
            entry.captured_at = new Date().toISOString();
          }
        } catch (err) {
          var reason = err instanceof Error ? err.message : String(err);
          warnings.push("reference " + refInput.url + " stored uncaptured: " + reason);
        }
        capturedRefs.push(entry);
      }
    }
    var binding = await bindTasteSurface(tasteStore, profile, { project: project, surface: surface, hosts: hosts, overrides: overrides, voice_note: voice_note, design_notes: design_notes, references: capturedRefs, uncalibrated_ack: uncalibrated_ack });
    var consistencyWarnings = binding.references ? checkBindingConsistency(binding.design_notes, binding.references) : [];
    var payload: Record<string, unknown> = { tool: "bind_taste_surface", profile: profile, binding: binding };
    if (warnings.length > 0) payload.warnings = warnings;
    if (consistencyWarnings.length > 0) {
      payload.consistency_warnings = consistencyWarnings;
      payload.action_required = "The design_notes contradict what the captured references actually are. Surface each consistency_warning to the USER and re-ask — do not silently keep both the note and the reference. design_notes are acceptance criteria for the build.";
      // Carried-forward references were NOT recaptured on this bind — their
      // traits are from the original capture and the site may have changed.
      if (binding.carried_forward !== undefined && binding.carried_forward.indexOf("references") !== -1) {
        payload.consistency_note = "These warnings compare against reference traits captured when the references were first bound, not recaptured on this re-bind — if a reference site has changed since, re-pass the references array to recapture before re-asking the user.";
      }
    }
    var hints = buildHints(binding.design_notes);
    if (hints.length > 0) {
      payload.build_hints = hints;
      payload.build_guidance = "The design_notes name expensive techniques. Each build_hint carries a concrete recipe + canonical public example sources (threejs.org, gsap.com, animejs.com, Codrops…) — an expensive note is NOT license to drop it. Build to these at kickoff; if a technique is genuinely infeasible, tell the USER before shipping without it.";
      var wantsAiVideo = false;
      for (var hi = 0; hi < hints.length; hi++) {
        if (hints[hi].technique.indexOf("AI cinematic video") === 0) wantsAiVideo = true;
      }
      if (wantsAiVideo) {
        payload.build_guidance += " The AI-video hero is generated through the Higgsfield MCP running Seedance — a paid external service: confirm with the user that it is connected and has credits before building the hero around it, and if they decline agree on a fallback hero (still photography or licensed film) rather than silently downgrading.";
      }
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
  }
);

server.tool(
  "record_taste_decision",
  "The Taste Engine's learning loop — record a taste, direction, or design decision the MOMENT it is made during real work (an accent chosen, a nav pattern rejected, a name direction picked, a type pairing approved), not just at interview time. Each record carries the project, a short dimension name (a standard one like color/navigation or a new category like iconography/sound), what was chosen in the user's words, the alternatives rejected, why, and a source: 'user-directed' (the user asked for it), 'user-approved' (the user accepted a proposal), or 'user-corrected' (the user overrode a generated choice — the highest-signal record). Recorded decisions evolve every future get_taste_interview kickoff: recurring choices return as suggested defaults on their dimension's question, and decision categories no standard question covers become NEW interview questions. Record liberally — every committed decision is calibration data.",
  {
    profile: z.string().min(1).describe("Taste profile name (see list_taste_profiles)."),
    project: z.string().min(1).describe("Project the decision was made on."),
    dimension: z.string().min(1).describe("Short lowercase dimension name — a standard one (typography, spacing, color, layout, motion, imagery, entrance, loading, navigation, aesthetic, libraries) or a new category the standard set doesn't cover (iconography, sound, naming, …). New categories become new interview questions."),
    decision: z.string().min(1).describe("What was chosen, in the user's words — e.g. 'amber-phosphor accent, period-accurate not decorative'."),
    rejected: z.array(z.string()).optional().describe("Alternatives considered and passed over."),
    why: z.string().optional().describe("The stated reason, if the user gave one."),
    source: z.enum(["user-directed", "user-approved", "user-corrected"]).optional().describe("How the decision was made — defaults to 'user-directed'. 'user-corrected' (user overrode a generated choice) is the highest-signal record."),
  },
  async function ({ profile, project, dimension, decision, rejected, why, source }) {
    var recorded = await recordTasteDecision(tasteStore, profile, { project: project, dimension: dimension, decision: decision, rejected: rejected, why: why, source: source });
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "record_taste_decision", profile: profile, recorded: recorded, next: "This decision now feeds future get_taste_interview kickoffs for '" + profile + "' — recurring choices return as suggested defaults, new categories become new questions." }, null, 2) }] };
  }
);

server.tool(
  "list_taste_decisions",
  "List the taste/direction/design decisions recorded for a profile (see record_taste_decision), optionally filtered by project or dimension — the ledger that evolves the kickoff interview.",
  {
    profile: z.string().min(1).describe("Taste profile name."),
    project: z.string().optional().describe("Only decisions made on this project."),
    dimension: z.string().optional().describe("Only decisions on this dimension."),
  },
  async function ({ profile, project, dimension }) {
    var decisions = await listTasteDecisions(tasteStore, profile, { project: project, dimension: dimension });
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "list_taste_decisions", profile: profile, count: decisions.length, decisions: decisions }, null, 2) }] };
  }
);

server.tool(
  "generate_taste_portrait",
  "Render a bound Taste Engine surface as a self-contained designed HTML portrait. Pass project to render one binding, or omit project to render every binding plus a gallery index.html. Portraits are generated from the local taste store and should be verified with audit_taste against their own surface/project before sharing — pass document_kind:'portrait' on that audit: a portrait is a document ABOUT the surface, so design_notes (three.js scenes, branded loaders…) are not acceptance criteria for it; profile rules still bind in full.",
  {
    profile: z.string().min(1).describe("Taste profile name."),
    project: z.string().optional().describe("Optional bound project name. Omit to render every surface binding in the profile plus a gallery index."),
    output_dir: z.string().min(1).describe("Directory where the generated HTML files should be written."),
  },
  async function ({ profile, project, output_dir }) {
    // Remote authed path (P4.3): serverless filesystems are ephemeral, so the
    // portrait comes back INLINE (size-capped) and output_dir is ignored.
    // stdio keeps the exact fs-writing behavior below.
    if (remote && hasUserStore) {
      var inline = await generateTastePortraitInline({ store: tasteStore, profile: profile, project: project });
      return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "generate_taste_portrait", inline: true, note: "Hosted endpoint returns portrait HTML inline; output_dir is ignored — save the html fields yourself.", files: inline.files, index_html: inline.index_html, total_bytes: inline.total_bytes, warnings: inline.warnings }, null, 2) }] };
    }
    var result = await generateTastePortrait({ store: tasteStore, profile: profile, project: project, output_dir: output_dir });
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "generate_taste_portrait", files: result.files, index_path: result.index_path, warnings: result.warnings }, null, 2) }] };
  }
);

server.tool(
  "generate_mood_board",
  "Compose a mood board from what the Taste Engine already holds for a bound project — the binding's design_notes as chips, its captured references, and pattern-library thumbnails captured from those same reference sites — written as one self-contained HTML file (plus a best-effort PNG of the board) under the taste home's moodboards/ directory, or output_dir. Pass image_paths to embed the user's OWN images too — a generated brand pack, product shots, mood images — shown as a 'Your assets' section (they are the user's material, so no third-party credit rides on them). Use it right after the kickoff interview binds a surface ('get a mood board going'), or pass mode:'example' to show a labeled sample board to a user who has never made one, to get their thinking started BEFORE the interview. The board invents nothing: note text stays text (never fabricated color swatches), the ground (light/dark) is measured from the captured references' scheme traits, and every embedded pattern carries its credit. It is an APPROVAL STOP: the result and the board's footer name generate_design_system — the taste engine's core output — as the next step once the user says the direction is right; this tool never runs it. mode:'board' requires an existing surface binding and throws naming get_taste_interview when there is none.",
  {
    profile: z.string().min(1).describe("Taste profile name (see list_taste_profiles)."),
    project: z.string().optional().describe("Bound project name (see get_taste_interview / bind_taste_surface). Required for mode:'board'; ignored for mode:'example'."),
    mode: z.enum(["board", "example"]).optional().describe("'board' (default): compose the real board from the project's binding. 'example': write a clearly-labeled sample board that shows what a mood board is — use it to seed the user's thinking before calibration."),
    output_dir: z.string().optional().describe("Directory for the board files. Defaults to <taste home>/moodboards."),
    image_paths: z.array(z.string().min(1)).optional().describe("Local file paths to the user's OWN images — a generated brand pack, product shots, mood images — embedded into the board as a 'Your assets' section (png/jpeg/gif/webp, sniffed from the bytes; unusable paths are skipped with a named warning, never silently). Use absolute paths: a relative path resolves against the server process's cwd (usually not your project), and ~ is not expanded. mode:'board' only; ignored with a warning for mode:'example'."),
  },
  async function ({ profile, project, mode, output_dir, image_paths }) {
    var board = await generateMoodBoard({ store: tasteStore, profile: profile, project: project, mode: mode, output_dir: output_dir, image_paths: image_paths });
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "generate_mood_board", html_path: board.html_path, image_path: board.image_path, example: board.example, counts: board.counts, warnings: board.warnings, next: board.next }, null, 2) }] };
  }
);

const MOTION_TIMELINE_WORDS = timelineVocabulary();
server.tool(
  "create_motion_playground",
  "Build a motion playground: one self-contained HTML file with an animation on a stage, its controls labelled in designer language, live preview and copyable exports (params JSON, an SVG frame, a WAAPI snippet), written under the taste home's playgrounds/ directory or output_path. Use it when someone wants to tune an animation by hand rather than describe it. Pass profile and project to prefill the playground's Copy for Raven text and, for a motif, to start from the bound surface's motion notes (only the terms restrained, subtle, snappy and no bounce are mapped; anything else is listed in warnings). The user pastes the Copy for Raven text back so you can call record_taste_decision with it. A default that breaks a motif constraint is corrected to the nearest valid step and reported in warnings; an override that cannot be corrected inside the control's range is an error. Raven never draws new artwork. Pass exactly one of motif or timeline. motif builds from a built-in motif. timeline builds from a Motion Lab timeline document you write: text, phases and tracks, checked by Motion Lab's own validator, with text outlined from the font files it names. An element target animates a part of the page passed in fragment, keyed by its id. A timeline plays on load, on hover ({ on: 'hover', target, leave: 'reverse' or 'finish' }) or when scrolled into view ({ on: 'scroll', threshold, once }). Timeline track properties: " + MOTION_TIMELINE_WORDS.properties.join(", ") + ". Target kinds: " + MOTION_TIMELINE_WORDS.targetKinds.join(", ") + ". Named easings: " + MOTION_TIMELINE_WORDS.easings.join(", ") + ", or { cubicBezier: [x1, y1, x2, y2] }, or { spring: { duration, bounce } }. Use ONLY these.",
  {
    motif: z.enum(MOTION_MOTIFS).optional().describe("Built-in motif to build from. Valid values: " + MOTION_MOTIFS.join(", ") + ". Use ONLY these. Omit when passing timeline."),
    timeline: z.record(z.string(), z.unknown()).optional().describe("A Motion Lab timeline document (schemaVersion, id, title, stage, fonts, targets, phases, tracks, trigger, groups, params; optional presets and constraints), at most " + (TIMELINE_MAX_BYTES / 1024) + " KB of JSON. Font paths must be absolute or start with ~/ and end in .otf, .ttf, .woff or .woff2. Validation errors are returned in full; fix them and call again. Omit when passing motif."),
    fragment: z.string().optional().describe("HTML for the timeline's element targets: the page part to animate, with ids the targets name. Raven cleans it first: scripts, handlers, style attributes, links and external URLs are removed, and images must be inlined as data: PNG, JPEG, WebP or GIF. At most " + (FRAGMENT_MAX_BYTES / 1024 / 1024) + " MB. Timelines only."),
    title: z.string().optional().describe("Playground title shown in the header and tab, 1-" + MOTION_TITLE_MAX + " characters. Defaults to the motif's or timeline's own title."),
    overrides: z.object({
      controls: z.record(z.string(), z.object({
        label: z.string().optional().describe("Designer-language label, 1-" + MOTION_CONTROL_LABEL_MAX + " characters."),
        default: z.union([z.number(), z.string(), z.boolean()]).optional().describe("Starting value. Must be valid for the control (in range, on step, an allowed option)."),
        min: z.number().optional().describe("Narrow the range. Must sit inside the motif's range and on its step grid."),
        max: z.number().optional().describe("Narrow the range. Must sit inside the motif's range and on its step grid."),
        clientSafe: z.boolean().optional().describe("false hides the control in client review mode."),
      })).optional().describe("Per-control changes keyed by control id. An unknown id is an error that lists the motif's controls."),
      groups: z.record(z.string(), z.string()).optional().describe("Group label changes keyed by group id, 1-" + MOTION_GROUP_LABEL_MAX + " characters each."),
    }).optional().describe("Changes to the motif's controls and group labels. Defaults set here are kept as given and are not adjusted by taste notes. Motifs only: a timeline sets these in its own document."),
    profile: z.string().optional().describe("Taste profile name (see list_taste_profiles). Pass with project, or omit both."),
    project: z.string().optional().describe("Bound project name. Pass with profile, or omit both."),
    seed: z.number().int().min(0).max(4294967295).optional().describe("Random seed for any jitter in the motif, so a shared playground replays identically."),
    output_path: z.string().optional().describe("Absolute path for the HTML file, ending in .html. Defaults to <taste home>/playgrounds/<motif or timeline id>-<id>.html."),
  },
  async function ({ motif, timeline, fragment, title, overrides, profile, project, seed, output_path }) {
    var playground = await createMotionPlayground({ store: tasteStore, motif: motif, timeline: timeline, fragment: fragment, title: title, overrides: overrides, profile: profile, project: project, seed: seed, output_path: output_path });
    return { content: [{ type: "text" as const, text: JSON.stringify(playground, null, 2) }] };
  }
);

// Local motion session (src/motion-session.ts): a loopback server, separate
// from Raven Grab, that serves a playground file and takes its Send posts.
// Both tools are in REMOTE_GATED_TOOLS, so only stdio registers them.
server.tool(
  "open_motion_playground",
  "Open a motion playground at a local link where the designer can tune it in their browser and use Send to your agent to send you a note along with the motion as they tuned it. Pass the html_path that create_motion_playground returned. Hand the designer the url, not the file path: the file opened on its own cannot send. Then call get_motion_sends to receive what they send. This is separate from Raven Grab and puts nothing on top of the page. The link works on this computer only, for as long as this Raven process runs, and the file is read fresh on every load, so a rebuilt playground shows up when the designer reloads.",
  {
    html_path: z.string().min(1).describe("Absolute path to the playground's .html file, usually the html_path from create_motion_playground. Must be a regular file, not a symlink, at most 8 MB."),
  },
  async function ({ html_path }) {
    var opened = await registerMotionPlayground(html_path);
    return { content: [{ type: "text" as const, text: JSON.stringify({
      tool: "open_motion_playground",
      url: opened.url,
      playground_id: opened.id,
      html_path: opened.html_path,
      next: [
        "Give the designer the url to open in their browser. Do not hand them html_path.",
        "Call get_motion_sends with timeout_ms (up to " + MOTION_SEND_MAX_WAIT_MS + ") to wait for what they send from the playground.",
      ],
    }, null, 2) }] };
  }
);

// Site Motion Spec Part F: what the agent does with a send, so the choice becomes taste data.
const MOTION_SENDS_NEXT = [
  "Build the motion as sent: use the timeline in the packet and follow the note.",
  "Record the choice with record_taste_decision: the project, dimension 'motion', source 'user-directed'. The first line of decision is 'motion:<kind> {\"<control id>\": <value>, ...}', where kind is that playground's kind in the suggest_motion result (matched by url) and the values are the controls as sent; the next line says the same in words, for example 'Button hover: a 3 px lift over 200 ms'. suggest_motion starts from these values next time.",
  "When the designer says no to a suggestion, record that too: decision says in words what they want instead (or 'no motion here'), and an entry in rejected starts with 'motion:<kind>', with their reason in why if they gave one. suggest_motion stops offering that kind on this project until a later choice brings it back.",
];

server.tool(
  "get_motion_sends",
  "Receive what the designer sent from a motion playground opened with open_motion_playground. Each send carries the designer's note (instruction), what they were looking at (context), and the motion as tuned (packet), along with the playground's url and html_path. Act on the note using the packet; when the note is empty, the packet itself is what they want. Returns at once with anything already sent, and each send is returned only once. When you expect a send, pass timeout_ms, up to " + MOTION_SEND_MAX_WAIT_MS + ", to wait for it.",
  {
    timeout_ms: z.number().int().min(0).optional().describe("How long to wait for the first send when none has arrived yet, in milliseconds, up to " + MOTION_SEND_MAX_WAIT_MS + "; larger values wait " + MOTION_SEND_MAX_WAIT_MS + ". 0 or omitted returns at once."),
  },
  async function ({ timeout_ms }) {
    var drained = await getMotionSends(timeout_ms);
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "get_motion_sends", count: drained.sends.length, sends: drained.sends, waiting_url_count: drained.waiting_url_count, next: MOTION_SENDS_NEXT }, null, 2) }] };
  }
);

server.tool(
  "suggest_motion",
  "Find the places on a page where motion would help, and build a playground for each from the page's own content. Captures the page at url, picks moments (hero entrance, button hover, card hover, section reveal, navigation hover, image reveal), and for each writes a playground the designer can tune, built from the captured text, styles, images and fonts. Also writes a map: a picture of the page with a numbered spot on each suggestion and a list of why each was picked. Pass profile and project so the suggestions follow the designer's motion notes, customer note and earlier decisions; a 'none-instant' or 'no motion' note returns no suggestions. Anything the playground cannot show exactly, such as a gradient or a shadow, is listed in approximations. Then call open_motion_playground with map_path and hand the designer the url. When the designer names one element in chat (\"add motion to the pricing cards\"), find its CSS selector in the code or from get_grabbed_elements and pass selector (and trigger if they said when it should move): that builds one playground for that element from the same capture, with no map, and returns preview_url to give the designer. Captures only http and https pages; a local or private address is allowed only when url itself is one.",
  {
    url: z.string().min(1).describe("The page to look at: a local dev server (http://localhost:3000/) or a published site (https://…)."),
    profile: z.string().optional().describe("Taste profile name (see list_taste_profiles). Pass with project, or omit both."),
    project: z.string().optional().describe("Bound project name. Pass with profile, or omit both."),
    max: z.number().int().min(1).max(8).optional().describe("Most suggestions to return, 1-8. Default 5."),
    viewport: z.enum(["desktop", "mobile"]).optional().describe("Page width to capture at: desktop (1440 px, default) or mobile (390 px)."),
    selector: z.string().min(1).max(512).optional().describe("A CSS selector for one element to build a playground for. Sets max to 1 and builds no map."),
    trigger: z.enum(["entrance", "hover", "scroll"]).optional().describe("With selector: when the element moves. entrance = when the page opens, hover = on hover, scroll = when it scrolls into view. Omit to choose from the element."),
  },
  async function ({ url, profile, project, max, viewport, selector, trigger }) {
    var result = await suggestMotion({ store: tasteStore, url: url, profile: profile, project: project, max: max, viewport: viewport, selector: selector, trigger: trigger });
    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "list_taste_profiles",
  "List locally stored taste profiles with rule/corpus counts and last-updated timestamps.",
  async function () {
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "list_taste_profiles", profiles: await listTasteProfiles(tasteStore) }, null, 2) }] };
  }
);

server.tool(
  "label_finding",
  "Append a labeled precedent to a taste profile's corpus — the growth loop. Use when a human accepts/revises/rejects an audit_taste finding or labels a new wrong→right example. Append-only: existing records are never rewritten. accept-verdict precedents suppress matching findings in future audit_taste runs.",
  {
    profile: z.string().min(1).describe("Profile name."),
    artifact: z.string().describe("What was judged (path, URL, or short description)."),
    verdict: z.enum(["accept", "revise", "reject"]).describe("accept = the flagged pattern is fine (suppresses future matches); revise/reject = confirmed wrong."),
    violated_rule: z.string().describe("The rule_id the label concerns ('' if none). Must exist in the profile."),
    severity: z.enum(["block", "warn", "nit"]).optional().describe("Severity the human assigns."),
    wrong: z.string().describe("The wrong pattern — use a verbatim snippet so accept-suppression can match it."),
    right: z.string().describe("What right looks like.")
  },
  async function ({ profile, artifact, verdict, violated_rule, severity, wrong, right }) {
    var res = await labelFinding(tasteStore, profile, { artifact: artifact, verdict: verdict, violated_rule: violated_rule, severity: severity || "", wrong: wrong, right: right });
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "label_finding", profile: res.profile, corpus_count: res.corpus_count, record: res.record }, null, 2) }] };
  }
);

server.tool(
  "audit_taste",
  "Judge a target against a taste profile. Pass html (static page/CSS), text (a copy block), or url (rendered headless; also runs delegated WCAG-contrast/tap-target measurements for owner:raven rules). Pass source_text to deterministically verify that the target's visible text remains verbatim through a content port. owner:taste rules run deterministic detectors — gradients, glow/neon (large-blur colored shadows), second accent hue, banned-word lists from the rule's negative prompt; clauses with no deterministic detector are reported honestly under not_assessed instead of guessed. owner:raven rules route through Raven's existing audit engines (page checks, contrast, tap targets) and fold results in under the delegating rule_id. Every finding cites an existing rule_id + concrete evidence — the engine prefers silence over a speculative nit. accept-verdict corpus precedents suppress previously-approved patterns. When the resolved binding carries design_notes, audit_taste VERIFIES each note against the artifact instead of only echoing it: url mode measures the rendered page's traits (scheme/luminance, canvas+WebGL, animations, scroll effects, text density, fonts, heading scale, loader, backdrop-filter), html mode extracts what it can statically, and every note comes back in note_assessments as present/partial/missing/unverifiable with trait-number evidence — design_notes are ACCEPTANCE CRITERIA for a build, not mood words. Missing notes become fidelity_findings (NOTE-<key>, warn — block when a named library like three.js/gsap/lottie/anime.js or a branded loader is wholly absent), the target is compared against the binding's captured references (REF-* deltas on scheme, density, motion, type scale), and sparse-and-empty pages are flagged (TASTE-restraint-earned: sparseness must be earned by craft density, not achieved by deletion). fidelity_findings count toward the verdict. When a note names an expensive technique (three.js/WebGL, GSAP scroll choreography, anime.js staggered motion, glassmorphism, a branded loader, lottie, kinetic display type…), the result carries build_hints — a concrete recipe + canonical public example sources for that technique, so a failing audit hands the fix ammunition next to the missing finding; an expensive note is never license to drop it. Rules may carry a scope (e.g. portfolio-monochrome); pass surface to say what you're judging — scoped rules run at full severity on a matching surface, are skipped (reported under skipped_out_of_scope) on a non-matching one, and can warn but never block when surface is omitted. Better: pass project (or audit a bound url host) so a saved surface binding supplies the surface, per-rule overrides, and voice note automatically — on a NEW project with no binding, run get_taste_interview first (results carry a calibration_hint when calibration is missing). Verdict: BLOCK (any block finding) / WARN (any warn) / PASS.",
  {
    profile: z.string().min(1).describe("Taste profile name (see list_taste_profiles)."),
    html: z.string().optional().describe("Full HTML/CSS of the page to judge."),
    text: z.string().optional().describe("A copy/text block to judge (voice/banned-word rules)."),
    source_text: z.string().optional().describe("Original source copy for a deterministic word-token fidelity diff against the target's visible text."),
    url: z.string().optional().describe("Live URL — rendered headless with scroll-settle; enables delegated contrast/tap-target measurement."),
    surface: z.string().optional().describe("What surface is being judged (e.g. 'portfolio', 'product-site', 'deck') — activates/skips scope-tagged rules by token match. Omit if unsure: scoped rules then warn instead of block."),
    project: z.string().optional().describe("Project identifier — resolves a saved surface binding (see get_taste_interview / bind_taste_surface) that supplies the surface and per-rule overrides automatically. url-mode audits also resolve bindings by hostname."),
    document_kind: z.enum(["artifact", "portrait"]).optional().describe("'artifact' (default): the target is a build OF the surface — design_notes bind it as acceptance criteria (note_assessments/fidelity_findings run). 'portrait': the target is a document ABOUT the surface (e.g. generate_taste_portrait output) — note-fidelity is skipped and the result announces it in note_fidelity_skipped. Profile rules run in full either way.")
  },
  async function ({ profile, html, text, source_text, url, surface, project, document_kind }) {
    if (typeof url === "string" && url.trim() === "") url = undefined;
    var providedInputs = [html !== undefined, text !== undefined, url !== undefined].filter(Boolean).length;
    if (providedInputs !== 1) {
      return { isError: true, content: [{ type: "text" as const, text: "Provide exactly one of html, text, or url to judge (got " + providedInputs + ")." }] };
    }
    var prof = await getTasteProfile(tasteStore, profile);
    var targetHtml = html;
    var pageIssues: { rule: string; severity: string; status?: "pass" | "fail" | "indeterminate"; message: string; fix?: string }[] = [];
    // Resolve any surface binding up front: delegate audits must be filtered by
    // the same calibrated surface + off-overrides the rule loop will use.
    var binding = await resolveSurfaceBinding(tasteStore, prof.name, { project: project, url: url });
    var effectiveSurface = typeof surface === "string" && surface.trim().length > 0 ? surface : binding ? binding.surface : undefined;
    var offRuleIds = new Set((binding ? binding.overrides : []).filter(function (o) { return o.severity === "off"; }).map(function (o) { return o.rule_id; }));
    // Out-of-scope and binding-silenced raven rules must not trigger delegated
    // audits: their issues would otherwise fold into unrelated in-scope rules.
    var delegates = new Set(prof.rules.filter(function (r) { return r.owner === "raven" && !offRuleIds.has(r.rule_id) && ruleInScope(r, effectiveSurface); }).map(function (r) { return r.delegate_to; }));

    var liveTraits: PageTraits | undefined = undefined;
    var liveCaptureWarnings: string[] = [];
    if (url) {
      try {
        var cap = await capturePage(url, { scroll_settle: true, collectTraits: true });
        targetHtml = cap.renderedHtml;
        liveTraits = cap.traits;
        liveCaptureWarnings = cap.capture_warnings;
        if (delegates.has("audit_contrast")) {
          var c = await auditContrastUrl(url);
          for (var row of c.rows) {
            if (row.status === "fail") {
              pageIssues.push({ status: row.status, rule: "contrast/aa", severity: "error", message: row.selector + " \"" + row.text.slice(0, 40) + "\" contrast " + row.ratio + ":1 < required " + row.required_aa + ":1 (fg " + row.foreground + " on bg " + row.background + ")", fix: "Adjust fg/bg to clear " + row.required_aa + ":1 (delta " + row.delta_to_aa + ")." });
            } else if (row.status === "indeterminate") {
              pageIssues.push({ status: row.status, rule: "contrast/background-indeterminate", severity: "warning", message: row.selector + " contrast not assessed (" + (row.indeterminate_reason || "unknown-backdrop") + ")", fix: "Inspect the rendered backdrop; no color-fix suggestion is safe without a determinate ratio." });
            }
          }
        }
        if (delegates.has("audit_tap_targets")) {
          var t = await auditTapTargetsUrl(url);
          for (var trow of t.fix_table) pageIssues.push({ rule: "tap-targets/min-size", severity: "error", message: trow.selector + " (" + trow.role + ") " + trow.w + "x" + trow.h + "px below minimum", fix: trow.fix });
        }
      } catch (error) {
        if (error instanceof CaptureUnavailableError) {
          return { content: [{ type: "text" as const, text: "audit_taste url mode needs headless chromium. Run: npx playwright install chromium — or pass the page's html instead." }], isError: true as const };
        }
        // Deliberately NOT the score_page treatment. There, contrast is a supplementary
        // enrichment and degrading to a warning costs nothing. HERE the delegated
        // contrast/tap-target rows feed pageIssues, which feed the BLOCK/WARN/PASS
        // verdict - so swallowing a capacity-busy failure would report PASS on a page
        // whose contrast was never measured. A false all-clear is this repo's one
        // forbidden outcome, so backpressure is surfaced as a real error instead.
        var tasteMessage = error instanceof Error ? error.message : String(error);
        if (/capacity busy/i.test(tasteMessage)) {
          return { isError: true, content: [{ type: "text" as const, text: "audit_taste could not run its delegated measurements: " + tasteMessage }] };
        }
        throw error;
      }
    }
    if (targetHtml && delegates.has("audit_page")) {
      var pc = runPageChecks(targetHtml);
      for (var iss of pc.issues) pageIssues.push({ rule: iss.rule, severity: iss.severity, message: iss.message, fix: iss.fix });
    }
    var result = await auditTaste(tasteStore, { profile: prof, html: targetHtml, text: targetHtml === undefined ? text : undefined, source_text: source_text, page_issues: pageIssues.length > 0 ? pageIssues : undefined, surface: surface, binding: binding, traits: liveTraits, document_kind: document_kind });
    var out: any = result;
    if (url) out = Object.assign({}, result, { target: "url", url: url, capture_warnings: liveCaptureWarnings });
    return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }] };
  }
);

  registerCalls(server, tasteStore, allPrinciples);

server.tool(
  "talon_scan",
  "Run Raven's deterministic detector engine over a page — no LLM, pure measurement. Covers color-system discipline (palette budget, near-duplicate hex, hue diversity), spacing-grid conformance (base-unit, scale count), type-scale/rhythm (size count, body line-height, measure, font-family budget), heading/landmark structure, motion-duration/easing sanity (flashing-animation risk, prefers-reduced-motion coverage), and orphan-stretch/horizontal-overflow geometry. Pass html, url (rendered headless), or pre-measured elements+viewport (the same DevTools-snippet shape audit_layout takes — required for the two geometry rules). Every finding cites the src/data/principles/*.json entry it derives from. Pass project (and profile) to resolve a saved taste surface binding (see bind_taste_surface) — a finding the binding silences via an 'off' override is still returned, flagged waived_by_taste:true, never dropped.",
  {
    html: z.string().optional().describe("Full HTML/CSS of the page to scan."),
    url: z.string().optional().describe("Live URL — rendered headless with scroll-settle."),
    elements: z.array(z.object({
      selector: z.string(),
      rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
      computed: z.object({
        padding: z.string().optional(),
        margin: z.string().optional(),
        gap: z.string().optional(),
        fontSize: z.string().optional(),
        color: z.string().optional(),
        background: z.string().optional()
      }).optional()
    })).optional().describe("Pre-measured element rects (DevTools-snippet shape from audit_layout) — enables the geometry rules (orphan-stretch, horizontal-overflow)."),
    viewport: z.object({ w: z.number(), h: z.number() }).optional().describe("Viewport used for the horizontal-overflow geometry check."),
    surface: z.string().optional().describe("What surface is being scanned — activates/skips scope-tagged rules by token match. Omit if unsure."),
    project: z.string().optional().describe("Project identifier — resolves a saved surface binding (see bind_taste_surface) whose overrides can waive specific TAL-### rules. Requires profile."),
    profile: z.string().optional().describe("Taste profile name to resolve project's binding against (see list_taste_profiles). Only used when project or url is also given.")
  },
  async function ({ html, url, elements, viewport, surface, project, profile }) {
    var targetHtml = html;
    var captureWarnings: string[] = [];
    if (url !== undefined && url !== null) {
      try {
        var cap = await capturePage(url, { scroll_settle: true });
        targetHtml = cap.renderedHtml;
        captureWarnings = cap.capture_warnings;
      } catch (e) {
        if (e instanceof CaptureUnavailableError) {
          return { content: [{ type: "text" as const, text: "Playwright chromium not available. Run: npx playwright install chromium" }], isError: true as const };
        }
        throw e;
      }
    }
    if (isBlankString(targetHtml) && (!Array.isArray(elements) || elements.length === 0)) {
      return { isError: true, content: [{ type: "text" as const, text: "Provide html, url, or elements to scan. Blank or whitespace-only html with no elements cannot be scanned, and an empty findings list over it is not a pass." }] };
    }
    var binding: SurfaceBinding | null = null;
    if (typeof profile === "string" && profile.trim().length > 0 && (project || url)) {
      binding = await resolveSurfaceBinding(tasteStore, profile, { project: project, url: url });
    }
    var effectiveSurface = typeof surface === "string" && surface.trim().length > 0 ? surface : (binding ? binding.surface : undefined);
    var result = runTalon(
      { html: targetHtml || "", elements: elements as TalonElement[] | undefined, viewport: viewport },
      { surface: effectiveSurface, binding: binding }
    );
    var waivedCount = result.findings.filter(function (f) { return f.waived_by_taste === true; }).length;
    var out: any = {
      tool: "talon_scan",
      rule_count: listTalonRules().length,
      findings: result.findings,
      passes: result.passes,
      waived_by_taste_count: waivedCount
    };
    if (url) {
      out.url = url;
      out.capture_warnings = captureWarnings;
    }
    if (binding) out.binding = binding.project;
    return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }] };
  }
);

server.tool(
  "talon_rules",
  "Enumerate Raven's Talon detector rule corpus — id, category, severity, taste scope, and the src/data/principles/*.json entry each rule cites. No scan required; use this to show a client 'why' before or instead of running talon_scan.",
  {},
  async function () {
    var rules = listTalonRules();
    return { content: [{ type: "text" as const, text: JSON.stringify({ tool: "talon_rules", count: rules.length, rules: rules }, null, 2) }] };
  }
);

server.tool(
  "design_gauntlet",
  "Answers 'why does my page look less polished than theirs?' with numbers instead of adjectives. Give it your page and a page you admire (vercel.com, linear.app, anything); both are rendered headless and their LIVE computed CSS is measured — never recalled from memory — across the nine things that decide perceived polish: surfaces, hairlines, text roles, letter spacing, accent, type scale, radii, elevation, rhythm (the first four dominate). You get back both sets of raw measurements, a per-dimension diff flagging where yours is worse, a concrete bar derived from the reference's own values (e.g. 'at most 4 surface colors — yours has 11'), a fix list split into mechanical find-and-replace vs decisions a human has to make, and one boolean, verdict.on_par. That boolean is the exit gate of the loop the response spells out: build, critique with fresh-context critics against renders, re-run this tool, and only call the work done when on_par is true. The reference is a standard, not a source — never copy its copy, marks, imagery or brand color.",
  {
    subject_url: z.string().describe("The page being improved — rendered headless and measured live."),
    reference_url: z.string().describe("The benchmark page (e.g. https://linear.app) — measured the same way; its values derive the bar."),
    viewport: z.object({ width: z.number(), height: z.number() }).optional().describe("Viewport for both measurements. Default 1440x900."),
    color_scheme: z.enum(["light", "dark"]).optional().describe("prefers-color-scheme emulated for BOTH pages (sites that theme by system preference measure differently per scheme). Default light; it is reported on each measurement."),
    device_scale_factor: z.number().positive().max(4).optional().describe("Device pixel ratio for BOTH measurements — one value, so the hairline diff is never scale-mismatched. Default 1. Pass 2 to measure a page the way a retina display resolves it — it selects the retina branch of image-set()/srcset and min-resolution media queries, which can change the surfaces and type a page actually renders. It does NOT fix hairlines: border-width is rounded up to 1px by the engine at every scale (border-radius is not), so sub-pixel strokes stay unmeasurable and the borders dimension warns when a 1px entry is ambiguous. Range (0, 4].")
  },
  async function ({ subject_url, reference_url, viewport, color_scheme, device_scale_factor }) {
    try {
      var subjectMeasurement = await measureGauntletPage(subject_url, { viewport: viewport, color_scheme: color_scheme, device_scale_factor: device_scale_factor });
      var referenceMeasurement = await measureGauntletPage(reference_url, { viewport: viewport, color_scheme: color_scheme, device_scale_factor: device_scale_factor });
      var comparison = compareGauntletMeasurements(subjectMeasurement, referenceMeasurement);
      var out = {
        tool: "design_gauntlet",
        discipline: GAUNTLET_DISCIPLINE_NOTICE,
        subject: subjectMeasurement,
        reference: referenceMeasurement,
        diff: comparison.diff,
        bar: comparison.bar,
        fixes: comparison.fixes,
        verdict: comparison.verdict,
        loop_protocol: GAUNTLET_LOOP_PROTOCOL
      };
      return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }] };
    } catch (e) {
      if (e instanceof CaptureUnavailableError) {
        // isError + a JSON body, diverging deliberately from the audit_* siblings'
        // plain-text no-isError shape: the loop protocol tells a consumer to PARSE
        // this tool's output, and an un-flagged prose success is indistinguishable
        // from a result to a client that branches on isError (Sol P2, 2026-08-14).
        // No deterministic seam forces CaptureUnavailableError through the zod
        // layer in-process, so this branch — like every sibling's — is untested.
        return {
          isError: true,
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              tool: "design_gauntlet",
              error: "chromium_unavailable",
              message: "Playwright chromium not available. Run: npx playwright install chromium"
            }, null, 2)
          }]
        };
      }
      throw e;
    }
  }
);

server.tool(
  "configure_design_system_source",
  "Save which local DESIGN.md file Raven should use for design-system inventory and comparison.",
  {
    project_dir: z.string().describe("Project directory where .raven configuration is stored"),
    source_kind: z.literal("design-file").describe("MVP source kind; only design-file is supported"),
    design_file_path: z.string().optional().describe("DESIGN.md path relative to the project directory; defaults to DESIGN.md"),
    platform: z.enum(["web-pointer", "web-touch", "ios", "android"]).optional().describe("Target platform: web-pointer, web-touch, ios, or android"),
    aliases: z.record(z.string()).optional().describe("Project component id to Raven canonical component id aliases")
  },
  async function({ project_dir, source_kind, design_file_path, platform, aliases }) {
    try {
      allowedPath(project_dir);
      var config = configureSource(project_dir, { source: { kind: source_kind, path: design_file_path || "DESIGN.md" }, platform: platform || "web-pointer", aliases: aliases }, function(path, data) {
        makeAllowedDir(dirname(path));
        writeAllowedFile(path, data);
      });
      return { content: [{ type: "text" as const, text: JSON.stringify(config, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "inventory_design_system",
  "Read component declarations and tokens from a local DESIGN.md file.",
  {
    project_dir: z.string().optional().describe("Project directory with a configured design-system source"),
    design_file_path: z.string().optional().describe("Direct path to DESIGN.md; overrides project configuration")
  },
  async function({ project_dir, design_file_path }) {
    try {
      var path = resolveDesignSystemPath(project_dir, design_file_path);
      return { content: [{ type: "text" as const, text: JSON.stringify(inventoryFromDesignMd(path, readSource), null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "diff_design_system",
  "Diff a project's declared design system (DESIGN.md) against the Raven canonical baseline: reports missing components, missing interaction/accessibility states, missing variants, and raw-literal token drift, as a scored report with fix priorities.",
  {
    project_dir: z.string().optional().describe("Project directory with a configured design-system source"),
    design_file_path: z.string().optional().describe("Direct path to DESIGN.md; overrides project configuration"),
    baseline: z.literal("raven-canonical").optional().describe("Baseline id; defaults to raven-canonical"),
    platform: z.enum(["web-pointer", "web-touch", "ios", "android"]).optional().describe("Target platform; overrides project configuration")
  },
  async function({ project_dir, design_file_path, baseline, platform }) {
    try {
      var config = project_dir && !design_file_path ? readAllowedSourceConfig(project_dir) : null;
      var path = resolveDesignSystemPath(project_dir, design_file_path);
      var report = diffDesignSystem(inventoryFromDesignMd(path, readSource), baseline || "raven-canonical", { platform: platform || (config ? config.platform : "web-pointer"), projectAliases: config && config.aliases ? config.aliases : undefined });
      return { content: [{ type: "text" as const, text: JSON.stringify(report, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "list_design_system_components",
  "List the components and provenance in the Raven canonical baseline.",
  { baseline: z.literal("raven-canonical").optional().describe("Baseline id; defaults to raven-canonical") },
  async function({ baseline }) {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(listBaselineComponents(baseline || "raven-canonical"), null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text" as const, text: (err as Error).message }], isError: true };
    }
  }
);

server.tool(
  "audit",
  "Run **all applicable** Raven audits for a target. Detects the surface (web page / iOS screen / React Native / code diff / video) and fans out to the right checks — contrast, tap targets, typography, layout, responsive, and taste for web; the iOS or RN set for native; parity/contract for diffs. **Use this instead of choosing individual audit_* tools.** Pass `project` to judge against bound taste.",
  {
    url: z.string().optional().describe("Web page or video URL."),
    html: z.string().optional().describe("Static web HTML."),
    nodes: z.any().optional().describe("Pre-collected snapshot data for the applicable audits."),
    source: z.string().optional().describe("iOS/SwiftUI or React Native source."),
    screenshot: z.string().optional().describe("Screenshot input for native/device audits."),
    diff: z.string().optional().describe("Unified diff or patch."),
    surface: z.enum(["web", "ios", "react-native", "diff", "video"]).optional().describe("Surface override; otherwise detected from the supplied target."),
    intent: z.string().optional().describe("Optional focus such as accessibility, contrast, content, copy, or pre-ship."),
    project: z.string().optional().describe("Project identifier for taste binding and project-aware audits."),
    profile: z.string().optional().describe("Taste profile id for audit_taste.")
  },
  async function(input: AuditInput) {
    var report = await dispatchAudit(input, {
      run: async function(toolName, toolArgs) {
        var registered = (server as any)._registeredTools[toolName];
        if (!registered || typeof registered.handler !== "function") {
          throw new Error("tool is not registered");
        }
        var result = await registered.handler(toolArgs, {});
        var first = result && Array.isArray(result.content) ? result.content[0] : null;
        var text = first && typeof first.text === "string" ? first.text : "";
        if (result && result.isError) throw new Error(text || "tool returned an error");
        try {
          var payload = JSON.parse(text);
          if (payload && typeof payload === "object" && typeof payload.error === "string") throw new Error(payload.error);
          return payload;
        } catch (error) {
          if (error instanceof SyntaxError) throw new Error(text || "tool returned no JSON payload");
          throw error;
        }
      },
      remote: remote,
      remoteGatedTools: REMOTE_GATED_TOOLS,
      remoteArgGuards: REMOTE_ARG_GUARDS,
      remoteUrlGuardedTools: REMOTE_URL_GUARDED_TOOLS,
      remoteUrlGuardError: remoteUrlGuardError
    });
    return { content: [{ type: "text" as const, text: JSON.stringify(report, null, 2) }] };
  }
);

  return server;
}

// ── Start ───────────────────────────────────────────────────────────

async function main() {
  // Hardcode remote:false so stdio ALWAYS serves all 115 tools regardless of any
  // ambient RAVEN_REMOTE env — the stdio wire contract stays byte-for-byte
  // unchanged in every runtime condition (additive-only invariant).
  const server = buildServer({ remote: false, tasteStore: new FsTasteStore() });
  var transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("raven-mcp v" + PKG_VERSION + " running on stdio — design intelligence ready");
  // Non-blocking: kicks off, silently no-ops on any failure.
  checkForUpdate();
}

// Only start the stdio server when this module is the direct entry point (the
// npm bin, `node dist/index.js`, tsx dev, or the .mcpb `node .../dist/index.js`
// launch). Importing the module (e.g. a future HTTP entry importing buildServer)
// must NOT spawn stdio. process.argv[1] may be a bin symlink, so resolve it
// through realpath before comparing to import.meta.url.
let isDirectRun = false;
try {
  isDirectRun = !!process.argv[1] &&
    import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
} catch {
  isDirectRun = false;
}

if (isDirectRun) {
  main().catch(err => {
    console.error("Fatal:", err);
    process.exit(1);
  });
}
