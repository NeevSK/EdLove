#!/usr/bin/env node
/**
 * Dynamic API Capability Map Generator
 * Reads the live repo substrate (catalog, conformance report, sanctuary-api files,
 * legacy packages/core/src/api files, and library method parity) and writes
 * reports/api-capability-map.json so visual maps stay grounded in real files.
 *
 * Usage:
 *   node scripts/build-api-map-data.mjs
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

function readJsonIfExists(relPath) {
  const full = join(repoRoot, relPath);
  if (!existsSync(full)) return null;
  return JSON.parse(readFileSync(full, 'utf8'));
}

function readTextIfExists(relPath) {
  const full = join(repoRoot, relPath);
  if (!existsSync(full)) return '';
  return readFileSync(full, 'utf8');
}

function scanSanctuaryModules() {
  const base = join(repoRoot, 'apps/sanctuary-api/src');
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('__'))
    .map((d) => {
      const dirPath = join(base, d.name);
      const files = readdirSync(dirPath, { withFileTypes: true })
        .filter((f) => f.isFile() && f.name.endsWith('.ts') && !f.name.endsWith('.test.ts') && !f.name.endsWith('.integration.ts'))
        .map((f) => f.name)
        .sort();
      const sameNameFile = files.includes(`${d.name}.ts`);
      return {
        folder: d.name,
        path: `apps/sanctuary-api/src/${d.name}`,
        files,
        followsSameNamePattern: sameNameFile,
      };
    })
    .sort((a, b) => a.folder.localeCompare(b.folder));
}

function scanLegacyCoreApi() {
  const base = join(repoRoot, 'packages/core/src/api');
  if (!existsSync(base)) return { total: 0, domains: [] };
  const files = readdirSync(base)
    .filter(
      (f) =>
        f.endsWith('.ts') &&
        !f.endsWith('.test.ts') &&
        !f.endsWith('.d.ts') &&
        !f.endsWith('.web.ts') &&
        !f.includes('.generated.') &&
        !f.includes('.schema.'),
    )
    .sort();

  const grouped = new Map();
  for (const f of files) {
    const stem = f
      .replace(/\.orpc\.contract\.ts$/, '')
      .replace(/\.contract\.ts$/, '')
      .replace(/\.ts$/, '');
    const key = stem.replace(/Commands$|Queries$|Client$|Patch$|Proxy$/, '');
    if (!grouped.has(key)) {
      grouped.set(key, { name: key, files: [], hasContract: false, hasImpl: false });
    }
    const entry = grouped.get(key);
    entry.files.push(`packages/core/src/api/${f}`);
    if (f.includes('.contract.')) entry.hasContract = true;
    else entry.hasImpl = true;
  }

  return {
    total: files.length,
    groups: [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function parseCatalogModules() {
  const text = readTextIfExists('apps/sanctuary-api/src/modules/catalog.ts');
  const platformModules = [];
  const platformMatch = text.match(/export const platformModules = \[([\s\S]*?)\] as const/);
  if (platformMatch) {
    for (const m of platformMatch[1].matchAll(/\{\s*name:\s*'([^']+)',\s*layer:\s*(\d+|null),\s*status:\s*'([^']+)'\s*\}/g)) {
      platformModules.push({
        name: m[1],
        layer: m[2] === 'null' ? null : Number(m[2]),
        status: m[3],
      });
    }
  }

  const channels = [];
  const channelsMatch = text.match(/export const channels = \[([\s\S]*?)\] as const/);
  if (channelsMatch) {
    for (const m of channelsMatch[1].matchAll(/\{\s*name:\s*'([^']+)',\s*status:\s*'([^']+)'\s*\}/g)) {
      channels.push({ name: m[1], status: m[2] });
    }
  }

  const domains = {};
  const domainsMatch = text.match(/const domains = \{([\s\S]*?)\} as const;/);
  if (domainsMatch) {
    for (const m of domainsMatch[1].matchAll(/(\w+):\s*\[([\s\S]*?)\],/g)) {
      const subs = [...m[2].matchAll(/'([^']+)'/g)].map((s) => s[1]);
      domains[m[1]] = subs;
    }
  }

  const admittedPairs = new Set();
  const statusBlock = text.match(/status:\s*([\s\S]*?)\?\s*\('admitted'/);
  if (statusBlock) {
    const expr = statusBlock[1];
    for (const m of expr.matchAll(/domain === '([^']+)' && subdomain === '([^']+)'/g)) {
      admittedPairs.add(`${m[1]}.${m[2]}`);
    }
    for (const m of expr.matchAll(/domain === '([^']+)' && \(([^)]+)\)/g)) {
      for (const s of m[2].matchAll(/subdomain === '([^']+)'/g)) {
        admittedPairs.add(`${m[1]}.${s[1]}`);
      }
    }
  }

  const domainModules = [];
  for (const [domain, subs] of Object.entries(domains)) {
    for (const sub of subs) {
      const fullName = `${domain}.${sub}`;
      domainModules.push({
        name: fullName,
        domain,
        subdomain: sub,
        status: admittedPairs.has(fullName) ? 'admitted' : 'skeleton',
      });
    }
  }

  return { platformModules, domainModules, channels };
}

function parseLibraryParityReport() {
  const md = readTextIfExists('reports/library-method-parity.md');
  if (!md) return null;
  const rows = [];
  for (const line of md.split('\n')) {
    if (!line.startsWith('| `')) continue;
    const parts = line.split('|').map((s) => s.trim());
    if (parts.length < 5) continue;
    rows.push({
      status: parts[1].replace(/`/g, ''),
      score: Number(parts[2]) || 0,
      oldSymbol: parts[3].replace(/`/g, ''),
      newSymbol: parts[4].replace(/`/g, ''),
    });
  }
  return rows;
}

const conformance = readJsonIfExists('reports/capability-conformance.json');
const sanctuaryModules = scanSanctuaryModules();
const legacyApi = scanLegacyCoreApi();
const catalog = parseCatalogModules();
const libraryParity = parseLibraryParityReport();

const v1Namespaces = ['identity', 'authority', 'ops.institutions', 'library.resources', 'library.collections'];

const payload = {
  generatedAt: new Date().toISOString(),
  summary: {
    platformTotal: catalog.platformModules.length,
    platformAdmitted: catalog.platformModules.filter((m) => m.status === 'admitted').length,
    domainTotal: catalog.domainModules.length,
    domainAdmitted: catalog.domainModules.filter((m) => m.status === 'admitted').length,
    channelsTotal: catalog.channels.length,
    channelsAdmitted: catalog.channels.filter((m) => m.status === 'admitted').length,
    v1Capabilities: conformance ? conformance.rows.length : 0,
    conformanceGaps: conformance ? conformance.counts : null,
    legacyCoreApiFiles: legacyApi.total,
    legacyCoreApiGroups: legacyApi.groups.length,
    v1Namespaces,
  },
  catalog,
  capabilities: conformance ? conformance.rows : [],
  sanctuaryModules,
  legacyApiGroups: legacyApi.groups.map((g) => {
    const lower = g.name.toLowerCase();
    const mappedV1 =
      lower === 'library'
        ? 'library.resources, library.collections (PARTIAL: 5/20)'
        : lower === 'school' || lower === 'institutions'
          ? 'ops.institutions (PARTIAL)'
          : lower === 'identity' || lower === 'auth' || lower === 'self'
            ? 'identity.* (ADMITTED)'
            : lower === 'authorization' || lower === 'permissionsnapshot'
              ? 'authority.refreshSnapshot (ADMITTED)'
              : null;
    return {
      ...g,
      v1Status: mappedV1 ? (mappedV1.includes('ADMITTED') ? 'admitted' : 'partial') : 'missing',
      v1Target: mappedV1 || 'NO v1 equivalent yet',
    };
  }),
  libraryParity: libraryParity || [],
};

function buildMermaid(data) {
  const s = data.summary;
  const lines = [
    'flowchart LR',
    '  subgraph V1["CANONICAL v1 (/api/v1)"]',
    `    C1["Clients (4/${s.v1Capabilities} called)"] --> K1["v1/contract.ts (${s.v1Capabilities} YES)"]`,
    `    K1 --> R1["core/router.ts (${s.v1Capabilities} WIRED)"]`,
    `    R1 --> M1["Admitted Modules (${s.platformAdmitted}/${s.platformTotal} platform · ${s.domainAdmitted}/${s.domainTotal} domain)"]`,
    '    M1 --> D1["core/dbPort.ts (0 G2 evidence)"]',
    '  end',
    '',
    '  subgraph LEGACY["FROZEN PRE-v1"]',
    '    C2["Web Library Screens (4)"] --> K2["orpcClient.library.*"]',
    `    K2 --> L2["packages/core/src/api/* (${s.legacyCoreApiFiles} files frozen)"]`,
    '  end',
  ];
  return `${lines.join('\n')}\n`;
}

function buildHtml(data) {
  const safeJson = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sanctuary API Capability Map</title>
  <style>
    :root { --bg: #0b0d12; --card: #121620; --border: #242b3b; --fg: #e6e9f0; --muted: #93a0b8; --ok: #22c55e; --warn: #f59e0b; --no: #ef4444; --accent: #60a5fa; }
    @media (prefers-color-scheme: light) { :root { --bg: #f6f8fb; --card: #ffffff; --border: #d8e0ec; --fg: #0f172a; --muted: #526079; --ok: #15803d; --warn: #b45309; --no: #b91c1c; --accent: #2563eb; } }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--fg); font-size: 13px; padding: 20px; }
    .wrap { max-width: 1200px; margin: 0 auto; display: grid; gap: 16px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px; }
    .muted { color: var(--muted); font-size: 12px; }
    .big { font-size: 20px; font-weight: 700; margin: 4px 0; }
    button, input, select { background: var(--card); color: var(--fg); border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 12px; }
    button { cursor: pointer; }
    button.active { background: var(--accent); color: #fff; border-color: var(--accent); }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .mono { font-family: ui-monospace, SFMono-Regular, monospace; }
    .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; border: 1px solid var(--border); }
    .ok { color: var(--ok); border-color: var(--ok); }
    .warn { color: var(--warn); border-color: var(--warn); }
    .no { color: var(--no); border-color: var(--no); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(185px, 1fr)); gap: 8px; }
    .tile { border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; font-size: 12px; display: flex; justify-content: space-between; gap: 6px; }
    .tile.admitted { border-color: var(--ok); }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="row">
      <div>
        <h1 style="margin:0;font-size:18px;">Sanctuary API Capability Map</h1>
        <div id="meta" class="muted"></div>
      </div>
      <div class="row">
        <label class="card" style="padding:6px 10px;cursor:pointer;font-size:12px;">
          Load live JSON <input id="file" type="file" accept=".json" style="display:none" />
        </label>
      </div>
    </div>
    <div id="kpis" class="kpis"></div>
    <div class="row">
      <div id="tabs" class="row">
        <button data-tab="capabilities" class="active">v1 Capabilities</button>
        <button data-tab="compare">Library: Old vs v1</button>
        <button data-tab="catalog">Full Catalog</button>
        <button data-tab="legacy">Legacy Groups</button>
        <button data-tab="folders">Folder Pattern</button>
      </div>
      <div class="row">
        <input id="q" type="search" placeholder="Filter module, method, file..." />
        <select id="st">
          <option value="all">All</option>
          <option value="yes">YES / Admitted</option>
          <option value="partial">Partial / Draft</option>
          <option value="no">NO / Missing</option>
        </select>
      </div>
    </div>
    <div id="view" class="card" style="overflow-x:auto;"></div>
  </div>
<script>
let DATA = ${safeJson};
let TAB = 'capabilities', Q = '', ST = 'all';
const badge = (t, c) => '<span class="badge ' + c + '">' + t + '</span>';
const ok = (text, kind) => (!Q || text.toLowerCase().includes(Q)) && (ST === 'all' || ST === kind);
function render() {
  const s = DATA.summary;
  document.getElementById('meta').textContent = 'Generated ' + DATA.generatedAt + ' · Regenerate: pnpm audit:api-map';
  const callers = (DATA.capabilities || []).filter(c => (c.practice?.consumers?.length || 0) > 0).length;
  document.getElementById('kpis').innerHTML = [
    ['Platform', s.platformAdmitted + ' / ' + s.platformTotal, (s.platformTotal - s.platformAdmitted) + ' skeleton (NO)'],
    ['Domains', s.domainAdmitted + ' / ' + s.domainTotal, (s.domainTotal - s.domainAdmitted) + ' skeleton (NO)'],
    ['Channels', s.channelsAdmitted + ' / ' + s.channelsTotal, 'only app admitted'],
    ['v1 Capabilities', s.v1Capabilities, callers + ' called · 0 G2'],
    ['Legacy Core API', s.legacyCoreApiFiles + ' files', s.legacyCoreApiGroups + ' groups']
  ].map(([l,v,n]) => '<div class="card"><div class="muted">' + l + '</div><div class="big">' + v + '</div><div class="muted">' + n + '</div></div>').join('');
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === TAB));
  const v = document.getElementById('view');
  if (TAB === 'capabilities') {
    const rows = (DATA.capabilities || []).filter(c => ok(c.capability + ' ' + c.module + ' ' + (c.gaps || []).join(' '), (c.practice?.consumers?.length || 0) ? (c.intent?.cardStatus === 'draft' ? 'partial' : 'yes') : 'no'));
    v.innerHTML = '<table><thead><tr><th>Capability</th><th>Kind</th><th>Card</th><th>Contract</th><th>Handler</th><th>G2</th><th>Callers</th><th>Gaps</th></tr></thead><tbody>' +
      rows.map(r => {
        const n = r.practice?.consumers?.length || 0;
        return '<tr><td class="mono">' + r.capability + '</td><td>' + r.kind + '</td><td>' + badge(r.intent?.cardStatus || 'no', r.intent?.cardStatus === 'admitted' ? 'ok' : 'warn') + '</td><td>' + (r.symbol?.contract ? badge('YES','ok') : badge('NO','no')) + '</td><td>' + (r.code?.handler ? badge('YES','ok') : badge('NO','no')) + '</td><td>' + badge('NO','no') + '</td><td>' + (n ? badge(n + ' YES','ok') : badge('0 NO','no')) + '</td><td class="mono muted">' + ((r.gaps||[]).join(', ') || '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
  } else if (TAB === 'compare') {
    const rows = (DATA.libraryParity || []).filter(r => ok(r.oldSymbol + ' ' + r.newSymbol + ' ' + r.status, r.status === 'MISSING' ? 'no' : r.status === 'EXACT' ? 'ok' : 'partial'));
    v.innerHTML = '<table><thead><tr><th>Status</th><th>Old Symbol</th><th>New v1 Symbol</th><th>Score</th></tr></thead><tbody>' +
      rows.map(r => '<tr><td>' + badge(r.status === 'MISSING' ? 'NO / MISSING' : r.status, r.status === 'MISSING' ? 'no' : r.status === 'EXACT' ? 'ok' : 'warn') + '</td><td class="mono">' + r.oldSymbol + '</td><td class="mono">' + r.newSymbol + '</td><td class="mono">' + r.score + '</td></tr>').join('') + '</tbody></table>';
  } else if (TAB === 'catalog') {
    const sec = (t, items) => {
      const f = items.filter(i => ok(i.name, i.status === 'admitted' ? 'yes' : 'no'));
      if (!f.length) return '';
      return '<h3 style="margin:12px 0 8px;">' + t + '</h3><div class="grid">' + f.map(i => '<div class="tile ' + i.status + '"><span class="mono">' + i.name + '</span><span>' + (i.status === 'admitted' ? 'YES' : 'NO') + '</span></div>').join('') + '</div>';
    };
    v.innerHTML = sec('Platform Modules', DATA.catalog.platformModules) + sec('Domain Modules', DATA.catalog.domainModules) + sec('Channels', DATA.catalog.channels);
  } else if (TAB === 'legacy') {
    const rows = (DATA.legacyApiGroups || []).filter(g => ok(g.name + ' ' + g.v1Target + ' ' + g.files.join(' '), g.v1Status === 'admitted' ? 'yes' : g.v1Status === 'partial' ? 'partial' : 'no'));
    v.innerHTML = '<table><thead><tr><th>Legacy Group</th><th>Files</th><th>v1 Status</th><th>v1 Target</th></tr></thead><tbody>' +
      rows.map(g => '<tr><td class="mono">' + g.name + '</td><td>' + g.files.length + '</td><td>' + badge(g.v1Status.toUpperCase(), g.v1Status === 'admitted' ? 'ok' : g.v1Status === 'partial' ? 'warn' : 'no') + '</td><td class="mono muted">' + g.v1Target + '</td></tr>').join('') + '</tbody></table>';
  } else {
    const mods = (DATA.sanctuaryModules || []).filter(m => ok(m.folder + ' ' + m.files.join(' '), m.followsSameNamePattern ? 'yes' : 'partial'));
    v.innerHTML = '<p class="muted" style="margin-top:0;">Every feature module in apps/sanctuary-api/src/ uses &lt;module&gt;/&lt;module&gt;.ts:</p><div class="grid">' +
      mods.map(m => '<div class="tile ' + (m.followsSameNamePattern ? 'admitted' : '') + '" style="flex-direction:column;"><div class="row"><strong>' + m.folder + '/</strong>' + (m.followsSameNamePattern ? badge(m.folder + '.ts','ok') : badge('helper','')) + '</div><div class="mono muted">' + m.files.join('<br/>') + '</div></div>').join('') + '</div>';
  }
}
document.getElementById('tabs').onclick = e => { if (e.target.dataset.tab) { TAB = e.target.dataset.tab; render(); } };
document.getElementById('q').oninput = e => { Q = e.target.value.trim().toLowerCase(); render(); };
document.getElementById('st').onchange = e => { ST = e.target.value; render(); };
document.getElementById('file').onchange = async e => { const f = e.target.files?.[0]; if (!f) return; DATA = JSON.parse(await f.text()); render(); };
render();
</script>
</body>
</html>
`;
}

mkdirSync(join(repoRoot, 'reports'), { recursive: true });
const outJson = join(repoRoot, 'reports/api-capability-map.json');
const outMmd = join(repoRoot, 'reports/api-capability-map.mmd');
const outHtml = join(repoRoot, 'reports/api-capability-map.html');
writeFileSync(outJson, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
writeFileSync(outMmd, buildMermaid(payload), 'utf8');
writeFileSync(outHtml, buildHtml(payload), 'utf8');
console.log(`Wrote ${outJson}`);
console.log(`Wrote ${outMmd}`);
console.log(`Wrote ${outHtml}`);
console.log(JSON.stringify(payload.summary, null, 2));
