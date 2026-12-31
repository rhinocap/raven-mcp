// Every input of every registered tool is listed here: with the rule that applies
// to it, or as something that is not a path, folder, address or image file. A new
// tool or input fails this test until somebody has decided which it is.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.RAVEN_NO_USAGE_LOG = '1';
process.env.RAVEN_NO_UPDATE_CHECK = '1';
process.env.RAVEN_NO_DAILY_DIGEST = '1';

const RULES = {
  'read_design_md path': 'inside an allowed folder',
  'review_diff project': 'project name, or a path inside an allowed folder',
  'polish_diff project': 'project name, or a path inside an allowed folder',
  'init_design_md path': 'inside an allowed folder',
  'init_design_md from': 'blank, a stored system id, or a starter name fetched from one fixed site; opens no path or address of the caller\'s',
  'update_design_md path': 'inside an allowed folder',
  'start_grab_session path': 'inside an allowed folder; the session stays on the checked file',
  'start_grab_session proxy_target': 'web address (http or https) only',
  'capture_reference url': 'web address stored with the record, never opened',
  'map_reference_to_tokens design_file_path': 'inside an allowed folder',
  'audit_page url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'score_page url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'audit_asset_integrity image_paths[]': 'inside an allowed folder',
  'audit_device_frame clips[].first_frame': 'inside an allowed folder',
  'audit_device_frame clips[].last_frame': 'inside an allowed folder',
  'audit_device_frame edge_frames[].frame': 'inside an allowed folder',
  'audit_contract file_paths[]': 'inside an allowed folder',
  'audit_api_contract endpoint_url': 'HTTP request only (fetch refuses file:)',
  'audit_api_contract queries[].path': 'appended to endpoint_url, HTTP only',
  'audit_responsive_visibility url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'audit_contrast url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'audit_url url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'audit_typography url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'audit_tap_targets url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'audit_video_playback url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'register_creative_asset uri': 'stored as text; looked for only inside an allowed folder',
  'decision_import repo_path': 'inside an allowed folder, git directory included; a linked worktree also reads the main repository\'s git directory when that points back',
  'decision_import doc_globs[]': 'pattern matched against files under repo_path',
  'bind_taste_surface references[].url': '.png inside an allowed folder, or web address',
  'generate_taste_portrait output_dir': 'write: an allowed folder, or a folder of Raven\'s own',
  'generate_mood_board image_paths[]': 'inside an allowed folder',
  'generate_mood_board output_dir': 'write: an allowed folder, or a folder of Raven\'s own',
  'create_motion_playground timeline.fonts.*.path': 'an allowed folder, Raven\'s font folder or a system font folder',
  'create_motion_playground output_path': 'write: an allowed folder, or a folder of Raven\'s own',
  'open_motion_playground html_path': 'Raven\'s own folders or an allowed folder, also on reload',
  'suggest_motion url': 'web address (http or https) only',
  'audit_taste url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'talon_scan url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'design_gauntlet subject_url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'design_gauntlet reference_url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'configure_design_system_source project_dir': 'inside an allowed folder',
  'configure_design_system_source design_file_path': 'stored; checked when inventory or diff reads it',
  'inventory_design_system project_dir': 'inside an allowed folder',
  'inventory_design_system design_file_path': 'inside an allowed folder',
  'diff_design_system project_dir': 'inside an allowed folder',
  'diff_design_system design_file_path': 'inside an allowed folder',
  'audit url': 'page: web, data or a local file in an allowed folder, with everything it loads',
  'audit project': 'handed to the sub-audit; taste project name or DESIGN.md lookup as above',
};

