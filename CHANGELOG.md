# Changelog

All notable changes to Raven MCP are documented here. Format follows [Keep a Changelog](https://keepachangelog.com). This project adheres to [Semantic Versioning](https://semver.org).

This file is the curated source. Notes for the next release are written under `[Unreleased]` as they land; the release pipeline promotes that block into the version heading, the GitHub Release body, the release email, and the public changelog at [ravenmcp.ai/changelog](https://ravenmcp.ai/changelog).

## [Unreleased]

## [3.1.1] - 2026-12-31

<!-- web: category=tooling kind=fix title="Local tools stay inside your project folder" -->

### Changed
- **Local tools open files only inside the project folder.** Claude Desktop users name their folders once, under **Folders Raven may open** in the extension's settings. Other setups add folders with `RAVEN_ALLOWED_DIRS`.

### Fixed
- Local tools could open files outside the project folder, including a picture passed to `bind_taste_surface`.
- A slow or very broad `schemaVersionPattern` in `audit_contract` could stall the server or return far too much text. It is now limited to 200 characters, 250 ms and 64 returned characters.
- Unread inputs and audits that never ran are no longer graded or called clean.

## [3.1.0] - 2026-11-15

### Added
- **Live style editing in Raven Grab.** Typing in a style field previews on the page as you type. Changing a unit converts the number (16px becomes 1rem), and unit lists show only units that apply. An editor closes on Enter, a press outside it, or Escape, which restores the old value. Send and Pending changes count the value an open editor holds.
- **A warning for a value that does not parse.** The field is outlined in red, Send is disabled and reads "Fix the value being edited", and Enter keeps the field open until the value is fixed or Escape restores it.
- **Search in Styles and Layers.** Find a style matches property names, common aliases (bg, radius, colour) and categories. Find a layer matches row labels and keeps each match's parents in view.
- **Box model in the Grab right panel.** Margin, border, padding and size are editable in place, including Mixed sides, and stay readable from 80% to 140% panel text.
- **Static Motion mode in Grab** for prebuilt suggestions on a standalone page.

### Changed
- Grab change rows show the change first, then the element; tray sections start collapsed.
- The full Grab panel drops the Element section; the selection shows on the page and in Layers.
- The Scope switch sits on the Styles heading row and wraps when it cannot fit.
- The Layers panel has no heading above its search field, matching Styles.
- Send reads "1 change" and the done label "1 change applied" for a single change.
- `suggest_motion` keeps single-line text on one line and carries borders and grids into the playground.

## [3.0.0] - 2026-11-04

### Added
- **Motion.** Four tools for tuning web motion by hand and getting it into code.
  - `create_motion_playground` builds a single HTML file with an animation on a stage and controls labelled in designer terms: lift, timing, feel, word gap. Copy for your agent hands over the tuned motion as a build request; Copy for Raven records it as a taste decision.
  - `open_motion_playground` serves a playground at a local link. Send to your agent delivers the designer's settings and note to the session, and the playground confirms each send under the button.
  - `get_motion_sends` returns what the designer sent.
  - `suggest_motion` looks at a page, finds where motion would help (button and card hovers, the hero entrance, navigation, image reveals), and builds a playground for each from the page's own content and fonts. It accepts a selector and trigger for a single element.
- **Motion tab in Raven Grab.** On a local dev server, Find motion lists the suggestions for the page you are on, with numbered markers on the page and a loading state while it works. Add motion builds a playground for the selected element. A third-party page shows a line to copy into your agent's chat instead.

## [2.6.0] - 2026-09-23

### Added
- The Grab overlay accepts image attachments dropped or pasted into the composer: PNG, JPEG, WebP, GIF, SVG, and AVIF files up to 25 MiB each, with up to four per send. It also accepts an absolute image path. The bridge stores attachments under `~/.raven/grab-inbox` (`RAVEN_GRAB_INBOX` overrides the location) and prunes inboxes older than seven days when a session starts. Each selection carries an `imageTarget` block with its kind (`img`, `picture`, `background`, `svg`, or `video-poster`), `currentSrc`, `srcset`, `sources`, natural and rendered size, and `object-fit`. `get_grabbed_elements` returns `attachments[]` with absolute paths and `imageTarget`; `agent_protocol` tells the agent how to apply a replacement. The bridge adds `POST /attachment` for multipart uploads or a JSON path. Attachments are available through the bridge only; hosted endpoints refuse them.
- Path attachments receive thumbnail previews through `GET /attachment`; background `imageTarget` values report `backgroundHasUrl` to distinguish gradients from URL-backed images.
- The attachment path route reads without following a symlink at the final path component.
- Attachment records preserve the supplied original filename in `record.name`, including non-ASCII characters.
- Pasted attachment paths accept matching surrounding quotes, shell-escaped characters, and a leading `~/`.
- An attachment-only draft on the same page resumes in the composer after a reload, with its thumbnails fetched again from the bridge.

### Changed
- `GET /attachment` streams the file from an open descriptor instead of buffering it; the overlay fetches each thumbnail once into a `blob:` URL, and the pending-changes memo in `sessionStorage` no longer holds the bridge capability key, inbox paths, source paths or hashes.
- Identical attachment bytes dedupe to one inbox file only when the stored filename also matches.
- The attachment path route resolves the parent directory before opening the file, so a symlinked parent is refused before any read.
- **Every tool now states all four MCP annotation hints explicitly — `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint` — with no value left to a spec default.** A consumer that reads annotations as a flat capability record sees an omitted hint as unanswered rather than as the documented default, so each one is answered outright and each answer is derived from what the handler actually does.

  Two of those answers are new statements rather than restatements. `idempotentHint` is a per-tool table whose default is **false**: a tool that mints an id, appends to a log, drains a queue, or applies a relative change is not idempotent, while one that writes a value the caller supplied or removes something by name is. Under-claiming costs a client a retry it chose not to make; over-claiming is an annotation that does not match behaviour, which is the thing this table exists to prevent. And `openWorldHint` is now derived per build instead of read from one fixed list — `audit_page`, `score_page` and `audit_typography` reach the open web only through a `url` argument, and the hosted endpoint rejects that argument before the handler runs, so on `mcp.ravenmcp.ai` they are published closed-world because they are closed-world there. The remote answer reads the guard table itself rather than being written out a second time, so lifting a guard moves the annotation in the same edit.

- **`audit_url` is published as neither read-only nor idempotent.** It accepts a caller-supplied interaction list and drives a real browser against a third-party page; Playwright's hover and focus dispatch genuine events, so the page runs its own handlers and can change state on a host the caller does not own. `destructiveHint` follows from the same fact that makes `readOnlyHint` false.

  On the hosted endpoint, `click` interactions are refused outright — a click can submit a form, place an order, or delete a record on somebody else's site, which is a blast radius worth refusing on an endpoint anyone can call anonymously. Hover and focus still run, because the hover white-wash detection the tool exists for is built on them. The hosted tool description says so. Local stdio is unchanged: a local caller drives their own pages deliberately.

- **`audit_url` reports coverage, not just a count.** A viewport × theme combination that fails to render is dropped with a warning, so the number of captures alone never told a caller how much of what they asked for actually happened. The result now carries `coverage: { requested, succeeded, complete }`, and a partial run leads its summary with `PARTIAL COVERAGE` naming both numbers. Compact mode keeps the field — dropping it there would reinstate the exact claim it exists to correct.

### Fixed
- **Empty input is refused instead of scored.** Thirteen tools computed a grade from a denominator that is zero when the input is empty, which manufactured affirmative results about work nobody did — 100/A on an empty accessibility snapshot, 77/C on blank markup, 70/C on blank creative copy. `compose_system`, `audit_page`, `audit_ios_a11y`, `audit_contrast`, `audit_screen`, `audit_ios_screen`, `audit_swiftui`, `audit_rn`, `score_creative`, `generate_service_blueprint`, `generate_design_system`, `audit_video_playback` and `audit_tap_targets` now return an error naming what was missing and what to pass instead. Whitespace counts as empty: a source field holding only spaces and newlines was measured at 100/A. A schema can say a field is present; it cannot say there is anything in it.

- **`base_system` with a token group that matches nothing now fails instead of returning an empty system.** The `$`-prefixed metadata keys always pass through, so an unmatched group previously produced an object holding only `$name` and `$description` — a wrong result reported as correct. The rule lives in the one function both call sites share.

- **`audit_contrast` no longer reports browser backpressure as a missing browser.** When the hosted concurrency slot times out, the underlying "capacity busy — retry shortly" is passed through unchanged rather than being rewritten into "Playwright chromium not available". That message was false on a host where chromium is present and working, unactionable, and — because it appeared only under load — read as an intermittent wrong result rather than as something to retry.

- The `list_creative_models` documentation described a runner-routing behaviour the tool does not have; it now describes what the tool returns.

## [2.5.0] - 2026-08-17

One new tool takes the stdio surface from 110 to 111. It is gated out of the anonymous remote surface, which still serves the same 45 tools.

### Added
- `design_gauntlet` — put your surface next to a reference and measure the gap. It scores both pages on the same dimensions and returns the differences that a side-by-side glance produces but cannot name: type scale sprawl, family budget, accent overuse, radius vocabulary, elevation strategy, rhythm, and tracking. It reports where you sit against the reference, not against an absolute, so a deliberately plain page is not marked down for being plain — a dimension only fires when the reference does something your page does not.

  Two measurement details are worth knowing, because both change what the numbers mean. Sub-pixel borders are read from the authored CSS rather than from the render: the engine rounds any non-zero border width up to 1px in its computed value at every device scale, so a page authored with 0.5px hairlines would otherwise report a vocabulary it does not have. Where the authored value genuinely cannot be resolved, the tool says so rather than guessing, and the report carries the caveat — that covers matching rules that disagree, a width written as `var()` or `calc()`, a stylesheet the page will not let it read, and its own rule-scan cap. Past that cap nothing from the stylesheets is trusted at all, because a false recovery is worse than a declared unknown. `device_scale_factor` is accepted and validated rather than clamped, so a measurement is never quietly taken at a scale you did not ask for.

  Borders are read on all four edges. A divider is authored `border-bottom`, a sidebar rule `border-left`; reading only the top reports a page full of strokes as having no border treatment at all.

## [2.4.1] - 2026-08-12

### Added
- Raven Design now has **Add to queue** beside the instruction microphone. It banks the current style and instruction draft before an in-page slide, tab, or route change can remove the selected element.

### Changed
- Fresh `generate_design_system` output starts with one H1 and three descending text styles: `32px/700`, `20px/600`, `16px/500`, and `14px/400`. The paired size and weight ladder is preserved in DTCG output, HTML specimens, Figma variables, and saved systems; inherited `base_system` typography is unchanged.
- The homepage uses Untitled Sans throughout, restores responsive H2 section titles as its only bold subordinate tier, removes eyebrow treatments and tool-category numbers, and gives every design-system tile the same resting color while preserving its existing hover response. The homepage and docs catalog now enumerate the full 110-tool package.

### Fixed
- Queue banking now persists synchronously, keeps already-snapshotted detached drafts, merges edits committed inside the persistence debounce, refuses drafts whose element disappeared before a usable snapshot existed, and namespaces restored entries so they cannot collide with the first live draft after reload.
- The queue confirmation renders once, paints visibly, announces through a reachable live region when a panel is collapsed, and expires only when the corresponding queued work is gone.
- Generated typography HTML escapes font-family values before placing them in style attributes.

## [2.4.0] - 2026-08-09

Five new tools take the stdio surface from 105 to 110. They are one lane: a local pattern library. Capture a piece of design you like from a page you are looking at, keep it with its source, search it later by what it does rather than what it is called, translate it into your own tokens, and remove it when the person who made it asks. All five are gated out of the anonymous remote surface, which still serves the same 45 tools.

### Added
- `capture_reference` — store a pattern from a Grab session with its markup, computed styles, and provenance, and render a thumbnail of it. A style map is the right thing to store and the wrong thing to show a human, so a reference carries a picture of itself, rendered with every outbound request blocked so it never calls back to the site it came from. The render is best effort and is attempted after the record is committed: a machine without a browser costs you the picture, never the capture.
- `search_references` — find a stored pattern by intent, taxonomy, or host. Markup is omitted by default and returned on request: browsing the corpus is looking, not copying.
- `map_reference_to_tokens` — translate a stored pattern's values into your own design system's tokens, emitting the token name, its value, and its CSS custom property.
- `forget_references` — remove references by host or by id, behind a confirmation step whose preview is computed by the same rule the removal uses. Preview and removal are two separate reads of the directory, so pass `expected_ref_ids` to pin the set you were shown: anything captured between the two calls is then reported rather than swept up silently. A sweep that cannot resolve a host says so instead of reporting a clean result.
- `generate_mood_board` — compose a taste binding's notes, references, and pattern thumbnails into one self-contained HTML board, plus a PNG of it where one can be rendered. Takes your own images alongside the captured patterns. It names the next step and stops there rather than running it.

### Changed
- `generate_design_system` takes `save`, persisting a generated token set under `~/.raven/design-systems` so its id works anywhere a bundled id works — `base_system`, `get_design_system`, `list_design_systems`, and `init_design_md`. Default is off, and the option is absent from the hosted surface.
- The kickoff taste interview opens by asking what already exists — a brand, a design system, brand assets — and routes to the tool that closes the gap instead of assuming a blank page.
- A Grab session proxying `localhost`, `127.0.0.1`, or `[::1]` keeps authoring. Any other upstream stays capture-only, and the overlay is now told which it is, so a capture there reports as captured instead of as a failed send.
- The Grab overlay gained a cubic-bezier easing editor, spring presets, named style versions, and on-canvas drag-to-reorder. `transition-*` is now part of the captured style set, so an agent reading a Grab payload can see motion at all.
- The Grab overlay's text fields take dictation, on the panel's own fields rather than only the instruction box.

### Fixed
- Typing in a Grab panel no longer reaches the page underneath it. Characters were being delivered to the site's own document-capture listeners, which on some pages consumed them and opened unrelated UI.
- A pending draft survives an in-page navigation — a slide deck, a tab panel, a lightbox, an SPA route change. Draft rescue previously keyed on a page load, which none of those fire.
- The proxy cookie jar decides SameSite itself rather than deferring to headers it strips, refuses a rebound `Host`, and treats a missing signal as cross-site rather than same-site.
- A takedown that cannot name a site now says so instead of reporting a clean sweep, retries what it could not remove, and reads the disk back afterwards.

## [2.3.0] - 2026-07-28

Five new tools take the stdio surface from 100 to 105. Four of them are a design-system lane: point Raven at a project's `DESIGN.md` and compare it against the canonical baseline. The fifth closes a gap in the decision store. All five are gated out of the anonymous remote surface, which still serves the same 45 tools.

### Added
- `diff_design_system` — diff a project's declared design system against the Raven canonical baseline, reporting what is missing, what has drifted, and what is local-only. (#50)
- `inventory_design_system` — read component declarations and tokens out of a local `DESIGN.md`. (#50)
- `list_design_system_components` — list the components and their provenance in the canonical baseline. (#50)
- `configure_design_system_source` — save which local `DESIGN.md` Raven should read for the three tools above, so a project only names it once. (#50)
- `decision_contest` — stop an active decision from governing immediately, without deleting it or naming a replacement. Previously the only ways to retire a decision were `decision_supersede`, which demands a replacement you may not have yet, and deletion, which loses the history. (#43)

### Changed
- `audit_tap_targets` now says which standard it graded against. Grading at 44px on a non-mobile render mixes the WCAG 2.5.5 AAA enhanced target with surfaces where the 24px AA minimum may be the one that applies, so the audit states the split and points at `minSize: 24` or a mobile viewport. No finding changes pass or fail. (#48)

No tool changes — the 100-tool stdio surface is unchanged. `tools/list` now reports all three behaviour hints on every tool instead of omitting the one the spec calls inapplicable.

### Fixed
- Every tool's annotations now state `readOnlyHint`, `destructiveHint`, and `openWorldHint` explicitly. Previously only the applicable hint was emitted — legal under the spec, which says `destructiveHint` applies only when `readOnlyHint` is false, but it reads as "unanswered" to a client that treats annotations as a flat capability record. No meaning changed: the 70 read-only tools now also carry `destructiveHint: false`, and the 30 that write local or hosted state carry `readOnlyHint: false`. Tool names, titles, and `openWorldHint` are untouched.
- `server.json`'s description was 175 characters against the MCP Registry's 100-character cap, so registry validation failed before a publish could start. It is now a 98-character summary.
- The `.mcpb` build now writes the bundle to both `site/` and `web/public/`. ravenmcp.ai is served by the `web` project, so building only into `site/` left the public download one release behind.

## [2.2.8] - 2026-07-25

No tool changes — the 100-tool stdio surface is unchanged. Every tool now carries MCP annotations, which changes what `tools/list` reports about each tool but not which tools exist or what they accept.

### Added
- MCP tool annotations on all 100 tools: a human-readable `title`, plus `readOnlyHint` / `destructiveHint` / `openWorldHint`. 70 tools are read-only, 30 write local or hosted state, and 11 drive a browser or fetch against a URL you supply. Clients can now show what a tool will do before it runs, and directory listings can classify the surface without reading the source.
- `privacy_policies` in `manifest.json`, pointing at the published policy.

### Fixed
- `audit_url` against an unreachable host, a wrong port, or an auth-walled URL returned `0 findings across N viewport(s)` — indistinguishable from a clean page, with the real cause buried in `warnings[]`. When no capture succeeds, the summary now says the audit did not run.
- `server.json`'s remote URL pointed at `ravenmcp.ai/api/mcp`, which 404s. It is `mcp.ravenmcp.ai/api/mcp`.
- `manifest.json` declared MIT; the project is Apache-2.0.

## [2.2.7] - 2026-07-24

Raven Design overlay layers-tree fix. No tool changes — the 100-tool stdio surface is unchanged.

### Fixed
- Visible aria-hidden media (decorative videos, icon images) now gets a row in the Layers tree, so selecting it on the canvas expands its ancestors and highlights the row. Previously any childless `aria-hidden="true"` element was skipped, leaving canvas-clickable media with no layers row at all — selection looked like it silently failed. Zero-size aria-hidden nodes (accessibility plumbing) stay out of the tree.

## [2.2.6] - 2026-07-24

Raven Design overlay layers-tree fix. No tool changes — the 100-tool stdio surface is unchanged.

### Fixed
- Selecting an element on the page now selects it in the overlay's layers tree and expands every parent above it. On a real page the tree stopped building at the first branch nested deeper than twelve levels, so most of the page was missing from it — a click below that point had no row to highlight and nothing to reveal. Deeply nested branches are now trimmed on their own without cutting off the rest of the page.
- Dragging a layer next to a non-visual sibling (`<template>`, `<noscript>`, a JSON-LD script, an empty `aria-hidden` node) no longer produces a move the bridge rejects — the tree and the drag now count children the same way.

Capture reliability fix. No tool changes — the 100-tool stdio surface is unchanged.

### Fixed
- Page capture can no longer block indefinitely. Individual browser calls were bounded, but the steps after page load — hydration, scroll settle, animation settle, trait collection — could each wait on a signal a continuously-animating page never sends, so capturing a heavy reference site (`bind_taste_surface` with `references`, `audit_url`, `audit_taste` in url mode) could hang with no error and no timeout. Capture now has a 90-second wall-clock ceiling and fails with a clear `CaptureTimeoutError`; pass `overall_timeout_ms` to raise it for a page worth waiting on.

## [2.2.4] - 2026-07-24

Grab bridge proxy fix. No tool changes — the 100-tool stdio surface is unchanged.

### Fixed
- Serving a dev server through the grab bridge's proxy mode no longer breaks it. The bridge did not forward WebSocket upgrades, so the dev server's hot-reload socket failed in a retry loop; on Next.js 16 that also stopped the page hydrating, leaving the proxied app blank with no error to go on. Hot reload now works through the bridge, and framework dev sockets in general are passed straight through.

## [2.2.3] - 2026-07-24

Raven Design overlay layer moves. No tool changes — the 100-tool stdio surface is unchanged.

### Added
- Dragging a row in the overlay's layers tree now moves the real element on the page immediately, the way browser devtools does, instead of only queueing a pending change. The move is a preview: the pending-changes tray still carries the intent, and your agent's source edit remains what actually ships.
- Discarding a pending move puts the page back exactly as it was, including any non-visual elements (scripts, styles) that sat between the siblings you moved.

### Fixed
- Moving the same element twice before sending no longer stacks the second move on top of the preview — the second drag measures from the page's real pre-move state.
- If the page re-renders underneath a pending move, the overlay leaves its DOM alone instead of trying to restore a layout that no longer exists.

## [2.2.2] - 2026-07-23

Raven Design overlay reliability. No tool changes — the 100-tool stdio surface is unchanged.

### Fixed
- Un-sent overlay changes now survive page navigation: queue edits across several pages and each is restored as a pending change on the next page, so you can send a whole batch to your agent at once instead of losing everything on a page load.
- Send to agent stays available while a batch is applying — a press queues the next batch, which sends automatically when the current one finishes.
- Single-click Send now holds for every field, not just inline copy edits: sending with a style input or the instruction box focused no longer needs a second click.

## [2.2.1] - 2026-07-23

Raven Design overlay editing. No tool changes — the 100-tool stdio surface is unchanged.

### Added
- Inline copy editing in the overlay: edit an element's text directly on the page (an H1, a subheadline, a button label) and the change stages like any style edit — it flows through the pending-changes tray and sends to your agent. Edits stage live as you type, and the edited copy stays on the page after sending.

### Fixed
- Instructions and copy edits now persist when you move between elements: type an instruction or edit text on one element, select another, and the first is kept. You can stack changes across many elements and send them in one batch instead of losing all but the last.
- Sending an inline copy edit no longer takes two clicks — a single click on Send dispatches while the text field is still focused.

## [2.2.0] - 2026-07-22

### Changed
- License changed from MIT to Apache License, Version 2.0. Apache-2.0 adds an explicit patent grant and trademark clause while remaining a permissive, business-friendly license. Versions published before this change remain under MIT; this and later releases are Apache-2.0. Redistributors should retain the `LICENSE` and `NOTICE` files. No code, tool, or stdio-surface changes — the 100-tool surface and the frozen anonymous 45-hash are unchanged.

## [2.1.0] - 2026-07-22

### Added
- `audit` — a single dispatcher tool that detects the surface (web page / iOS screen / React Native / code diff / video) and fans out to the applicable audits, returning one merged report (`ran`, `skipped` with reasons, a `summary` rollup, each sub-audit's native payload under `findings`, and a `next` pointer). Use it instead of choosing among the individual `audit_*` tools; the granular tools remain available for targeted runs. The stdio surface is now 100 tools; `audit` is excluded from the anonymous remote surface, which stays at its frozen 45. (#45)

## [2.0.2] - 2026-07-22

### Added
- `review_diff`: opt-in `fail_on` severity policy — escalate matching violation rules (`important`, `bare-hex-color`, `hardcoded-font-size`, `hardcoded-font-family`, `hardcoded-spacing`) to a failing CI verdict. Combines with the existing `fail_on_governed`; both echo under a unified `severity_policy`. Diff-scoped and advisory by default — omitting both keeps the prior behavior byte-for-byte. (#44)

No tool changes — the 99-tool stdio surface is unchanged.

## [2.0.1] - 2026-07-20

Raven Design overlay editing fixes. No tool changes — the 99-tool stdio surface is unchanged.

### Added
- Per-side border editor in the overlay Stroke control: an All/Top/Right/Bottom/Left selector that multi-selects, so you can edit one, two, or all four sides at once (borders on just the left, or left and right, are now first-class).
- The pending-changes panel collapses and expands from its header, reclaiming space on narrow/mobile viewports.

### Fixed
- The Stroke row now reports a one-sided border correctly — a bare `border-left` shows its real width, style, color, and side instead of "None" (it was reading the collapsing shorthands instead of the per-side longhands).
- Editing a multi-layer `box-shadow` no longer silently drops the extra layers on commit; stacked shadows route to the lossless text editor.
- Classless semantic elements (a bare `<h2>`, `<blockquote>`, or `<li>`) again qualify for same-parent, same-tag sibling scoping, so "All siblings" reappears for bare headings and list items.

## [2.0.0] - 2026-07-20

Raven 2.0 headlines **Raven Design** — an on-page overlay that surfaces your design tokens, components, and page templates on the live page — alongside the Decision Graph and diff-shaped design review. No breaking changes: every one of the 93 existing tools keeps its name and schema; 6 tools are added, for 99 total.

### Added
- Two-panel Grab overlay. Clicking an element on your dev server now opens a Structure panel (a layers tree drilled to the clicked node) alongside the Design panel (its computed styles and DESIGN.md tokens, editable inline with live preview). Both panels are open on load, either edge tab opens both, and the layout tiles put one panel on screen on purpose. Six new tools back it: `get_page_template`, `set_template_slot`, `list_templates`, `get_grab_layers`, `move_grab_layer`, `get_grab_operation`.
- Overlay settings, opened from the project bar — text size, layout, and the tour.
- A feedback box in the overlay. Reports route to a private issue tracker; when delivery is not configured the endpoint answers `{ok: true, delivered: false}` and the overlay says so rather than pretending the message was filed.
- Decision Graph — 11 local-only `decision_*` tools (add, get, list, history, scope, supersede, draft, commit, plus `gap_scan` and transcript ingestion) that give a project durable, queryable design-decision memory (#22), with provenance/evidence on every decision and a cross-process-safe store (#24), and `decision_import` to cold-start the graph from existing repo history (#27).
- `review_diff` — CI-shaped design review of a code diff against DESIGN.md tokens and recorded decisions (#33).
- `polish_diff` — turns design findings into a verified, ready-to-apply patch (#25).
- `audit_taste` `source_text` — content-port fidelity diff between a source text and the ported target (#31).
- `bench/` — deterministic review-outcome benchmark: 27 labeled cases across 5 audit families scored for precision/recall against ground truth (#32).
- `scripts/sync-codex-approvals.mjs` — reports (and with `--write` appends) the per-tool `approval_mode` entries the Codex CLI needs so calls to newly added tools aren't silently cancelled; the README gains an "After you upgrade" section on reconnecting the server to pick up new tools (#36).

### Changed
- The `.mcpb` bundle manifest now derives its advertised tool list from the built server, so the packaged bundle advertises exactly the tools it ships instead of a hand-maintained subset (#35).
- Contrast audit composites text over the real rendered backdrop, eliminating the dark-page false-positive class (#28).
- URL capture settles animations and scroll reveals before snapshotting (#29).
- Tap-target audit uses real mobile emulation and hydrates shadow DOM (#26).
- `bind_taste_surface` re-binds carry forward omitted binding fields instead of erasing them (#30).
- Weekly release workflow now runs the full test suite as a release gate.

### Fixed
- The daily-digest notice no longer corrupts machine-readable tool output — notices are appended as a separate content block so JSON consumers get clean payloads (#36).

## [1.16.0] - 2026-07-05

### Added
- Cinematic-website craft in the Taste Engine. The kickoff interview's design-dimension questions now offer cinematic options — an AI-generated video hero, a cinematic-noir aesthetic, a video-first entrance, and scroll-scrub motion — and `bind_taste_surface` / `audit_taste` return build-hint recipes for two techniques: an AI-generated video hero (generate one hero image first, chain short clips around a single consistent subject, reserve 4K for one final shot then web-compress, autoplay muted/inline over a poster) and a scroll-scrubbed frame sequence (the hero plays forward and backward under the visitor's scroll). The AI-video recipe fires only on notes that actually name AI generation or the tool, names its paid external dependency (the Higgsfield MCP running the Seedance model), and tells the builder to confirm that with the user and agree a still-photography or licensed-film fallback rather than assuming the cost — a note that opted out of AI is never pushed toward a paid dependency.

### Changed
- Server construction now runs through a `buildServer()` factory that returns a fresh MCP instance per connection. The stdio server and its full tool set are unchanged — internal groundwork with no observable difference for existing clients.

## [1.15.0] - 2026-07-04

### Added
- `bind_taste_surface` now refuses to bind a surface that carries no calibration content — no `design_notes`, no non-blank `voice_note`, no `references`, no `overrides`. That empty shape is the fingerprint of a kickoff interview that was never conducted (an agent calling `bind_taste_surface` directly instead of running `get_taste_interview` and asking the user), and because a bind replaces every field on its project key, an empty re-bind would also silently erase a surface's existing calibration — both are now blocked at the engine. The refusal names the fix: run `get_taste_interview` with `mode: 'kickoff'`, ask the user its questions, and bind their answers. A new `uncalibrated_ack` parameter is the sole escape hatch — set it to a one-line note only when the user was genuinely interviewed and chose to skip every optional dimension; the note is recorded on the binding so a deliberate skip is auditable rather than silent. Hosts alone are identity, not calibration, and don't satisfy the check. Backwards compatible: every binding with real calibration content saves exactly as before.
- `generate_taste_portrait` — renders any bound taste surface as a self-contained, designed HTML page built from the local taste store (the surface's rules, `design_notes`, voice note, recorded decisions, and wrong→right corpus). Pass `project` to render one binding, or omit it to render every binding plus a gallery `index.html`. The page obeys the surface it describes: art direction routes by the surface's own color permissions into one of three families (editorial-light / dark-product / atmosphere), never by adjacent vocabulary — "glassmorphic" on a light ground stays light, "no gradients" vetoes the atmosphere family. Editorial-light surfaces whose notes name glassmorphism/frosted glass get real glass cards (translucent fill + `backdrop-filter` over soft single-hue tint fields, no gradient syntax, no glow). Sparse profiles (few decisions, no corpus, no notes) degrade gracefully rather than rendering empty sections. Every generated portrait passes `audit_taste` against its own surface.
- `audit_taste` gains `document_kind: 'artifact' | 'portrait'` (default `artifact`). `design_notes` are acceptance criteria for a build OF a surface — a missing three.js scene or branded loader is a real fidelity finding on an artifact. A taste portrait is a document ABOUT the surface, so `document_kind: 'portrait'` skips note-fidelity (no `note_assessments` / `fidelity_findings` / `build_hints`) and announces the skip in a `note_fidelity_skipped` field — the profile's own taste rules still run in full. This lets a portrait be verified against its surface without being convicted for not literally being a WebGL scene.
- anime.js is now a first-class recognized animation library in the Taste Engine, at parity with three.js / GSAP / lottie. The kickoff interview's `libraries` question offers it as an option; `audit_taste` assesses an anime.js note against the page's live motion (present animations → `partial`, since a general engine can't be deterministically fingerprinted; no motion at all → `missing`) and escalates a wholly-absent anime.js note to a blocking fidelity finding; and `bind_taste_surface` / `audit_taste` return a build_hint recipe for it — the v4 ES-module API (`import { animate, createTimeline, stagger, onScroll } from 'animejs'`, staggered cascades, scroll-tied timelines, reduced-motion gating) with canonical `animejs.com` sources. Portrait output is unaffected (it stays self-contained).
- Quoted-evidence exemption in `audit_taste` — elements marked `data-taste-quote` (rendered rule clauses, corpus wrong-examples, quoted voice) have their inner content excluded from the deterministic detectors, so a page is never convicted for quoting the law it describes. The exemption is reported on the result as `quoted_evidence_exempt: {elements, chars}` — visible, never silent.
- Design-dimension questions in the taste interview — `get_taste_interview` now asks how typography, spacing, color, layout, motion, and imagery should read on the surface being bound, each question grounded in the profile's own rules for that category (it names the rule ids already enforced, or says the answer is the only guidance when none exist). `bind_taste_surface` accepts the answers as a `design_notes` object ({dimension: note}); the notes persist on the binding and are echoed in every `audit_taste` result that resolves it, so a connected agent sees the surface's type/spacing/color/layout/motion/imagery intent before its first design decision. Backwards compatible: bindings saved without `design_notes` remain valid.

## [1.14.0] - 2026-07-02

### Added
- Server-level MCP `instructions` — Raven now tells connecting agents how to use it well at initialize time, including the project-kickoff calibration flow (run `get_taste_interview` before the first design work when a taste profile exists, persist with `bind_taste_surface`, pass `project` on audits), when to prefer taste vs. mechanical audits, and the `label_finding` learning loop. Clients that honor MCP server instructions get kickoff calibration with zero per-user setup; a copy-paste `CLAUDE.md`/`AGENTS.md` snippet for other clients is in the README ("Start every project calibrated").
- Surface calibration for taste profiles — a short kickoff interview plus per-project bindings, so one profile shows up correctly on every surface (full-strength monochrome rules on a portfolio, none of them on a product site, a slightly different voice on each). `get_taste_interview` returns a deterministic question set built from the profile's own scoped and voice/tone rules; `bind_taste_surface` persists the answers as a binding (surface string, URL hosts, per-rule severity overrides including `off`, and a voice note) under `~/.raven/taste/<profile>.surfaces.json`. `audit_taste` gains a `project` param and resolves bindings automatically (explicit project name first, then url hostname incl. subdomains): the binding supplies the surface at full trust, re-tunes or silences overridden rules (silenced rules reported under `disabled_by_binding`, and their delegated url-mode audits skipped), and echoes the binding's `voice_note`. Audits on uncalibrated projects with scoped rules return a `calibration_hint`. `get_taste_profile` now lists a profile's surface bindings.
- Taste rules can carry an optional `scope` (e.g. `portfolio-monochrome`), and `audit_taste` accepts an optional `surface` param — a scoped rule runs at full severity on a matching surface (token match; short scopes like `ui` match by exact word, never substring), is skipped and reported under the new `skipped_out_of_scope` result list on a non-matching surface, and can warn but never block when `surface` is omitted. Out-of-scope `owner: raven` rules also no longer trigger their delegated url-mode audits. `create_taste_profile` accepts `scope` on explicit rules and a `(scope:name)` bullet annotation in markdown ingestion. Backwards compatible: unscoped and `scope: "global"` rules behave exactly as before.

## [1.13.0] - 2026-07-01

### Added
- `dropdown-menu` pattern — dropdown / select / action-menu guidance covering keyboard navigation & type-ahead, focus management, the ARIA listbox-vs-menu-vs-combobox distinction, mobile (native select vs bottom-sheet), and overflow/sizing, surfaced via `get_pattern`/`search_knowledge`/`get_checklist`. Closes #1.
- `audit_page`/`audit_url` now check inline SVG icon-color compliance (`tokens/svg-hardcoded-color`) — warns when an icon `fill`/`stroke` hardcodes a hex/rgb/hsl color instead of `currentColor` or a token; exempts `currentColor`/`none`/`url(...)`/`var()`. Surfaces design-system icon-theming gaps that were previously invisible.
- `audit_layout` now flags orphan-stretch — a lonely last-row grid/flex card that stretches far wider (≥1.5×) than its sibling cards (the `flex: 1 1 280px` orphan), with a fixed-column-grid fix.
- `audit_consistency` — corpus/multi-page audit: compares ≥2 pages and flags cross-page divergence in content-container width and hero heading tier (inferring the canonical value from the corpus or a supplied token), catching relational defects single-blob audits miss (#9).
- `audit_video_playback` — renders a page and observes whether each `<video>` actually advances (samples currentTime, readyState, decode errors, autoplay-block), classifying each clip playing | paused | stalled | empty | error — catching black/non-playing videos that static frame-capture audits miss.
- `score_page` — returns a per-category (0–10) design score for a page (typography, accessibility, spacing, color, responsive, tokens, structure) derived from the same checks as `audit_page`, plus the overall score/grade, the weakest category, and the categories Raven does not mechanically assess (brand, conversion, motion).
- Taste Engine — five new tools that make design judgment portable and growable: `create_taste_profile` (ruleset + precedent corpus from explicit rules or a DESIGN.md-style markdown doc, persisted locally under `~/.raven/taste/`, `RAVEN_TASTE_HOME` override), `get_taste_profile` / `list_taste_profiles`, `label_finding` (append-only human accept/revise/reject precedents — accepts suppress that pattern in future audits), and `audit_taste` (judges HTML/text/URL against a profile with deterministic detectors for gradients, glow/neon, second accent hue, and banned-word lists; `owner: raven` rules delegate to the existing page-checks/contrast/tap-target engines; every finding cites a rule_id + concrete evidence, undetectable clauses land in `not_assessed` instead of being guessed; verdict BLOCK/WARN/PASS).

## [1.12.0] - 2026-06-21

### Added
- `compact` response mode for `audit_page`, `evaluate_design`, and `audit_url` — pass `compact: true` to return only scores, violations, and fix_priority, dropping embedded base64 screenshots and full principle/pattern bodies. Backwards-compatible (default off).
- `suggest_contrast_fix` tool — given failing WCAG color pairs, returns the minimal foreground (or background) change that clears the AA/AAA target ratio, with the achieved ratio and direction. Pairs directly with `audit_contrast` output.

### Changed
- `audit_contrast` now composites each text element's background over its full ancestor stack (alpha-over to the first opaque layer) instead of compositing a lone translucent layer over white — eliminating false AA failures on dark/layered UIs (e.g. a translucent pill over a dark hero) and reporting the true effective background. Backwards-compatible (single-`bgColor` callers unchanged; a new optional `bgColors[]` drives the corrected path).

## [1.11.0] - 2026-06-21

### Added
- `audit_device_frame` — flags cropped content in device-mockup frames (phone/MacBook screenshots, app-preview clips). Three checks: (1) **geometry** — given a frame's container box + the intrinsic media size + `object-fit`/`object-position` (or call with no args for a DevTools snippet), it computes `object-fit:cover` crop loss when the frame's aspect ratio diverges from the media's, naming the cropped edges and the hidden fraction; (2) **motion** — given a clip's first/last frame PNGs, it estimates baked-in pan/zoom (Ken Burns) via block-matched displacement regressed onto radial position, so a zoom that drifts content out of frame is caught; (3) **edge** — given frame PNGs, it reuses the edge-symmetry scorer to flag content truncated at a frame edge. Catches the exact failure where a 16:9 clip in a ~1.82-AR screen cutout silently slices the bottom. `src/device-frame.ts` is unit-tested (6 cases). The geometry leg is pure/offline; the motion + edge legs require `pngjs`.
- `color-systems` principle — palette-size discipline (page-level ≤10 distinct colors; role-based token set: surface/border/text/accent/semantic) surfaced via `get_principles`/`search_knowledge`/`evaluate_design`. Closes #4, #7, #8, #12, #14, #19.
- `spacing-systems` principles — 8px base-unit grid (4px half-step) + limited ≤7-token spacing scale, aligned to the `spacing/base-unit` and `spacing/scale-count` audit rules. Closes #3, #11, #13.

## [1.10.0] - 2026-06-19

### Added
- `audit_content` — per-item content evaluation. Takes an array of content items (`heading`/`prose`/`cta`/`label`/`caption`/`metric`/`outcome`) and returns a per-item verdict (`pass`/`warn`/`fail`) with matched UX-writing principle ids, concrete issues grounded in principle text, and a before→after rewrite suggestion, plus an aggregate summary. Deterministic heuristics per type: metrics must carry a number+unit; CTAs/labels must be action-led and ≤4 words; prose flags passive voice, jargon, and hedging; headings flag filler openers and buzzwords; captions flag duplication of any heading in the batch. Pure offline — no network or browser. Use it instead of `evaluate_design` when you need per-item verdicts rather than the principle library. `src/content-audit.ts` is unit-tested (32 cases).
- `audit_typography` — typographic-scale report over rendered DOM text nodes (`url` mode) or a supplied `nodes` snapshot. Detects the dominant modular-scale ratio (~1.2/1.25/1.333/1.5) and flags off-scale sizes, checks line-height consistency against the body rhythm, and flags weight ladders with >4 weights or non-standard CSS values. Returns `scale`, `line_height`, `weight_ladder`, `nodes_analyzed`, and `findings[]`. Complements `audit_page`'s pass/fail typography checks with a focused scale analysis. `src/typography.ts` is unit-tested (20 cases incl. live-chromium). Requires headless chromium for `url` mode.
- `audit_tap_targets` — WCAG 2.5.5 / Apple 44pt web tap-target audit. Collects every interactive element (`a`, `button`, `[role=button]`, form controls, `summary`, `label[for]`, `[onclick]`, `[tabindex>=0]`) from a rendered URL or a supplied `elements` snapshot and emits a per-element fix table for any below the minimum (default 44px): selector, role, text, measured w/h, per-axis pixel deficit, and a concrete CSS fix — sorted worst-first. `src/tap-targets.ts` is unit-tested.

### Changed
- `src/capture.ts` — blank-video detection now classifies each artifact with a `reason` (`preload-none` / `autoplay-blocked` / `empty-src` / `decode-error` / `unknown`) plus raw `errorCode`/`networkState` evidence, via a unit-tested pure `classifyVideoArtifact` helper. Adversarial verification now tags `empty-src` and `decode-error` as **confirmed** defects while `preload-none`/`autoplay-blocked` stay `likely-artifact` — so a genuinely broken video is no longer rubber-stamped as a lazy-load artifact. Backwards-compatible (existing `preload` field unchanged).
- `src/ios-capture.ts` — added `checkSnapshotWiring`, a pure, unit-tested preflight that verifies the `AccessibilitySnapshot.swift` + hosted-UITest-target wiring required for e2e iOS capture and returns actionable `missing`/`guidance` (including the Xcode 26+ `SWIFT_ENABLE_EXPLICIT_MODULES=NO` recommendation). `scripts/ios-audit.mjs` surfaces this guidance (warn-only) when run without a captured snapshot, so setup gaps are caught before build iterations are spent.

## [1.9.0] - 2026-06-19

### Added
- `audit_url` — Layer 0 render-and-capture audit transport. Renders a **live URL** at each viewport×theme (default: iphone 393×852, desktop 1440×900, wide 2160×1200 × light/dark), scroll-settles (fires whileInView/IntersectionObserver reveals and plays videos), fires `hover`/`click`/`focus` interactions, and captures real pixels + the rendered DOM. Then it runs the existing checks over the captures — the shared `audit_page` rule engine, per-element WCAG contrast, responsive-visibility (desktop-shown/mobile-hidden), blank-media detection — **plus** new pixel checks: sliced-image **edge-symmetry** detection and **hover-state white-wash** detection (baseline-vs-interaction screenshot diff). Every finding is tagged `confirmed` / `likely-artifact` / `inconclusive` with its evidence and ranked by severity. This is the tool that catches real-world visual nits invisible to HTML-string/geometry audits: cropped images, blank videos, hover white-wash, sliced exports, and hidden-on-mobile content. Requires headless chromium.
- `src/audit-url.ts` — the orchestrator (viewport×theme loop, finding aggregation, verdict tagging, severity ranking). Reuses the existing capture/check functions rather than forking them.
- `src/page-checks.ts` — the `audit_page` rule engine extracted verbatim into a shared, pure `runPageChecks(html, opts)` so `audit_page` **and** `audit_url` run the exact same checks over (rendered) HTML, one implementation. `audit_page` behavior is unchanged.
- `auditImageEdges` in `src/asset-integrity.ts` — scores per-edge luminance variance of rendered `<img>` elements (collected in-page via canvas) to flag content cut off at a frame edge (asymmetric edge → `likely-sliced`); pure + unit-coverable.

### Changed
- `src/capture.ts` — `capturePage` gains optional `theme` (emulates `prefers-color-scheme` + sets `data-theme`/class) and `collectImageEdges` (returns per-`<img>` edge-variance samples); `CaptureResult` gains optional `theme` and `imageEdges`. Backwards-compatible — existing callers are unaffected.
- `auditContrastUrl` (`src/contrast.ts`) gains an optional `theme` so contrast can be measured under each color scheme. Backwards-compatible.

## [1.8.0] - 2026-06-18

### Added
- `audit_contract` — new tool (Phase 4). Verifies a wire contract (an ordered token list / field set / `schemaVersion`) is identical across N independent source files (iOS Swift, proxy JS, Android Kotlin). Flags tokens present in some layers but missing in others, `schemaVersion` drift across layers, and the **prefix-ordering bug** — a contained token (e.g. `@WORKOUT`) matched before the longer token that contains it (`@UNWORKOUT`), which silently corrupts directive parsing. Returns a per-layer report + `BLOCK`/`PASS` verdict with enumerated reasons. `src/contract.ts` is pure + unit-tested.
- `audit_api_contract` — new tool (Phase 4). Runs adversarial queries against a live endpoint and returns a per-query verdict — `shape-valid` / `shape-invalid` / `confident-wrong` (shape valid but a declared expectation failed) / `uncertain` (network/non-JSON) — against an expected shape schema (required dot-paths + types) plus per-query `contains`/`equals` expectations. Catches responses that pass shape but are wrong. `src/api-contract.ts` exposes a pure `validateShape`/`getPath` core (unit-tested against a local HTTP server) + a thin `fetch` runner.
- `audit_parity` — new tool (Phase 3). Compares an iOS element snapshot to an Android one against a checklist of named **spatial relationships** (`vertically-centered`, `baseline-aligned`, `left-aligned`, `equal-gap`, `equal-size`, `present`, `same-truncation`) and returns per-relation `match`/`mismatch`/`uncertain` with measured deltas + a `mismatch_count`. Evaluates the relationship on each platform and flags when they differ — catches cross-platform drift like status text vertically centered to an icon on one platform but top-aligned on the other (a class that previously shipped past device-verified parity claims). `src/parity.ts` is pure + unit-tested.
- `audit_ios_a11y` — new tool (Phase 3). Scores an accessibility-enriched iOS element snapshot: missing `accessibilityLabel`/value/traits on interactive elements, sub-44pt tap targets, per-text WCAG contrast (reusing the `contrast.ts` math; iOS semantic colors warn not fail), Dynamic-Type clipping, and VoiceOver reading order. Returns grade/score/errors/warnings + `voiceover_order`. `src/ios-a11y.ts` is pure + unit-tested. `AccessibilitySnapshot.swift` now also captures element `value` and `traits` (`hint` is not exposed by XCUITest).
- iOS capture interactions + freeze-frame passthrough (Phase 2 of the iOS audit roadmap). `scripts/ios-capture.mjs` gains `--interactions <json>` and `--launch-args <json>`; the `AccessibilitySnapshot` XCUITest now fires each interaction in order (tap / swipe / focus — `hover` is a no-op on touch, use the web `audit_page` interactions for that) and applies `launchArguments` before walking the tree, so transient/animation states are captured deterministically. A `freeze_animation` interaction with `t_seconds` injects `-RAVENFreezeAnimation 1 -RAVENFreezeT <t>` launch args for the app's DEBUG freeze hook to honor (identical args every run = pixel-stable captures). Mirrors the web `interactions[]` shape shipped in 1.7.0. Pure helpers (`parseInteractions`, `freezeLaunchArgs`, `buildLaunchArgs`, `captureEnv`) in `src/ios-capture.ts` are unit-tested; backwards-compatible (no interactions ⇒ Phase 1 behavior).
- iOS device-capable capture orchestration (Phase 1 of the iOS audit roadmap). `scripts/ios-capture.mjs` drives the `AccessibilitySnapshot` XCUITest against a chosen `xcodebuild -destination` — a real device (`--device <udid>` → `platform=iOS,id=…`) or a booted simulator — runs it exactly once (no relaunch loop), reports `sim_runtime_available` for the target OS, and reads back the installed app's CFBundleVersion via `xcrun devicectl device info apps` so the caller can confirm build identity. `--require-device` returns a BLOCKED verdict instead of silently falling back to the simulator. `audit_ios_screen` itself is unchanged — it remains the pure snapshot scorer; this adds the capture step that produces its input.
- `src/ios-capture.ts` — pure, unit-tested helpers for the above (destination construction, `simctl` runtime parsing + availability match, real-device block logic, `devicectl` CFBundleVersion extraction, xcodebuild arg construction). No process spawning; verified against real `xcrun`/`devicectl` output.

## [1.7.0] - 2026-06-18

### Changed
- `audit_page` now accepts an optional `containerMaxWidth` (your design system's canonical content-container width, in px). When set, the `responsive/max-width` check flags content containers that **diverge** from your token — too narrow or too wide — instead of a generic 1200px heuristic. Catches an off-system page (e.g. a `max-w-3xl` 768px container in a 1152px system) that the old check passed clean. With no token passed, behavior is unchanged. (#9)

### Added
- `audit_responsive_visibility` — render a page at multiple breakpoints (default: 390/768/1440/2160px) and flag content elements visible on desktop but hidden on mobile. Categorises each flagged element as likely-oversight (content vanishing on mobile) vs intentional (decorative). Catches responsive-hiding bugs that only surface on real devices. Detects hiding via computed styles (display:none/visibility:hidden/opacity:0/zero-size) and Tailwind responsive classes (hidden md:block). Reports selector, hiding class, visibility per breakpoint, and category for each flagged row.
- `audit_contrast` — compute WCAG 2.1 contrast ratios for every text element on a rendered page and report AA/AAA pass-fail. Returns per-element ratio, delta-to-pass for failures, and aggregated failure count. WCAG math is exact: linearised luminance, 21 for black-on-white, 4.5:1 / 3:1 large for AA, 7:1 / 4.5:1 large for AAA. Replaces manual eyedropper + ratio calculation.
- `src/responsive.ts` — headless renderer and categoriser for responsive-visibility audits.
- `src/contrast.ts` — pure WCAG math (parseColor, relativeLuminance, contrastRatio) plus headless renderer for contrast audits. Exports testable functions so contrast scoring can be unit-tested in isolation.
- `src/capture.ts` — headless Chromium renderer for `audit_page`. New `url` parameter (optional) enables live rendering with Playwright: render the page, optionally scroll to bottom and settle IntersectionObserver / whileInView reveals, play preload=none videos, then audit the live DOM. Includes video-artifact detection: flags `<video preload="none">` elements that render blank (readyState < 2), helping catch unloaded media without false positives on reveal-on-scroll pages. Backwards-compatible: calling `audit_page` with `html` only (no `url`) behaves identically to prior versions. Playwright binary is optional; if missing, a clear instruction guides setup via `npx playwright install chromium`.
- `src/audit-container.ts` — side-effect-free container-width audit helper, unit-testable in isolation.
- `audit_page` — `adversarial_verify` optional boolean. When true, each finding is independently re-checked against the live DOM using a different method and tagged `confirmed` / `likely-artifact` / `inconclusive` with evidence. Returns `adversarial_verification: { debunked_count, confirmed_count, inconclusive_count }` so you only fix real issues, not artifacts of the audit method. Backwards-compatible: absent or false preserves byte-identical prior output.
- `src/image-diff.ts` — pixel-level before/after screenshot comparison. Detects changed regions, changed ratio, and image-derived dimensions (canvas size, brightness, color shift).
- `evaluate_design` — new optional parameters `before_screenshot` and `after_screenshot` (base64 PNGs). When both are provided, returns `before_after_diff: { fix_confirmed, changed_ratio, changed_region, dimensions }` indicating whether the fix actually changed the rendered output. When provided without `description`, gracefully returns the diff only. Backwards-compatible: without screenshots, output is identical to prior versions.
- `audit_page` — `interactions` optional array of `{ selector, event, delay_ms }`. Before capturing, Raven fires each interaction in order (`hover`/`click`/`focus` via native Playwright, so real CSS `:hover`/`:focus` pseudo-classes trigger) and waits `delay_ms`, then screenshots the resulting state. Makes transient/dynamic visual defects — e.g. an on-hover theme-toggle white-wash filter — visible in the capture, where a settled static screenshot showed nothing. Backwards-compatible: absent ⇒ byte-identical prior behavior. (#18)
- `audit_asset_integrity` — given PNG file paths, measures per-pixel luminance variance in the bottom strip (5% of height, min 20px) and flags high-variance bottom rows as `likely-sliced`. Catches content cut off **inside** a correctly-sized export (e.g. a Figma export that ended mid-form) — which dimension/ratio checks cannot detect. Returns path / `bottom_variance` / verdict / confidence per image. (#18)
- `src/asset-integrity.ts` — pure luminance-variance analysis of a PNG's bottom strip, decoded via the optional `pngjs` dependency (graceful no-op when absent), unit-testable in isolation.

## [1.4.0] - 2026-05-19

### Changed
- Content design systems registry tightened to four canonical references: Mailchimp, GOV.UK, Shopify Polaris, and Atlassian. `list_content_systems` now returns 4 systems.
- Refreshed `src/data/principles/laws-of-ux.json` — descriptions tightened and source citations point to primary academic references (Fitts 1954, Hick 1952, Miller 1956, Doherty & Thadani 1982, and others).
- Refreshed `src/data/content/systems/mailchimp.json` — original commentary on the publicly documented voice with an explicit attribution field.

### Added
- `NOTICE` file at repo root — third-party attribution for every upstream source referenced in `src/data/`.
- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant v2.1 by reference), and `CODEOWNERS`.
- New "License & attribution" section in README pointing to `NOTICE`.
- `.env` / `.env.*` patterns added to `.gitignore` (defense in depth; no tracked secrets existed).
- `NOTICE` added to the npm `files` allowlist so it ships in published tarballs.

## [1.3.6] - 2026-05

### Changed
- Weekly knowledge-PR pipeline release; minor doc + data refinements.

## [1.3.5] - 2026-05

### Changed
- Security: bumped `@modelcontextprotocol/sdk` and `@anthropic-ai/sdk`, hardened data loading (#5).

## [1.3.3] - 2026-04

### Added
- MCP Registry metadata (`mcpName` + `server.json`).

## [1.3.2] - 2026-04

### Changed
- Equal-height pricing cards on marketing site.
- Full terminal/video swap on homepage — terminal at hero, video lower.
- Audit fixes + live install stats card.

## [1.3.1] - 2026-04

### Changed
- Site content refresh for v1.2 + v1.3.

## [1.3.0] - 2026-04

### Added
- Two-actor / HI-loop service blueprints.
- v1.3 knowledge layers: research methods, service design, brand/visual.
- Persona avatars next to lane labels in blueprints.
- `--debug` flag to dump `logs.list`/`logs.get` shape.
- Backfill script — walks `logs.list` instead of `emails.list`.
- Resend audience backfill script.

### Changed
- Blueprint: match row order across both lanes; stronger actor differentiation; render empty cells as blank instead of em-dash placeholders.
- Site header + metadata rebranded to RavenMCP.
- Nav link added to Updates section. Mailing list CTAs surfaced on the three pages users see.

## [1.2.0] - 2026-04

### Added
- Content design systems — voice, writing principles, copy patterns.
- Raven learns from local usage — passive, insight-only, never leaves the machine.
- Daily digest — in-server injection + launchd agent at 18:00 local.
- Welcome email — dark-mode hardening for Gmail/Outlook.
- End-to-end release automation.
- Weekly knowledge-PR pipeline + release script.
- Claude Desktop Extension (`.mcpb`) packaging.
- Sizzle reel video on homepage; build prompt clip in sizzle reel.

### Changed
- Lead docs install with `npm`/CLI; keep `.mcpb` as secondary.
- OG image switched to compressed JPEG (827KB → 80KB) with dimension meta tags.
- Workflow runtime bumped to Node.js 24.
- Added missing `--space-7` token; replaced hardcoded values with tokens.

### Fixed
- Route `gh`/`git` content through tmpfiles to avoid shell interpretation.
- Map `RAVEN_KNOWLEDGE_PR` secret to `ANTHROPIC_API_KEY` env var.

## Earlier

Earlier versions predate this changelog file; see git history for details.

[1.4.0]: https://github.com/rhinocap/raven-mcp/releases/tag/v1.4.0
[1.3.6]: https://github.com/rhinocap/raven-mcp/releases/tag/v1.3.6
[1.3.5]: https://github.com/rhinocap/raven-mcp/releases/tag/v1.3.5
[1.3.3]: https://github.com/rhinocap/raven-mcp/releases/tag/v1.3.3
[1.3.2]: https://github.com/rhinocap/raven-mcp/releases/tag/v1.3.2
[1.3.1]: https://github.com/rhinocap/raven-mcp/releases/tag/v1.3.1
[1.3.0]: https://github.com/rhinocap/raven-mcp/releases/tag/v1.3.0
[1.2.0]: https://github.com/rhinocap/raven-mcp/releases/tag/v1.2.0
