#!/usr/bin/env node
/**
 * Read-only infrastructure & Plane 1 ontology drift checker.
 * Parses docs/infra/index.yaml, docs/infra/tools/*.yaml, and
 * docs/architecture/ontology/instances/monorepo-map.yaml via `yq`,
 * verifying config alignment, PII/secret guardrails, provenance freshness,
 * and transitive workspace/npm dependency boundaries.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_PATH = path.join(ROOT, 'docs', 'infra', 'index.yaml');
const MONOREPO_MAP_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'instances', 'monorepo-map.yaml');
const SCHEMA_JSON_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'generated', 'gurudevi.schema.json');

import { parse as parseYaml } from 'yaml';

function loadYamlAsJson(filePath) {
  try {
    const raw = execFileSync('yq', ['-o=json', filePath], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(raw);
  } catch {
    return parseYaml(fs.readFileSync(filePath, 'utf8'));
  }
}

const index = loadYamlAsJson(INDEX_PATH);
const tools = {};
const provenanceWarnings = [];
const nowMs = Date.now();
for (const relToolPath of index.toolFiles || []) {
  const abs = path.join(ROOT, relToolPath);
  const parsed = loadYamlAsJson(abs);
  tools[parsed.tool] = parsed;
  const verifiedAt = parsed.provenance?.verifiedAt;
  if (!verifiedAt) {
    provenanceWarnings.push(`WARN: ${relToolPath} missing provenance.verifiedAt`);
  } else {
    const ageDays = Math.floor((nowMs - Date.parse(verifiedAt)) / 86400000);
    if (ageDays > 90) {
      provenanceWarnings.push(`WARN: ${relToolPath} provenance is ${ageDays}d old (${verifiedAt})`);
    }
  }
}

const activeRef = tools.supabase.configuration.projectRef;
const retiredRefs = (tools.supabase.retired || []).map((r) => r.projectRef);

const failures = [];
const passes = [];

function check(label, ok, detail = '') {
  if (ok) {
    passes.push(`PASS: ${label}`);
  } else {
    failures.push(`FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

// 1. Check Supabase linked-project.json files
for (const relPath of tools.supabase.locations.linkedTempFiles || []) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) {
    check(`linkedTempFile ${relPath}`, false, 'file missing');
    continue;
  }
  const data = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
  check(`linkedTempFile ${relPath}`, data.ref === activeRef, `expected ${activeRef}, got ${data.ref}`);
}

// 2. Check render.yaml alignment
const renderYaml = loadYamlAsJson(path.join(ROOT, tools.render.locations.blueprint));
const renderSvc = renderYaml.services?.[0];
check(
  'render.yaml region & plan',
  renderSvc?.region === tools.render.configuration.region &&
    renderSvc?.plan === tools.render.configuration.plan,
  `got region=${renderSvc?.region}, plan=${renderSvc?.plan}`
);
check(
  'render.yaml autoDeploy=false',
  renderSvc?.autoDeploy === false,
  `got autoDeploy=${renderSvc?.autoDeploy}`
);

// 3. Check local .env files and code references for retired refs
const scanFiles = [
  ...(tools.doppler.locations.localEnvFiles || []),
  tools.cloudflare.locations.testSetup,
  tools.cloudflare.locations.geoHook,
].filter(Boolean);

for (const relPath of scanFiles) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) {
    check(`scanFile ${relPath}`, false, 'file missing');
    continue;
  }
  const content = fs.readFileSync(abs, 'utf8');
  const hitRetired = retiredRefs.find((r) => content.includes(r));
  check(
    `no retired ref in ${relPath}`,
    !hitRetired,
    hitRetired ? `found retired ref ${hitRetired}` : ''
  );
}

// 4. Check backup-db-schema.mjs uses --remote (not --linked)
const backupScriptRel = tools.supabase.locations.schemaBackupScript;
const backupScriptContent = fs.readFileSync(path.join(ROOT, backupScriptRel), 'utf8');
check(
  `${backupScriptRel} uses --remote`,
  backupScriptContent.includes("'--remote'") && !backupScriptContent.includes("'--linked'"),
  'still references --linked or missing --remote'
);

// 5. Security guard: ensure zero personal emails or plaintext secrets in docs/infra YAML files
const piiAndSecretPatterns = [
  { name: 'email address', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { name: 'supabase secret/token', regex: /(sb_secret_|sbp_|eyJhbGci)/ },
  { name: 'oauth/doppler/render token', regex: /(GOCSPX-|dp\.pt\.|rnd_)/ },
  { name: 'db credential URI', regex: /postgres(ql)?:\/\/[^:\s]+:[^@\s]+@/ },
];
for (const relYaml of ['docs/infra/index.yaml', ...(index.toolFiles || [])]) {
  const abs = path.join(ROOT, relYaml);
  const yamlText = fs.readFileSync(abs, 'utf8');
  const hit = piiAndSecretPatterns.find((p) => p.regex.test(yamlText));
  check(`no PII/secrets in ${relYaml}`, !hit, hit ? `matched ${hit.name}` : '');
}

// 6. Plane 1 LinkML Ontology presence & transitive runtime boundary checks
const schemaExists = fs.existsSync(SCHEMA_JSON_PATH);
check('LinkML generated schema exists', schemaExists, SCHEMA_JSON_PATH);
if (schemaExists) {
  const schemaJson = JSON.parse(fs.readFileSync(SCHEMA_JSON_PATH, 'utf8'));
  check(
    'LinkML schema defines SystemModel',
    Boolean(schemaJson.$defs?.SystemModel),
    'missing $defs.SystemModel'
  );
}

if (fs.existsSync(MONOREPO_MAP_PATH)) {
  const map = loadYamlAsJson(MONOREPO_MAP_PATH);
  const entities = [...(map.packages || []), ...(map.apps || [])];
  const pkgDepsById = new Map();
  for (const ent of entities) {
    const pkgPath = path.join(ROOT, ent.path, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      pkgDepsById.set(ent.id, Object.keys(pkg.dependencies || {}));
    }
  }
  const byId = new Map(entities.map((e) => [e.id, e]));
  for (const ent of entities) {
    const forbidden = ent.forbiddenNpmDeps || [];
    if (forbidden.length === 0) continue;
    // Transitive BFS over declared workspace dependsOn
    const visited = new Set();
    const queue = [ent.id];
    const violations = [];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (visited.has(cur)) continue;
      visited.add(cur);
      const deps = pkgDepsById.get(cur) || [];
      for (const f of forbidden) {
        if (deps.includes(f)) violations.push(`${cur} -> ${f}`);
      }
      for (const nxt of byId.get(cur)?.dependsOn || []) {
        queue.push(nxt);
      }
    }
    check(
      `ontology boundary: ${ent.id} free of [${forbidden.join(', ')}]`,
      violations.length === 0,
      violations.join('; ')
    );
  }
} else {
  check('monorepo-map.yaml exists', false, MONOREPO_MAP_PATH);
}

for (const line of passes) console.log(line);
for (const line of provenanceWarnings) console.warn(line);
for (const line of failures) console.error(line);

console.log(`\nSummary: ${passes.length} passed, ${failures.length} failed, ${provenanceWarnings.length} provenance warnings.`);
process.exit(failures.length > 0 ? 1 : 0);