// Text, names, ids, colors, selectors, inline HTML or JSON, and inline base64 images.
const NOT_PATH = {
  get_principles: ['context', 'category'],
  get_pattern: ['type'],
  get_business_strategy: ['type'],
  evaluate_design: ['description', 'before_screenshot', 'after_screenshot', 'goals[]', 'context'],
  search_knowledge: ['query'],
  get_checklist: ['type'],
  list_design_systems: ['category', 'search'],
  get_design_system: ['id', 'group'],
  review_diff: ['diff', 'design_md', 'fail_on[]'],
  polish_diff: ['diff', 'design_md'],
  update_design_md: ['set.group', 'set.name', 'set.value', 'rename.group', 'rename.from', 'rename.name', 'rename.to', 'rename.new_name', 'remove.group', 'remove.name', 'remove.path'],
  start_grab_session: ['profile', 'project'],
  capture_reference: ['selector', 'styles.*', 'tags[]', 'taxonomy[]', 'app', 'html', 'state_styles.*.*', 'state_styles.*.declarations[].property', 'state_styles.*.declarations[].value', 'stateStyles{ref}', 'note'],
  search_references: ['query', 'host', 'tags[]'],
  forget_references: ['ref_id', 'host', 'expected_ref_ids[]'],
  map_reference_to_tokens: ['ref_id', 'captured.*', 'tokens[]', 'properties[]'],
  stop_grab_session: ['.*'],
  get_page_template: ['page'],
  set_template_slot: ['page', 'template_id', 'slots[].slotId', 'slots[].selector'],
  list_templates: ['.*'],
  get_grab_layers: ['page'],
  move_grab_layer: ['page', 'parentSelector', 'fromParentSelector', 'toParentSelector', 'orderedSelectors[]', 'baselineOrder[]', 'toBaselineOrder[]', 'measuredRects[].selector', 'domSnapshotHash', 'toDomSnapshotHash', 'fromSelector', 'role'],
  get_grab_operation: ['operation_id'],
  compose_system: ['compositions[].system', 'compositions[].group'],
  audit_page: ['html', 'interactions[].selector'],
  score_page: ['html'],
  audit_device_frame: ['frames[].selector', 'clips[].label', 'edge_frames[].label'],
  audit_contract: ['contract_spec.tokens[]', 'contract_spec.fields[]', 'contract_spec.schemaVersionPattern'],
  audit_api_contract: ['queries[].name', 'queries[].headers.*', 'queries[].body', 'queries[].expect.contains[]', 'queries[].expect.equals.*', 'expected_shape_schema.required[]'],
  audit_parity: ['ios.elements[].label', 'ios.elements[].id', 'ios.elements[].role', 'android.elements[].label', 'android.elements[].id', 'android.elements[].role', 'checklist[].name', 'checklist[].a', 'checklist[].b'],
  audit_ios_a11y: ['elements[].label', 'elements[].value', 'elements[].hint', 'elements[].traits[]', 'elements[].role', 'elements[].fgColor', 'elements[].bgColor'],
  audit_contrast: ['dom_snapshot[].selector', 'dom_snapshot[].color', 'dom_snapshot[].bgColor', 'dom_snapshot[].text', 'screenshot'],
  suggest_contrast_fix: ['pairs[].selector', 'pairs[].fg', 'pairs[].bg'],
  audit_url: ['viewports[].label', 'interactions[].selector'],
  audit_content: ['items[].id', 'items[].text', 'system', 'goals[]'],
  audit_typography: ['nodes[].selector', 'nodes[].tag', 'nodes[].text'],
  audit_tap_targets: ['elements[].selector', 'elements[].role', 'elements[].text'],
  get_brand_system: ['company'],
  generate_design_system: ['name', 'base_system', 'brand_color'],
  audit_layout: ['elements[].selector', 'elements[].computed.padding', 'elements[].computed.margin', 'elements[].computed.gap', 'elements[].computed.fontSize', 'elements[].computed.color', 'elements[].computed.background'],
  audit_swiftui: ['source', 'source[]', 'accent_color_contents', 'project', 'profile'],
  audit_screen: ['project', 'profile', 'elements[].label', 'elements[].role', 'elements[].fgColor', 'elements[].bgColor', 'screenshot'],
  audit_ios_screen: ['project', 'profile', 'elements[].label', 'elements[].role', 'elements[].fgColor', 'elements[].bgColor', 'screenshot'],
  audit_ios_privacy: ['info_plist', 'app_json', 'privacy_md', 'entitlements', 'source'],
  audit_rn: ['source', 'source[]', 'project', 'profile'],
  list_content_systems: ['category', 'search'],
  get_content_system: ['id'],
  get_content_principles: ['context'],
  get_research_method: ['search'],
  get_metrics_framework: ['id', 'search'],
  get_service_standard: ['.*'],
  generate_service_blueprint: ['service_name', 'subtitle', 'actors.a.label', 'actors.b.label', 'current[].label', 'current[].user_action', 'current[].frontstage', 'current[].backstage', 'current[].support', 'current[].evidence', 'current[].pain_point', 'current[].delight', 'current[].actor_b.action', 'current[].actor_b.frontstage', 'current[].actor_b.evidence', 'ideal[].label', 'ideal[].user_action', 'ideal[].frontstage', 'ideal[].backstage', 'ideal[].support', 'ideal[].evidence', 'ideal[].pain_point', 'ideal[].delight', 'ideal[].actor_b.action', 'ideal[].actor_b.frontstage', 'ideal[].actor_b.evidence'],
  get_brand_principles: ['topic'],
  get_brand_trends: ['.*'],
  list_creative_models: ['capability'],
  list_creative_presets: ['search'],
  create_brand_profile: ['name', 'id', 'description', 'colors[]', 'fonts[]', 'tone', 'audience', 'product', 'constraints[]', 'asset_ids[]'],
  get_brand_profile: ['id'],
  list_brand_profiles: ['.*'],
  register_creative_asset: ['name', 'description', 'tags[]', 'metadata.*'],
  create_character_profile: ['name', 'reference_asset_ids[]', 'id', 'description', 'consistency_notes', 'provider_training_id', 'metadata.*'],
  create_generation_job: ['prompt', 'objective', 'model', 'provider', 'preset', 'brand_profile_id', 'character_profile_id', 'reference_asset_ids[]', 'aspect_ratio', 'channel'],
  get_generation_job: ['id'],
  list_generation_jobs: ['status'],
  plan_creative_campaign: ['campaign_name', 'product_or_offer', 'audience', 'channels[]', 'brand_profile_id', 'source_asset_ids[]', 'formats[]'],
  score_creative: ['creative_text', 'channel', 'brand_profile_id', 'audience'],
  audit_consistency: ['pages[].name', 'pages[].html', 'hero_token'],
  raven_register: ['email', 'name'],
  audit_video_playback: ['dom_snapshot[].selector'],
  decision_add: ['statement', 'rationale', 'scope', 'component_ref', 'alternatives_rejected[]', 'author'],
  decision_evidence: ['decision_id', 'source_ref', 'result_summary', 'confounds[]'],
  decision_draft: ['statement', 'scope', 'component_ref', 'alternatives_rejected[]'],
  decision_commit: ['id', 'rationale'],
  decision_supersede: ['old_id', 'new_id'],
  decision_contest: ['id', 'reason', 'evidence_ref'],
  decision_scope: ['id_a', 'id_b', 'scope_a', 'scope_b'],
  decision_history: ['id'],
  decision_get: ['id'],
  gap_scan: ['use_cases[]', 'reference_systems[]'],
  ingest_transcript: ['text', 'source_meta.ref', 'source_meta.kind'],
  ingest_transcript_results: ['source_id', 'extraction_json'],
  create_taste_profile: ['name', 'rules[].rule_id', 'rules[].clause_text', 'rules[].category', 'rules[].negative_prompt', 'rules[].delegate_to', 'rules[].scope', 'corpus[].artifact', 'corpus[].violated_rule', 'corpus[].wrong', 'corpus[].right', 'markdown'],
  get_taste_profile: ['name'],
  get_taste_interview: ['profile', 'project'],
  bind_taste_surface: ['profile', 'project', 'surface', 'hosts[]', 'overrides[].rule_id', 'voice_note', 'design_notes.*', 'references[].liked', 'uncalibrated_ack'],
  record_taste_decision: ['profile', 'project', 'dimension', 'decision', 'rejected[]', 'why'],
  list_taste_decisions: ['profile', 'project', 'dimension'],
  generate_taste_portrait: ['profile', 'project'],
  generate_mood_board: ['profile', 'project'],
  create_motion_playground: ['fragment', 'title', 'overrides.controls.*.label', 'overrides.controls.*.default', 'overrides.groups.*', 'profile', 'project',
    // Every other string field of the timeline schema: ids, names, text, colors and parameter names.
    'timeline.id',
    'timeline.title',
    'timeline.concept',
    'timeline.stage.background',
    'timeline.stage.background.param',
    'timeline.stage.artworkPosition[].param',
    'timeline.stage.fragmentPosition[].param',
    'timeline.trigger.target',
    'timeline.restPhase',
    'timeline.targets.*.text',
    'timeline.targets.*.font',
    'timeline.targets.*.size.param',
    'timeline.targets.*.position[].param',
    'timeline.targets.*.anchor[].param',
    'timeline.targets.*.origin[].param',
    'timeline.targets.*.color',
    'timeline.targets.*.color.param',
    'timeline.targets.*.lang',
    'timeline.targets.*.lineHeight.param',
    'timeline.targets.*.id',
    'timeline.targets.*.label',
    'timeline.phases[].id',
    'timeline.phases[].label',
    'timeline.phases[].duration.param',
    'timeline.tracks[].target',
    'timeline.tracks[].phase',
    'timeline.tracks[].from',
    'timeline.tracks[].from.top.param',
    'timeline.tracks[].from.right.param',
    'timeline.tracks[].from.bottom.param',
    'timeline.tracks[].from.left.param',
    'timeline.tracks[].from.param',
    'timeline.tracks[].to',
    'timeline.tracks[].to.top.param',
    'timeline.tracks[].to.right.param',
    'timeline.tracks[].to.bottom.param',
    'timeline.tracks[].to.left.param',
    'timeline.tracks[].to.param',
    'timeline.tracks[].duration.param',
    'timeline.tracks[].delay.param',
    'timeline.tracks[].easing.spring.duration.param',
    'timeline.tracks[].easing.spring.bounce.param',
    'timeline.tracks[].easing.param',
    'timeline.tracks[].stagger.each.param',
    'timeline.groups[].id',
    'timeline.groups[].label',
    'timeline.params[].id',
    'timeline.params[].label',
    'timeline.params[].group',
    'timeline.params[].help',
    'timeline.params[].default',
    'timeline.params[].swatches[]',
    'timeline.params[].options[].value',
    'timeline.params[].options[].label',
    'timeline.params[].stops[].label',
    'timeline.presets[].id',
    'timeline.presets[].label',
    'timeline.constraints[].a',
    'timeline.constraints[].b',
    'timeline.constraints[].why',
    'timeline.styles.*.font',
    'timeline.styles.*.color',
    'timeline.styles.*.background',
    'timeline.styles.*.borderColor'],
  suggest_motion: ['profile', 'project', 'selector'],
  list_taste_profiles: ['.*'],
  label_finding: ['profile', 'artifact', 'violated_rule', 'wrong', 'right'],
  audit_taste: ['profile', 'html', 'text', 'source_text', 'surface', 'project'],
  talon_scan: ['html', 'elements[].selector', 'elements[].computed.padding', 'elements[].computed.margin', 'elements[].computed.gap', 'elements[].computed.fontSize', 'elements[].computed.color', 'elements[].computed.background', 'surface', 'project', 'profile'],
  talon_rules: ['.*'],
  configure_design_system_source: ['aliases.*'],
  audit: ['html', 'nodes', 'source', 'screenshot', 'diff', 'intent', 'profile'],
};

// Fixed choices (enum or const strings).
const CHOICES = {
    "get_d4d_framework": ["stage"],
    "get_principles": ["platform", "format"],
    "get_pattern": ["platform", "goal"],
    "get_business_strategy": ["stage"],
    "search_knowledge": ["layer"],
    "get_checklist": ["platform"],
    "get_design_system": ["format"],
    "start_grab_session": ["role"],
    "capture_reference": ["owner"],
    "search_references": ["owner"],
    "set_template_slot": ["slots[].role"],
    "move_grab_layer": ["operation"],
    "get_grab_operation": ["mark"],
    "compose_system": ["format"],
    "audit_page": ["interactions[].event"],
    "audit_device_frame": ["frames[].objectFit"],
    "audit_contract": ["contract_spec.mode"],
    "audit_api_contract": ["queries[].method", "expected_shape_schema.types.*"],
    "audit_parity": ["checklist[].relation"],
    "suggest_contrast_fix": ["pairs[].status", "level"],
    "audit_url": ["themes[]", "interactions[].event"],
    "audit_content": ["items[].type"],
    "get_brand_system": ["format", "mode"],
    "generate_design_system": ["style", "format"],
    "audit_screen": ["platform"],
    "audit_rn": ["color_scheme"],
    "get_content_system": ["section"],
    "get_content_principles": ["format"],
    "get_content_pattern": ["type"],
    "get_research_method": ["category"],
    "get_service_pattern": ["type"],
    "get_brand_principles": ["format"],
    "list_creative_models": ["media_type"],
    "list_creative_presets": ["media_type"],
    "register_creative_asset": ["type"],
    "create_generation_job": ["media_type", "quality"],
    "list_generation_jobs": ["media_type"],
    "plan_creative_campaign": ["goal"],
    "decision_evidence": ["type"],
    "decision_list": ["status"],
    "create_taste_profile": ["template", "rules[].severity_default", "rules[].owner", "corpus[].verdict", "corpus[].severity"],
    "get_taste_interview": ["mode", "depth"],
    "bind_taste_surface": ["overrides[].severity"],
    "record_taste_decision": ["source"],
    "generate_mood_board": ["mode"],
    "create_motion_playground": ["motif", "timeline.trigger", "timeline.trigger.on", "timeline.trigger.leave", "timeline.targets.*.kind", "timeline.targets.*.role", "timeline.targets.*.split", "timeline.targets.*.align", "timeline.phases[].duration", "timeline.tracks[].property", "timeline.tracks[].duration", "timeline.tracks[].easing", "timeline.tracks[].stagger.order", "timeline.params[].type", "timeline.params[].role", "timeline.params[].unit", "timeline.params[].scale", "timeline.params[].widget", "timeline.params[].action", "timeline.params[].kinds[]", "timeline.params[].default.kind", "timeline.params[].stops[].value.kind", "timeline.constraints[].op", "timeline.styles.*.display", "timeline.styles.*.flexDirection", "timeline.styles.*.flexWrap", "timeline.styles.*.alignItems", "timeline.styles.*.justifyContent", "timeline.styles.*.textAlign", "timeline.styles.*.overflow", "timeline.styles.*.whiteSpace"],
    "suggest_motion": ["viewport", "trigger"],
    "label_finding": ["verdict", "severity"],
    "audit_taste": ["document_kind"],
    "design_gauntlet": ["color_scheme"],
    "configure_design_system_source": ["source_kind", "platform"],
    "diff_design_system": ["baseline", "platform"],
    "list_design_system_components": ["baseline"],
    "audit": ["surface"]
};

let tools;
let client;
let server;

before(async () => {
  const { buildServer } = await import('../dist/index.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  server = buildServer({});
  client = new Client({ name: 'path-inventory', version: '1.0.0' }, { capabilities: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  tools = (await client.listTools()).tools;
});

after(async () => {
  await client.close();
  await server.close();
});

// Every string input, and every object or value the schema leaves open.
function leaves(node, at, out) {
  if (!node || typeof node !== 'object' || node.$ref) return out.add(at + (node && node.$ref ? '{ref}' : ''));
  const union = node.anyOf || node.oneOf || node.allOf;
  if (union) { union.forEach((branch) => leaves(branch, at, out)); return out; }
  const types = [].concat(node.type || []);
  const fixed = [].concat(node.enum || [], node.const === undefined ? [] : [node.const]);
  if (fixed.length) { if (fixed.some((value) => typeof value === 'string')) out.add(at); return out; }
  if (types.includes('object') || node.properties) {
    const properties = Object.entries(node.properties || {});
    properties.forEach(([key, child]) => leaves(child, at ? at + '.' + key : key, out));
    if (node.additionalProperties && typeof node.additionalProperties === 'object') leaves(node.additionalProperties, at + '.*', out);
    else if (!properties.length && node.additionalProperties !== false) out.add(at + '.*');
    return out;
  }
  if (types.includes('array')) { [].concat(node.items || {}).forEach((item) => leaves(item, at + '[]', out)); return out; }
  if (types.includes('string') || !types.length) out.add(at);
  return out;
}

// The tool schema leaves create_motion_playground.timeline open; its own schema does not.
function timelinePaths(schema, at, out) {
  // A ref may point into a sibling schema file (playground.schema.json#/...).
  const sibling = (file) => JSON.parse(readFileSync(new URL('../src/data/motion/timeline/schemas/' + file, import.meta.url), 'utf8'));
  const walk = (node, where, seen, doc) => {
    if (!node || typeof node !== 'object') return;
    if (node.$ref) {
      const [file, pointer] = node.$ref.split('#');
      const target = file ? sibling(file) : doc;
      const key = (file || doc.$id || '') + '#' + pointer;
      const found = pointer.split('/').slice(1).reduce((part, name) => part[name], target);
      assert.ok(found, 'unresolved ' + node.$ref);
      if (!seen.has(key)) walk(found, where, new Set(seen).add(key), target);
    }
    const fixed = [].concat(node.enum || [], node.const === undefined ? [] : [node.const]);
    if ([].concat(node.type || []).includes('string') || fixed.some((value) => typeof value === 'string')) out.add(where);
    for (const [name, value] of Object.entries(node.properties || {})) walk(value, where + '.' + name, seen, doc);
    for (const value of Object.values(node.patternProperties || {})) walk(value, where + '.*', seen, doc);
    if (typeof node.additionalProperties === 'object') walk(node.additionalProperties, where + '.*', seen, doc);
    if (node.items) [].concat(node.items).forEach((item) => walk(item, where + '[]', seen, doc));
    for (const key of ['anyOf', 'oneOf', 'allOf']) (node[key] || []).forEach((branch) => walk(branch, where, seen, doc));
    for (const key of ['if', 'then', 'else']) walk(node[key], where, seen, doc);
  };
  walk(schema, at, new Set(), schema);
  return out;
}

function allInputs() {
  const found = new Set();
  for (const tool of tools) {
    for (const leaf of leaves(tool.inputSchema, '', new Set())) {
      if (tool.name === 'create_motion_playground' && leaf === 'timeline.*') {
        const schema = JSON.parse(readFileSync(new URL('../src/data/motion/timeline/schemas/timeline.schema.json', import.meta.url), 'utf8'));
        for (const inner of timelinePaths(schema, 'timeline', new Set())) found.add(tool.name + ' ' + inner);
      } else {
        found.add(tool.name + ' ' + leaf);
      }
    }
  }
  return found;
}

const listed = () => new Set(Object.keys(RULES).concat(Object.entries(NOT_PATH).concat(Object.entries(CHOICES)).flatMap(([tool, names]) => names.map((leaf) => tool + ' ' + leaf))));

test('every input of every tool has a stated rule', () => {
  const known = listed();
  assert.deepEqual([...allInputs()].filter((input) => !known.has(input)), [], 'add each to RULES (it is a path or address) or NOT_PATH, after checking it goes through src/safe-files.ts');
});

test('the list names no input that is gone', () => {
  const found = allInputs();
  assert.deepEqual([...listed()].filter((input) => !found.has(input)), []);
});

test('every string field of the timeline schema is found, under oneOf and anyOf too', () => {
  const schema = {
    type: 'object',
    properties: {
      backdrop: { type: 'object', properties: { asset: { type: 'string' } } },
      glyph_source: { oneOf: [{ type: 'string' }, { type: 'null' }] },
      layers: { type: 'array', items: { anyOf: [{ $ref: '#/$defs/layer' }] } }
    },
    $defs: { layer: { type: 'object', properties: { where: { type: ['string', 'null'] }, mode: { type: 'string', enum: ['a'] }, kind: { const: 'b' } } } }
  };
  assert.deepEqual([...timelinePaths(schema, 'timeline', new Set())].sort(), ['timeline.backdrop.asset', 'timeline.glyph_source', 'timeline.layers[].kind', 'timeline.layers[].mode', 'timeline.layers[].where']);
});
