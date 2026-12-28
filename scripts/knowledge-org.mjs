#!/usr/bin/env node
/**
 * scripts/knowledge-org.mjs
 *
 * Pure Knowledge Organization CLI operating directly over downloaded upstream standards
 * (/data/knowledge-standards/) and the LinkML-validated overlay
 * (docs/architecture/ontology/instances/knowledge-org-spine.yaml).
 *
 * Strictly pure Knowledge Organization — zero Education/Curriculum and zero System Dynamics.
 *
 * Usage:
 *   node scripts/knowledge-org.mjs stats [--json]
 *   node scripts/knowledge-org.mjs search <term> [--json]
 *   node scripts/knowledge-org.mjs phenomenon <phenom-id> [--json]
 *   node scripts/knowledge-org.mjs compare <idA> <idB> [--json]
 *   node scripts/knowledge-org.mjs laminated [phenom-or-tradition-id] [--json]
 *   node scripts/knowledge-org.mjs missingness [--json]
 *   node scripts/knowledge-org.mjs discrepancies [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data', 'knowledge-standards');
const VAULT_DB_PATH = path.join(DATA_DIR, 'knowledge-index.sqlite');
const SPINE_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'instances', 'knowledge-org-spine.yaml');
const MANIFEST_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'external', 'knowledge-standards-manifest.json');
const AUDIT_PATH = path.join(ROOT, 'reports', 'knowledge-standards-audit.json');

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const positional = args.filter((a) => !a.startsWith('--'));
const [cmd = 'stats', arg1, arg2] = positional;

function loadYaml(filePath) {
  const raw = execFileSync('yq', ['-o=json', filePath], { cwd: ROOT, encoding: 'utf8' });
  return JSON.parse(raw);
}

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function parseSkosTurtleConcepts(ttlPath) {
  const raw = fs.readFileSync(ttlPath, 'utf8');
  const results = new Map();
  const lines = raw.split(/\r?\n/);
  let currentUri = null;
  let isConcept = false;
  let currentLabel = null;
  let currentNotation = null;

  const flush = () => {
    if (currentUri && isConcept) {
      results.set(currentUri, {
        uri: currentUri,
        notation: currentNotation,
        label: currentLabel || currentUri.split('/').pop(),
      });
    }
    currentUri = null;
    isConcept = false;
    currentLabel = null;
    currentNotation = null;
  };

  for (const line of lines) {
    const subj = line.match(/^<(http:\/\/www\.iskoi\.org\/ilc\/2\/[^>]+)>\s+(.*)$/);
    if (subj) {
      flush();
      currentUri = subj[1];
      isConcept = subj[2].includes('skos:Concept') || subj[2].includes('skos/core#Concept');
    }
    if (currentUri) {
      if (line.includes('skos:Concept') || line.includes('skos/core#Concept')) isConcept = true;
      const lbl =
        line.match(/(?:skos:prefLabel|<http:\/\/www\.w3\.org\/2004\/02\/skos\/core#prefLabel>)\s+"([^"]+)"@en/) ||
        line.match(/(?:skos:prefLabel|<http:\/\/www\.w3\.org\/2004\/02\/skos\/core#prefLabel>)\s+"([^"]+)"/);
      if (lbl && !currentLabel) currentLabel = lbl[1];
      const not = line.match(/(?:skos:notation|<http:\/\/www\.w3\.org\/2004\/02\/skos\/core#notation>)\s+"([^"]+)"/);
      if (not && !currentNotation) currentNotation = not[1];
      if (line.trim().endsWith('.')) flush();
    }
  }
  flush();
  return results;
}

function parseMsc2020Concepts(ttlPath) {
  const raw = fs.readFileSync(ttlPath, 'utf8');
  const map = new Map();
  const lines = raw.split(/\r?\n/);
  let currentUri = null;
  let currentLabel = null;
  let currentNotation = null;
  for (const line of lines) {
    const subj = line.match(/^<(http:\/\/msc2020\.org\/resources\/MSC\/msc2020\/[^>]+)>\s/);
    if (subj) {
      if (currentUri) {
        map.set(currentUri, { uri: currentUri, notation: currentNotation, label: currentLabel || currentUri.split('/').pop() });
      }
      currentUri = subj[1];
      currentLabel = null;
      currentNotation = currentUri.split('/').pop();
    }
    if (currentUri) {
      const lbl = line.match(/skos:prefLabel\s+"([^"]+)"@en/) || line.match(/skos:prefLabel\s+"([^"]+)"/);
      if (lbl && !currentLabel) currentLabel = lbl[1];
      const not = line.match(/skos:notation\s+"([^"]+)"/);
      if (not) currentNotation = not[1];
      if (line.trim().endsWith('.')) {
        map.set(currentUri, { uri: currentUri, notation: currentNotation, label: currentLabel || currentUri.split('/').pop() });
        currentUri = null;
      }
    }
  }
  if (currentUri) {
    map.set(currentUri, { uri: currentUri, notation: currentNotation, label: currentLabel || currentUri.split('/').pop() });
  }
  return map;
}

function parsePhyshConcepts(ttlPath) {
  const map = new Map();
  if (!fs.existsSync(ttlPath)) return map;
  const raw = fs.readFileSync(ttlPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  let currentUri = null;
  let isConcept = false;
  let prefLabel = null;
  let altLabels = [];

  const flush = () => {
    if (currentUri && isConcept) {
      map.set(currentUri, {
        uri: currentUri,
        id: currentUri.split('/').pop(),
        label: prefLabel || currentUri.split('/').pop(),
        altLabels,
      });
    }
    currentUri = null;
    isConcept = false;
    prefLabel = null;
    altLabels = [];
  };

  for (const line of lines) {
    const prefixed = line.match(/^physh:([0-9a-f-]+)\s+(.*)$/i);
    const full = !prefixed ? line.match(/^<(https:\/\/doi\.org\/10\.29172\/[^>]+)>\s+(.*)$/i) : null;
    if (prefixed) {
      flush();
      currentUri = `https://doi.org/10.29172/${prefixed[1]}`;
      isConcept = prefixed[2].includes('skos:Concept');
    } else if (full) {
      flush();
      currentUri = full[1];
      isConcept = full[2].includes('skos:Concept');
    }
    if (currentUri) {
      if (line.includes('skos:Concept')) isConcept = true;
      const pref = line.match(/(?:skos:prefLabel|physh_rdf:prefLabel)\s+"([^"]+)"/);
      if (pref && !prefLabel) prefLabel = pref[1];
      const alt = line.match(/skos:altLabel\s+"([^"]+)"/);
      if (alt) altLabels.push(alt[1]);
      if (line.trim().endsWith('.')) flush();
    }
  }
  flush();
  return map;
}

function splitCsvLine(line) {
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

function parseGlottologLanguages(csvPath) {
  const byUri = new Map();
  if (!fs.existsSync(csvPath)) return byUri;
  const lines = fs.readFileSync(csvPath, 'utf8').split(/\r?\n/);
  if (!lines.length) return byUri;
  const header = splitCsvLine(lines[0]);
  const idx = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const cols = splitCsvLine(line);
    const id = cols[idx.ID];
    if (!id) continue;
    const uri = `https://glottolog.org/resource/languoid/id/${id}`;
    byUri.set(uri, {
      uri,
      id,
      name: cols[idx.Name] || id,
      macroarea: cols[idx.Macroarea] || '',
      iso639p3: cols[idx.ISO639P3code] || '',
      level: cols[idx.Level] || '',
      familyId: cols[idx.Family_ID] || '',
    });
  }
  return byUri;
}

function parseSumoClasses(kifPaths) {
  const byUri = new Map();
  const byName = new Map();
  for (const p of kifPaths) {
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p, 'utf8');
    const regex = /\(subclass\s+([A-Za-z0-9_-]+)\s+([A-Za-z0-9_-]+)\)/g;
    let m;
    while ((m = regex.exec(raw)) !== null) {
      const child = m[1];
      const parent = m[2];
      for (const name of [child, parent]) {
        if (!byName.has(name)) {
          const entry = {
            uri: `http://www.ontologyportal.org/SUMO.owl#${name}`,
            name,
            parents: [],
          };
          byName.set(name, entry);
          byUri.set(entry.uri, entry);
        }
      }
      const childEntry = byName.get(child);
      if (!childEntry.parents.includes(parent)) childEntry.parents.push(parent);
    }
  }
  return { byUri, byName };
}

function buildFtsQuery(rawQuery) {
  const tokens = String(rawQuery)
    .toLowerCase()
    .replace(/["'()*:^]/g, ' ')
    .split(/[\s\-_/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (!tokens.length) return '""';
  return tokens.map((t) => `"${t}"`).join(' AND ');
}

function loadContext() {
  const spine = loadYaml(SPINE_PATH);
  const manifest = fs.existsSync(MANIFEST_PATH) ? loadJson(MANIFEST_PATH) : { artifacts: [] };
  const audit = fs.existsSync(AUDIT_PATH) ? loadJson(AUDIT_PATH) : {};

  if (fs.existsSync(VAULT_DB_PATH)) {
    const db = new DatabaseSync(VAULT_DB_PATH, { readOnly: true });
    const sources = db.prepare('SELECT * FROM sources ORDER BY concept_count DESC').all();
    const totals = db.prepare('SELECT (SELECT COUNT(*) FROM concepts) AS concepts, (SELECT COUNT(*) FROM relations) AS relations').get();
    return {
      mode: 'sqlite-vault',
      spine,
      manifest,
      audit,
      vault: {
        db,
        sources,
        totals,
        stmtByUri: db.prepare('SELECT source, uri, notation, label, alt_labels, description, hierarchy FROM concepts WHERE uri = ? LIMIT 1'),
        stmtRelsOut: db.prepare('SELECT predicate, object_uri FROM relations WHERE subject_uri = ? LIMIT 12'),
        stmtFtsCounts: db.prepare('SELECT c.source, COUNT(*) AS cnt FROM concepts_fts JOIN concepts c ON c.id = concepts_fts.rowid WHERE concepts_fts MATCH ? GROUP BY c.source'),
        stmtFtsSamples: db.prepare('SELECT c.source, c.uri, c.notation, c.label, c.alt_labels, c.description, c.hierarchy, bm25(concepts_fts, 10.0, 4.0, 1.5, 5.0) AS rank FROM concepts_fts JOIN concepts c ON c.id = concepts_fts.rowid WHERE concepts_fts MATCH ? ORDER BY rank LIMIT ?'),
      },
    };
  }

  const domains = loadJson(path.join(DATA_DIR, 'openalex', 'domains.json'));
  const fields = loadJson(path.join(DATA_DIR, 'openalex', 'fields.json'));
  const subfields = loadJson(path.join(DATA_DIR, 'openalex', 'subfields.json'));
  const topics = loadJson(path.join(DATA_DIR, 'openalex', 'topics.json'));

  const ilc2Concepts = parseSkosTurtleConcepts(path.join(DATA_DIR, 'ilc2', 'ILC2.ttl'), 'http://www.iskoi.org/ilc/2/class/');
  const mscConcepts = parseMsc2020Concepts(path.join(DATA_DIR, 'msc2020', 'msc-2020-suggestion4.ttl'));
  const physhConcepts = parsePhyshConcepts(path.join(DATA_DIR, 'physh', 'physh_skos_compat.ttl'));
  const glottologByUri = parseGlottologLanguages(path.join(DATA_DIR, 'glottolog', 'languages.csv'));
  const sumo = parseSumoClasses([
    path.join(DATA_DIR, 'sumo', 'Merge.kif'),
    path.join(DATA_DIR, 'sumo', 'Mid-level-ontology.kif'),
  ]);

  const meshPath = path.join(DATA_DIR, 'mesh', 'mesh-health-psych-slice.json');
  const meshItems = fs.existsSync(meshPath) ? loadJson(meshPath) : [];
  const meshByUri = new Map(meshItems.map((m) => [m.uri, m]));

  const wdPath = path.join(DATA_DIR, 'wikidata', 'benchmark-concepts.json');
  const wikidataItems = fs.existsSync(wdPath) ? loadJson(wdPath) : [];
  const wikidataByQid = new Map(wikidataItems.map((w) => [w.qid, w]));

  const lcshPath = path.join(DATA_DIR, 'lcsh', 'subjects-slice.json');
  const lcshItems = fs.existsSync(lcshPath) ? loadJson(lcshPath) : [];
  const lcshByUri = new Map(lcshItems.map((l) => [l.uri, l]));

  const iscedPath = path.join(DATA_DIR, 'isced-f', 'isced-f-2013.json');
  const iscedRaw = fs.existsSync(iscedPath) ? loadJson(iscedPath) : { results: { bindings: [] } };
  const iscedBindings = (iscedRaw.results?.bindings || []).map((b) => ({
    uri: b.concept?.value || '',
    notation: b.notation?.value || '',
    label: b.label?.value || '',
    broader: b.broader?.value || null,
  }));
  const iscedByUri = new Map(iscedBindings.filter((b) => b.uri).map((b) => [b.uri, b]));

  const bfoRaw = fs.readFileSync(path.join(DATA_DIR, 'bfo-2020', 'bfo-core.ttl'), 'utf8');
  const dolceEpRaw = fs.readFileSync(path.join(DATA_DIR, 'dolce', 'DOLCEepistemic.owl'), 'utf8');

  const openAlexById = new Map();
  for (const d of domains) openAlexById.set(d.id, { tier: 'domain', ...d });
  for (const f of fields) openAlexById.set(f.id, { tier: 'field', ...f });
  for (const s of subfields) openAlexById.set(s.id, { tier: 'subfield', ...s });
  for (const t of topics) openAlexById.set(t.id, { tier: 'topic', ...t });

  return {
    mode: 'raw-memory',
    spine,
    manifest,
    audit,
    openAlex: { domains, fields, subfields, topics, byId: openAlexById },
    ilc2Concepts,
    mscConcepts,
    physhConcepts,
    glottologByUri,
    sumo,
    mesh: { items: meshItems, byUri: meshByUri },
    wikidata: { items: wikidataItems, byQid: wikidataByQid },
    lcsh: { items: lcshItems, byUri: lcshByUri },
    iscedF: { bindings: iscedBindings, byUri: iscedByUri },
    bfoRaw,
    dolceEpRaw,
  };
}

function resolveExternalUri(ctx, uri) {
  if (ctx.vault) {
    const hit = ctx.vault.stmtByUri.get(uri);
    if (hit) {
      return {
        uri,
        source: hit.source,
        label: hit.notation ? `[${hit.notation}] ${hit.label}` : hit.label,
        context: hit.hierarchy || hit.description || null,
        exists: true,
      };
    }
    if (uri.startsWith('https://www.wikidata.org/wiki/')) {
      return { uri, source: 'Wikidata Reference', exists: true };
    }
    return { uri, source: 'Unknown', exists: false };
  }

  if (ctx.openAlex.byId.has(uri)) {
    const hit = ctx.openAlex.byId.get(uri);
    return {
      uri,
      source: `OpenAlex (${hit.tier})`,
      label: hit.display_name,
      context: hit.field?.display_name ? `${hit.domain?.display_name || ''} -> ${hit.field.display_name} -> ${hit.subfield?.display_name || ''}`.replace(/^ -> /, '') : null,
    };
  }
  if (ctx.ilc2Concepts.has(uri)) {
    const hit = ctx.ilc2Concepts.get(uri);
    return { uri, source: 'ILC2 SKOS', label: `${hit.notation || ''} ${hit.label}`.trim() };
  }
  if (ctx.mscConcepts.has(uri)) {
    const hit = ctx.mscConcepts.get(uri);
    return { uri, source: 'MSC2020 SKOS', label: `${hit.notation || ''} ${hit.label}`.trim() };
  }
  if (ctx.physhConcepts.has(uri)) {
    const hit = ctx.physhConcepts.get(uri);
    return { uri, source: 'APS PhySH SKOS', label: hit.label };
  }
  if (ctx.glottologByUri.has(uri)) {
    const hit = ctx.glottologByUri.get(uri);
    return { uri, source: 'Glottolog CLDF', label: `${hit.name} [${hit.id}, ${hit.level}${hit.iso639p3 ? `, iso=${hit.iso639p3}` : ''}]` };
  }
  if (ctx.sumo.byUri.has(uri)) {
    const hit = ctx.sumo.byUri.get(uri);
    return { uri, source: 'IEEE SUMO', label: `${hit.name}${hit.parents.length ? ` (subClassOf ${hit.parents.slice(0, 3).join(', ')})` : ''}` };
  }
  if (ctx.mesh.byUri.has(uri)) {
    const hit = ctx.mesh.byUri.get(uri);
    return { uri, source: 'NLM MeSH', label: `${hit.label} [${(hit.treeNumbers || []).slice(0, 3).join(', ')}]` };
  }
  if (ctx.lcsh.byUri.has(uri)) {
    const hit = ctx.lcsh.byUri.get(uri);
    return { uri, source: 'LOC LCSH', label: hit.label };
  }
  if (ctx.iscedF.byUri.has(uri)) {
    const hit = ctx.iscedF.byUri.get(uri);
    return { uri, source: 'UNESCO ISCED-F', label: `${hit.notation} ${hit.label}`.trim() };
  }
  if (uri.startsWith('http://purl.obolibrary.org/obo/BFO_')) {
    const code = uri.split('/').pop();
    return { uri, source: 'BFO 2020', exists: ctx.bfoRaw.includes(code) };
  }
  if (uri.startsWith('https://w3id.org/DOLCE/OWL/DOLCEepistemic#')) {
    const frag = uri.split('#').pop();
    return { uri, source: 'DOLCEepistemic', exists: ctx.dolceEpRaw.includes(`"${frag}"`) || ctx.dolceEpRaw.includes(`#${frag}`) };
  }
  if (uri.startsWith('https://www.wikidata.org/wiki/')) {
    const qid = uri.split('/').pop();
    const hit = ctx.wikidata.byQid.get(qid);
    if (hit) {
      return { uri, source: 'Wikidata Slice', label: `${hit.labelEn || qid} (si:${hit.labelSi || '-'} / ta:${hit.labelTa || '-'})`, exists: true };
    }
    return { uri, source: 'Wikidata Reference', exists: true };
  }
  return { uri, source: 'Unknown', exists: false };
}

function handleStats(ctx) {
  const spineSummary = {
    strataMappings: (ctx.spine.strataMappings || []).length,
    phenomena: (ctx.spine.phenomena || []).length,
    epistemicTraditions: (ctx.spine.epistemicTraditions || []).length,
    concepts: (ctx.spine.concepts || []).length,
    relations: (ctx.spine.relations || []).length,
  };

  if (ctx.vault) {
    const payload = {
      mode: ctx.mode,
      downloadedArtifacts: (ctx.manifest.artifacts || []).length,
      vaultSqlite: {
        path: 'data/knowledge-standards/knowledge-index.sqlite',
        totalConcepts: ctx.vault.totals.concepts,
        totalRelations: ctx.vault.totals.relations,
        sourcesCount: ctx.vault.sources.length,
        sources: ctx.vault.sources,
      },
      pureKnowledgeSpine: spineSummary,
    };
    if (asJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log('=== PURE KNOWLEDGE ORGANIZATION: LOCAL SQLITE FTS5 VAULT + SPINE ===');
    console.log(`Manifest artifacts: ${payload.downloadedArtifacts} | Vault: ${payload.vaultSqlite.totalConcepts} concepts, ${payload.vaultSqlite.totalRelations} relations (${payload.vaultSqlite.sourcesCount} sources)`);
    for (const s of ctx.vault.sources) {
      console.log(`  - ${s.source_id.padEnd(15)} : ${String(s.concept_count).padStart(7)} concepts, ${String(s.relation_count).padStart(7)} edges [${s.strata}]`);
    }
    console.log(
      `Pure Spine Overlay: strata=${spineSummary.strataMappings}, phenomena=${spineSummary.phenomena}, traditions=${spineSummary.epistemicTraditions}, concepts=${spineSummary.concepts}, relations=${spineSummary.relations}`
    );
    return;
  }

  const payload = {
    mode: ctx.mode,
    downloadedArtifacts: (ctx.manifest.artifacts || []).length,
    auditSummary: {
      bfo2020: { triples: ctx.audit.bfo2020?.triples, classes: ctx.audit.bfo2020?.classes },
      dolceBasic: { triples: ctx.audit.dolceBasic?.triples, classes: ctx.audit.dolceBasic?.classes },
      dolceEpistemic: { triples: ctx.audit.dolceEpistemic?.triples, classes: ctx.audit.dolceEpistemic?.classes },
      ilc2: { triples: ctx.audit.ilc2?.triples, concepts: ctx.ilc2Concepts.size },
      msc2020: { conceptTriples: ctx.audit.msc2020?.conceptTriples, concepts: ctx.mscConcepts.size },
      physh: { triples: ctx.audit.physh?.triples, concepts: ctx.physhConcepts.size },
      glottolog: { languoids: ctx.glottologByUri.size },
      sumo: { classes: ctx.sumo.byUri.size, subclassAxioms: ctx.audit.sumo?.subclassAxioms },
      meshSlice: { records: ctx.mesh.items.length },
      wikidataSlice: { records: ctx.wikidata.items.length },
      lcshSlice: { records: ctx.lcsh.items.length },
      openalex: {
        domains: ctx.openAlex.domains.length,
        fields: ctx.openAlex.fields.length,
        subfields: ctx.openAlex.subfields.length,
        topics: ctx.openAlex.topics.length,
      },
      iscedF: { bindings: ctx.iscedF.bindings.length },
    },
    pureKnowledgeSpine: spineSummary,
  };
  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log('=== PURE KNOWLEDGE ORGANIZATION: DOWNLOADED STANDARDS + SPINE (RAW MODE) ===');
  console.log(`Manifest artifacts: ${payload.downloadedArtifacts}`);
  console.log(`  BFO 2020:        ${payload.auditSummary.bfo2020.classes} OWL classes (${payload.auditSummary.bfo2020.triples} triples)`);
  console.log(`  DOLCEbasic/Ep:   ${payload.auditSummary.dolceBasic.classes} + ${payload.auditSummary.dolceEpistemic.classes} classes (${payload.auditSummary.dolceBasic.triples}+${payload.auditSummary.dolceEpistemic.triples} triples)`);
  console.log(`  ILC2 SKOS:       ${payload.auditSummary.ilc2.concepts} concepts (${payload.auditSummary.ilc2.triples} triples)`);
  console.log(`  MSC2020 SKOS:    ${payload.auditSummary.msc2020.concepts} math concepts (${payload.auditSummary.msc2020.conceptTriples} triples)`);
  console.log(`  APS PhySH SKOS:  ${payload.auditSummary.physh.concepts} physics concepts (${payload.auditSummary.physh.triples} triples)`);
  console.log(`  Glottolog CLDF:  ${payload.auditSummary.glottolog.languoids} languoids`);
  console.log(`  IEEE SUMO KIF:   ${payload.auditSummary.sumo.classes} classes (${payload.auditSummary.sumo.subclassAxioms} subclass axioms)`);
  console.log(`  NLM MeSH Slice:  ${payload.auditSummary.meshSlice.records} descriptors`);
  console.log(`  LOC LCSH Slice:  ${payload.auditSummary.lcshSlice.records} subjects`);
  console.log(`  Wikidata Slice:  ${payload.auditSummary.wikidataSlice.records} multilingual concepts`);
  console.log(`  OpenAlex API:    ${payload.auditSummary.openalex.domains} domains -> ${payload.auditSummary.openalex.fields} fields -> ${payload.auditSummary.openalex.subfields} subfields -> ${payload.auditSummary.openalex.topics} topics`);
  console.log(`  UNESCO ISCED-F:  ${payload.auditSummary.iscedF.bindings} bindings`);
  console.log(
    `Pure Spine Overlay: strata=${spineSummary.strataMappings}, phenomena=${spineSummary.phenomena}, traditions=${spineSummary.epistemicTraditions}, concepts=${spineSummary.concepts}, relations=${spineSummary.relations}`
  );
}

function normMatch(text, query) {
  if (!text) return false;
  const a = String(text).toLowerCase().replace(/-/g, ' ');
  const b = String(query).toLowerCase().replace(/-/g, ' ');
  return a.includes(b);
}

function runMultiStandardSearch(ctx, q) {
  const needle = q.toLowerCase();
  const spineHits = [
    ...(ctx.spine.phenomena || []).filter((x) => normMatch(JSON.stringify(x), needle)).map((x) => ({ kind: 'phenomenon', id: x.id, label: x.description })),
    ...(ctx.spine.epistemicTraditions || []).filter((x) => normMatch(JSON.stringify(x), needle)).map((x) => ({ kind: 'tradition', id: x.id, label: x.lexicalDialectName })),
    ...(ctx.spine.concepts || []).filter((x) => normMatch(JSON.stringify(x), needle)).map((x) => ({ kind: 'concept', id: x.id, label: x.term })),
  ];

  if (ctx.vault) {
    const ftsQ = buildFtsQuery(q);
    const countRows = ctx.vault.stmtFtsCounts.all(ftsQ);
    const countsBySource = Object.fromEntries(countRows.map((r) => [r.source, Number(r.cnt)]));

    const oaRows = ctx.vault.db
      .prepare(
        "SELECT c.uri, c.notation, c.label, c.hierarchy FROM concepts_fts JOIN concepts c ON c.id = concepts_fts.rowid WHERE concepts_fts MATCH ? AND c.source = 'openalex' ORDER BY bm25(concepts_fts, 10.0, 4.0, 1.5, 5.0) LIMIT 1000"
      )
      .all(ftsQ);
    const tokens = ftsQ.replace(/"/g, '').split(' AND ').filter(Boolean);
    const openAlexTitleHits = [];
    const openAlexMetaHits = [];
    for (const row of oaRows) {
      const lblLower = String(row.label || '').toLowerCase().replace(/-/g, ' ');
      const inTitle = normMatch(row.label, needle) || tokens.every((t) => lblLower.includes(t));
      const rec = {
        id: row.uri,
        tier: row.notation,
        name: row.label,
        hierarchy: row.hierarchy,
        matchedIn: inTitle ? 'title' : 'keywords/description',
      };
      if (inTitle) openAlexTitleHits.push(rec);
      else openAlexMetaHits.push(rec);
    }

    const bySourceSamples = {};
    const sampleRows = ctx.vault.stmtFtsSamples.all(ftsQ, 400);
    for (const row of sampleRows) {
      if (row.source === 'openalex') continue;
      if (!bySourceSamples[row.source]) bySourceSamples[row.source] = [];
      if (bySourceSamples[row.source].length < 8) bySourceSamples[row.source].push(row);
    }

    return {
      mode: 'sqlite-vault',
      ftsQuery: ftsQ,
      countsBySource,
      bySourceSamples,
      openAlexTitleHits,
      openAlexMetaHits,
      mscHits: bySourceSamples.msc2020 || [],
      ilcHits: bySourceSamples.ilc2 || [],
      physhHits: bySourceSamples.physh || [],
      glottologHits: bySourceSamples.glottolog || [],
      sumoHits: bySourceSamples.sumo || [],
      meshHits: bySourceSamples.mesh_full || bySourceSamples.mesh_slice || [],
      lcshHits: bySourceSamples.lcsh_full || bySourceSamples.lcsh_slice || [],
      wikidataHits: bySourceSamples.wikidata_slice || [],
      iscedHits: bySourceSamples.isced_f || [],
      spineHits,
    };
  }

  const openAlexTitleHits = [];
  const openAlexMetaHits = [];
  for (const entry of [...ctx.openAlex.domains, ...ctx.openAlex.fields, ...ctx.openAlex.subfields, ...ctx.openAlex.topics]) {
    const tier = entry.id.includes('/topics/') || entry.id.match(/\/T\d+$/)
      ? 'topic'
      : entry.id.includes('/subfields/')
        ? 'subfield'
        : entry.id.includes('/fields/')
          ? 'field'
          : 'domain';
    const hierarchy = entry.field?.display_name
      ? `${entry.domain?.display_name} -> ${entry.field.display_name} -> ${entry.subfield?.display_name}`
      : entry.domain?.display_name || null;
    const titleHit = normMatch(entry.display_name, needle);
    const metaHit =
      !titleHit &&
      (normMatch((entry.keywords || []).join(' '), needle) || normMatch(entry.description || '', needle));
    if (titleHit || metaHit) {
      const rec = { id: entry.id, tier, name: entry.display_name, hierarchy, matchedIn: titleHit ? 'title' : 'keywords/description' };
      if (titleHit) openAlexTitleHits.push(rec);
      else openAlexMetaHits.push(rec);
    }
  }

  const mscHits = [];
  for (const c of ctx.mscConcepts.values()) {
    if (normMatch(c.label, needle) || (c.notation || '').toLowerCase().includes(needle)) mscHits.push(c);
  }

  const ilcHits = [];
  for (const c of ctx.ilc2Concepts.values()) {
    if (normMatch(c.label, needle) || (c.notation || '').toLowerCase() === needle) ilcHits.push(c);
  }

  const physhHits = [];
  for (const c of ctx.physhConcepts.values()) {
    if (normMatch(c.label, needle) || (c.altLabels || []).some((a) => normMatch(a, needle))) physhHits.push(c);
  }

  const glottologHits = [];
  for (const c of ctx.glottologByUri.values()) {
    if (normMatch(c.name, needle) || c.id.toLowerCase() === needle || c.iso639p3.toLowerCase() === needle) {
      glottologHits.push(c);
    }
  }

  const sumoHits = [];
  for (const c of ctx.sumo.byUri.values()) {
    if (normMatch(c.name, needle)) sumoHits.push(c);
  }

  const meshHits = ctx.mesh.items.filter((m) => normMatch(m.label, needle));
  const lcshHits = ctx.lcsh.items.filter((l) => normMatch(l.label, needle));
  const wikidataHits = ctx.wikidata.items.filter(
    (w) =>
      normMatch(w.labelEn, needle) ||
      normMatch(w.labelSi, needle) ||
      normMatch(w.labelTa, needle) ||
      normMatch(w.descriptionEn, needle) ||
      normMatch(w.matchedQuery, needle)
  );
  const iscedHits = ctx.iscedF.bindings.filter((b) => normMatch(b.label, needle) || b.notation.toLowerCase() === needle);

  return {
    openAlexTitleHits,
    openAlexMetaHits,
    mscHits,
    ilcHits,
    physhHits,
    glottologHits,
    sumoHits,
    meshHits,
    lcshHits,
    wikidataHits,
    iscedHits,
    spineHits,
  };
}

function handleSearch(ctx, q) {
  if (!q) {
    console.error('Usage: node scripts/knowledge-org.mjs search <term>');
    process.exit(1);
  }
  const r = runMultiStandardSearch(ctx, q);
  if (ctx.vault) {
    const sc = r.countsBySource;
    const totalVaultHits = Object.values(sc).reduce((a, b) => a + b, 0);
    const payload = {
      query: q,
      ftsQuery: r.ftsQuery,
      totalVaultHits,
      countsBySource: {
        ...sc,
        openAlexTitle: r.openAlexTitleHits.length,
        openAlexKeywordsOrDesc: r.openAlexMetaHits.length,
        spine: r.spineHits.length,
      },
      samples: {
        spine: r.spineHits.slice(0, 10),
        openAlexTitle: r.openAlexTitleHits.slice(0, 8),
        openAlexKeywordsOrDesc: r.openAlexMetaHits.slice(0, 6),
        ...r.bySourceSamples,
      },
    };
    if (asJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`=== SEARCH "${q}" ACROSS FULL LOCAL FTS5 VAULT (${ctx.vault.sources.length} SOURCES + SPINE) ===`);
    console.log(`FTS5 Query: ${r.ftsQuery} | Total Vault Hits: ${totalVaultHits} | Spine Hits: ${r.spineHits.length}`);
    const summaryPairs = Object.entries(sc)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => (k === 'openalex' ? `openalex=${v}(t=${r.openAlexTitleHits.length}/kw=${r.openAlexMetaHits.length})` : `${k}=${v}`));
    if (summaryPairs.length) console.log(`By Source: ${summaryPairs.join(', ')}`);
    if (r.spineHits.length) {
      console.log('\nPure Knowledge Spine:');
      for (const h of r.spineHits.slice(0, 8)) console.log(`  - [${h.kind}] ${h.id}: ${h.label}`);
    }
    for (const [src, list] of Object.entries(r.bySourceSamples)) {
      if (!list.length) continue;
      console.log(`\n[${src}] (${sc[src]} hits, top ${Math.min(list.length, 6)}):`);
      for (const h of list.slice(0, 6)) {
        const note = h.notation ? `[${h.notation}] ` : '';
        console.log(`  - ${note}${h.label} (${h.uri})${h.alt_labels ? ` :: alt=${h.alt_labels.slice(0, 90)}` : ''}`);
      }
    }
    if (r.openAlexTitleHits.length || r.openAlexMetaHits.length) {
      console.log(`\n[openalex] (title=${r.openAlexTitleHits.length}, kw/desc=${r.openAlexMetaHits.length}):`);
      for (const h of [...r.openAlexTitleHits, ...r.openAlexMetaHits].slice(0, 8)) {
        console.log(`  - [${h.tier} | ${h.matchedIn}] ${h.name} (${h.id})${h.hierarchy ? ` :: ${h.hierarchy}` : ''}`);
      }
    }
    return;
  }

  const payload = {
    query: q,
    counts: {
      openAlexTitle: r.openAlexTitleHits.length,
      openAlexKeywordsOrDesc: r.openAlexMetaHits.length,
      msc2020: r.mscHits.length,
      ilc2: r.ilcHits.length,
      physh: r.physhHits.length,
      glottolog: r.glottologHits.length,
      sumo: r.sumoHits.length,
      meshSlice: r.meshHits.length,
      lcshSlice: r.lcshHits.length,
      wikidataSlice: r.wikidataHits.length,
      iscedF: r.iscedHits.length,
      spine: r.spineHits.length,
    },
    samples: {
      openAlexTitle: r.openAlexTitleHits.slice(0, 10),
      openAlexKeywordsOrDesc: r.openAlexMetaHits.slice(0, 8),
      msc2020: r.mscHits.slice(0, 10),
      ilc2: r.ilcHits.slice(0, 10),
      physh: r.physhHits.slice(0, 10),
      glottolog: r.glottologHits.slice(0, 10),
      sumo: r.sumoHits.slice(0, 10),
      meshSlice: r.meshHits.slice(0, 10),
      lcshSlice: r.lcshHits.slice(0, 10),
      wikidataSlice: r.wikidataHits.slice(0, 10),
      iscedF: r.iscedHits.slice(0, 10),
      spine: r.spineHits.slice(0, 10),
    },
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log(`=== SEARCH "${q}" ACROSS 11 STANDARDS + PURE SPINE ===`);
  console.log(
    `Hits: OpenAlex(title=${r.openAlexTitleHits.length}, kw/desc=${r.openAlexMetaHits.length}), ILC2=${r.ilcHits.length}, MSC2020=${r.mscHits.length}, ISCED-F=${r.iscedHits.length}, PhySH=${r.physhHits.length}, MeSH=${r.meshHits.length}, LCSH=${r.lcshHits.length}, Glottolog=${r.glottologHits.length}, SUMO=${r.sumoHits.length}, Wikidata=${r.wikidataHits.length}, Spine=${r.spineHits.length}`
  );
  if (r.spineHits.length) {
    console.log('\nPure Knowledge Spine:');
    for (const h of r.spineHits.slice(0, 8)) console.log(`  - [${h.kind}] ${h.id}: ${h.label}`);
  }
  if (r.physhHits.length) {
    console.log('\nAPS PhySH (Physics):');
    for (const h of r.physhHits.slice(0, 8)) console.log(`  - ${h.label} (${h.uri})`);
  }
  if (r.meshHits.length) {
    console.log('\nNLM MeSH (Medicine/Psychiatry):');
    for (const h of r.meshHits.slice(0, 8)) console.log(`  - ${h.label} (${h.uri}) [${(h.treeNumbers || []).slice(0, 2).join(', ')}]`);
  }
  if (r.lcshHits.length) {
    console.log('\nLOC LCSH (Subject Headings):');
    for (const h of r.lcshHits.slice(0, 8)) console.log(`  - ${h.label} (${h.uri})`);
  }
  if (r.glottologHits.length) {
    console.log('\nGlottolog (Languages):');
    for (const h of r.glottologHits.slice(0, 8)) console.log(`  - ${h.name} [${h.id}, ${h.level}${h.iso639p3 ? `, iso=${h.iso639p3}` : ''}] (${h.uri})`);
  }
  if (r.sumoHits.length) {
    console.log('\nIEEE SUMO (Upper/Mid Ontology):');
    for (const h of r.sumoHits.slice(0, 8)) console.log(`  - ${h.name} -> [${h.parents.join(', ')}] (${h.uri})`);
  }
  if (r.wikidataHits.length) {
    console.log('\nWikidata Multilingual Slice:');
    for (const h of r.wikidataHits.slice(0, 8)) console.log(`  - ${h.qid} ${h.labelEn} [si:${h.labelSi || '-'} | ta:${h.labelTa || '-'}] (${h.uri})`);
  }
  if (r.ilcHits.length) {
    console.log('\nILC2 SKOS:');
    for (const h of r.ilcHits.slice(0, 8)) console.log(`  - [${h.notation}] ${h.label} (${h.uri})`);
  }
  if (r.mscHits.length) {
    console.log('\nMSC2020 Math SKOS:');
    for (const h of r.mscHits.slice(0, 8)) console.log(`  - [${h.notation}] ${h.label} (${h.uri})`);
  }
  if (r.iscedHits.length) {
    console.log('\nUNESCO ISCED-F:');
    for (const h of r.iscedHits.slice(0, 8)) console.log(`  - [${h.notation}] ${h.label} (${h.uri})`);
  }
  if (r.openAlexTitleHits.length || r.openAlexMetaHits.length) {
    console.log('\nOpenAlex (top hits):');
    for (const h of [...r.openAlexTitleHits, ...r.openAlexMetaHits].slice(0, 10)) {
      console.log(`  - [${h.tier} | ${h.matchedIn}] ${h.name} (${h.id})${h.hierarchy ? ` :: ${h.hierarchy}` : ''}`);
    }
  }
}

function handlePhenomenon(ctx, phenomId) {
  const phenom = (ctx.spine.phenomena || []).find((p) => p.id === phenomId);
  if (!phenom) {
    console.error(`Phenomenon not found: ${phenomId}`);
    process.exit(1);
  }
  const traditions = (ctx.spine.epistemicTraditions || []).filter((t) => (t.aboutPhenomena || []).includes(phenomId));
  const concepts = (ctx.spine.concepts || []).filter((c) => c.aboutPhenomenon === phenomId);
  const relations = (ctx.spine.relations || []).filter((r) => r.sharedPhenomenon === phenomId);

  const enrichedTraditions = traditions.map((t) => ({
    id: t.id,
    scale: t.scale,
    stratumScope: t.stratumScope || null,
    targetStrata: t.targetStrata || [],
    blindStrata: t.blindStrata || [],
    epistemicStances: t.epistemicStances,
    lexicalDialectName: t.lexicalDialectName,
    scopeBoundaries: t.scopeBoundaries,
    calibrationMechanism: t.calibrationMechanism || null,
    resolvedUris: (t.externalRegistryUris || []).map((u) => resolveExternalUri(ctx, u)),
  }));

  const payload = {
    phenomenon: {
      ...phenom,
      ilc2Resolved: phenom.ilc2Uri ? resolveExternalUri(ctx, phenom.ilc2Uri) : null,
    },
    observerTraditions: enrichedTraditions,
    concepts,
    crossDslAndDialecticalRelations: relations,
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(`=== PHENOMENON LENS: ${phenom.id} ===`);
  console.log(`Primary Stratum: ${phenom.stratum} | Scope: ${phenom.stratumScope || 'unspecified'} | Depth: ${phenom.bhaskarDepth || 'unspecified'} | BFO: ${phenom.bfoCategory}`);
  if ((phenom.participatingStrata || []).length) {
    console.log(`Participating Strata: ${phenom.participatingStrata.join(' -> ')}`);
  }
  if (payload.phenomenon.ilc2Resolved) {
    console.log(`ILC2 Anchor: ${payload.phenomenon.ilc2Resolved.label} (${phenom.ilc2Uri})`);
  }
  console.log(`Description: ${phenom.description}`);
  console.log(`\nObserver Traditions & Local DSLs (${enrichedTraditions.length}):`);
  for (const t of enrichedTraditions) {
    console.log(`  * ${t.id} [${t.scale}${t.stratumScope ? ` | ${t.stratumScope}` : ''}] — Stances: ${t.epistemicStances.join(', ')}`);
    console.log(`    DSL: ${t.lexicalDialectName}`);
    if (t.targetStrata.length) console.log(`    Sees Strata:  ${t.targetStrata.join(', ')}`);
    if (t.blindStrata.length) console.log(`    Blind Strata: ${t.blindStrata.join(', ')}`);
    console.log(`    Boundary: ${t.scopeBoundaries}`);
    if (t.calibrationMechanism) console.log(`    Calibration: ${t.calibrationMechanism}`);
    for (const r of t.resolvedUris) {
      console.log(`    -> [${r.source}] ${r.label || r.uri}${r.context ? ` (${r.context})` : ''}`);
    }
  }
  console.log(`\nDialect Concepts (${concepts.length}):`);
  for (const c of concepts) {
    console.log(`  - ${c.id} ("${c.term}") in ${c.inTradition} [${c.dolceEpistemicType}]`);
  }
  console.log(`\nCross-DSL Bridges & Contrasts (${relations.length}):`);
  for (const r of relations) {
    console.log(`  - ${r.sourceId} --[${r.relationKind}]--> ${r.targetId}${r.differenceAxis ? ` (${r.differenceAxis})` : ''}`);
  }
}

function handleCompare(ctx, idA, idB) {
  const byId = new Map([
    ...(ctx.spine.epistemicTraditions || []).map((t) => [t.id, { kind: 'tradition', ...t }]),
    ...(ctx.spine.concepts || []).map((c) => [c.id, { kind: 'concept', ...c }]),
  ]);
  const a = byId.get(idA);
  const b = byId.get(idB);
  if (!a || !b) {
    console.error(`Unknown entity for compare: ${!a ? idA : idB}`);
    process.exit(1);
  }
  const phenA = new Set(a.aboutPhenomena || (a.aboutPhenomenon ? [a.aboutPhenomenon] : []));
  const phenB = new Set(b.aboutPhenomena || (b.aboutPhenomenon ? [b.aboutPhenomenon] : []));
  const sharedPhenomena = [...phenA].filter((p) => phenB.has(p));

  const directRelations = (ctx.spine.relations || []).filter(
    (r) => (r.sourceId === idA && r.targetId === idB) || (r.sourceId === idB && r.targetId === idA)
  );
  const conceptIdsA = new Set((ctx.spine.concepts || []).filter((c) => c.inTradition === idA || c.id === idA).map((c) => c.id));
  const conceptIdsB = new Set((ctx.spine.concepts || []).filter((c) => c.inTradition === idB || c.id === idB).map((c) => c.id));
  const crossConceptRelations = (ctx.spine.relations || []).filter(
    (r) =>
      (conceptIdsA.has(r.sourceId) && conceptIdsB.has(r.targetId)) ||
      (conceptIdsB.has(r.sourceId) && conceptIdsA.has(r.targetId))
  );

  const payload = {
    entityA: a,
    entityB: b,
    sharedPhenomena,
    directRelations,
    crossConceptRelations,
    resolvedUrisA: (a.externalRegistryUris || a.externalUris || []).map((u) => resolveExternalUri(ctx, u)),
    resolvedUrisB: (b.externalRegistryUris || b.externalUris || []).map((u) => resolveExternalUri(ctx, u)),
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(`=== COMPARE: ${idA} <-> ${idB} ===`);
  console.log(`Shared Phenomena: ${sharedPhenomena.join(', ') || 'none'}`);
  if (a.kind === 'tradition' && b.kind === 'tradition') {
    console.log(`Scope A/B:   ${a.stratumScope || 'unspecified'} vs ${b.stratumScope || 'unspecified'}`);
    console.log(`Stances A:   [${a.epistemicStances.join(', ')}]`);
    console.log(`Stances B:   [${b.epistemicStances.join(', ')}]`);
    if ((a.targetStrata || []).length || (b.targetStrata || []).length) {
      console.log(`Sees A:      [${(a.targetStrata || []).join(', ')}]`);
      console.log(`Sees B:      [${(b.targetStrata || []).join(', ')}]`);
    }
    if ((a.blindStrata || []).length || (b.blindStrata || []).length) {
      console.log(`Blind A:     [${(a.blindStrata || []).join(', ')}]`);
      console.log(`Blind B:     [${(b.blindStrata || []).join(', ')}]`);
    }
    console.log(`Dialect A:   ${a.lexicalDialectName}`);
    console.log(`Dialect B:   ${b.lexicalDialectName}`);
    console.log(`Mechanism A: ${a.coreMechanisms}`);
    console.log(`Mechanism B: ${b.coreMechanisms}`);
    console.log(`Boundary A:  ${a.scopeBoundaries}`);
    console.log(`Boundary B:  ${b.scopeBoundaries}`);
  } else {
    console.log(`Definition A: ${a.definition || a.description}`);
    console.log(`Definition B: ${b.definition || b.description}`);
  }
  console.log(`Direct Relations (${directRelations.length}):`);
  for (const r of directRelations) console.log(`  - ${r.sourceId} --[${r.relationKind}]--> ${r.targetId}: ${r.rationale}`);
  console.log(`Cross-DSL Concept Bridges (${crossConceptRelations.length}):`);
  for (const r of crossConceptRelations) console.log(`  - ${r.sourceId} --[${r.relationKind}]--> ${r.targetId}: ${r.differenceAxis || r.rationale}`);
}

function handleLaminated(ctx, targetId) {
  const orderedStrata = (ctx.spine.strataMappings || []).map((s) => s.stratum);
  if (!targetId) {
    const overview = (ctx.spine.phenomena || []).map((p) => {
      const observers = (ctx.spine.epistemicTraditions || []).filter((t) => (t.aboutPhenomena || []).includes(p.id));
      return {
        id: p.id,
        stratumScope: p.stratumScope || 'unspecified',
        bhaskarDepth: p.bhaskarDepth || 'unspecified',
        participatingStrata: p.participatingStrata || [p.stratum],
        observerCount: observers.length,
        observers: observers.map((o) => ({
          id: o.id,
          stratumScope: o.stratumScope || 'unspecified',
          stackLayer: o.stackLayer || 'unspecified',
          blindCount: (o.blindStrata || []).length,
        })),
      };
    });
    if (asJson) {
      console.log(JSON.stringify({ orderedStrata, phenomenaOverview: overview }, null, 2));
      return;
    }
    console.log('=== LAMINATED REALITY STACK (10 STRATA -> PHENOMENA & DSL BLINDSPOTS) ===');
    console.log(`Strata Order (${orderedStrata.length}): ${orderedStrata.join(' -> ')}\n`);
    for (const row of overview) {
      console.log(`* ${row.id} [${row.stratumScope} | ${row.bhaskarDepth}]`);
      console.log(`  Active Strata: ${row.participatingStrata.join(', ')}`);
      for (const o of row.observers) {
        console.log(`    - ${o.id} [${o.stratumScope} | ${o.stackLayer}] blindCount=${o.blindCount}`);
      }
    }
    return;
  }

  const phenom = (ctx.spine.phenomena || []).find((p) => p.id === targetId);
  const trad = !phenom ? (ctx.spine.epistemicTraditions || []).find((t) => t.id === targetId) : null;
  if (!phenom && !trad) {
    console.error(`Unknown phenomenon or tradition id for laminated view: ${targetId}`);
    process.exit(1);
  }

  if (trad) {
    const sees = new Set(trad.targetStrata || []);
    const blind = new Set(trad.blindStrata || []);
    const matrix = orderedStrata.map((st) => ({
      stratum: st,
      status: sees.has(st) ? 'OBSERVED' : blind.has(st) ? 'BLIND/SKIPPED' : 'UNFOCUSED',
    }));
    const payload = {
      kind: 'tradition',
      id: trad.id,
      stratumScope: trad.stratumScope || null,
      stackLayer: trad.stackLayer || null,
      kullupamaMinimumDistinction: trad.kullupamaMinimumDistinction || null,
      calibrationMechanism: trad.calibrationMechanism || null,
      matrix,
    };
    if (asJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`=== LAMINATED TRADITION LENS: ${trad.id} ===`);
    console.log(`Scope: ${trad.stratumScope || 'unspecified'} | Stack Layer: ${trad.stackLayer || 'unspecified'}`);
    if (trad.kullupamaMinimumDistinction) console.log(`Kullupama Raft Minimum: ${trad.kullupamaMinimumDistinction}`);
    if (trad.calibrationMechanism) console.log(`Calibration: ${trad.calibrationMechanism}`);
    for (const row of matrix) {
      const hiddenMiddle = ['micro_kinship_family', 'meso_community_convivial', 'macro_society_institutional', 'mega_civilizational_global', 'planetary_biosphere'].includes(row.stratum) ? ' [HIDDEN MIDDLE]' : '';
      console.log(`  - ${row.stratum.padEnd(28)} : ${row.status}${hiddenMiddle}`);
    }
    return;
  }

  const partSet = new Set(phenom.participatingStrata || [phenom.stratum]);
  const observers = (ctx.spine.epistemicTraditions || []).filter((t) => (t.aboutPhenomena || []).includes(phenom.id));
  const stratumRows = orderedStrata.map((st) => {
    const active = partSet.has(st);
    const seenBy = observers.filter((o) => (o.targetStrata || []).includes(st)).map((o) => o.id);
    const skippedBy = observers.filter((o) => active && (o.blindStrata || []).includes(st)).map((o) => o.id);
    return { stratum: st, phenomenonActive: active, seenBy, skippedBy };
  });

  const payload = {
    kind: 'phenomenon',
    phenomenon: phenom,
    stratumMatrix: stratumRows,
    observers: observers.map((o) => ({
      id: o.id,
      stratumScope: o.stratumScope || null,
      stackLayer: o.stackLayer || null,
      kullupamaMinimumDistinction: o.kullupamaMinimumDistinction || null,
      calibrationMechanism: o.calibrationMechanism || null,
    })),
  };
  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(`=== LAMINATED PHENOMENON STACK: ${phenom.id} ===`);
  console.log(`Primary: ${phenom.stratum} | Scope: ${phenom.stratumScope || 'unspecified'} | Depth: ${phenom.bhaskarDepth || 'unspecified'}`);
  console.log(`Observers (${observers.length}): ${observers.map((o) => `${o.id}[${o.stratumScope || '?'}]`).join(', ')}\n`);
  for (const row of stratumRows) {
    const hiddenMiddle = ['micro_kinship_family', 'meso_community_convivial', 'macro_society_institutional', 'mega_civilizational_global', 'planetary_biosphere'].includes(row.stratum) ? ' *HiddenMiddle*' : '';
    const state = row.phenomenonActive ? 'ACTIVE ' : 'passive';
    const gap = row.phenomenonActive && row.seenBy.length === 0 ? ' [UNCOVERED ACTIVE STRATUM]' : '';
    console.log(`  [${state}] ${row.stratum.padEnd(28)}${hiddenMiddle}${gap}`);
    if (row.phenomenonActive || row.seenBy.length) {
      console.log(`            SeenBy=${row.seenBy.join(', ') || 'none'} | Blind=${row.skippedBy.join(', ') || 'none'}`);
    }
  }
  console.log('\nObserver Raft Distinctions & Calibration:');
  for (const o of payload.observers) {
    console.log(`  - ${o.id} [${o.stackLayer || 'unspecified'}]: raft="${o.kullupamaMinimumDistinction || 'n/a'}" | cal="${o.calibrationMechanism || 'n/a'}"`);
  }
}

function handleMissingness(ctx) {
  const baselineQueries = [
    'string theory',
    'pedagogy',
    'teacher-student',
    'systems thinking',
    'system dynamics',
    'morphology',
    'topology',
    'ayurveda',
    'health',
    'mental wellbeing',
  ];
  const extendedQueries = [
    'conditional causality',
    'satisficing',
    'bounded rationality',
    'innovation diffusion',
    'fractals',
    'thermodynamics',
    'electromagnetics',
    'game theory',
    'operations research',
    'relational algebra',
    'decision sciences',
    'leverage points',
    'cybernetics',
  ];
  const queries = [...baselineQueries, ...extendedQueries];

  const benchmark = queries.map((q) => {
    const r = runMultiStandardSearch(ctx, q);
    if (ctx.vault) {
      const c = r.countsBySource;
      const generalistTitles =
        r.openAlexTitleHits.length + (c.ilc2 || 0) + (c.msc2020 || 0) + (c.isced_f || 0);
      const totalVault = Object.values(c).reduce((a, b) => a + b, 0);
      return {
        query: q,
        tier: baselineQueries.includes(q) ? 'baseline-10' : 'extended-13',
        beforeGeneralistTitlesOnly: generalistTitles,
        openAlexKeywordsOrDesc: r.openAlexMetaHits.length,
        totalVaultHits: totalVault,
        spineTotal: r.spineHits.length,
        countsBySource: c,
        coveredAfter: totalVault + r.spineHits.length > 0,
      };
    }
    const generalistTitles =
      r.openAlexTitleHits.length + r.ilcHits.length + r.mscHits.length + r.iscedHits.length;
    const generalistPlusMeta = generalistTitles + r.openAlexMetaHits.length;
    const specialistHits =
      r.physhHits.length +
      r.glottologHits.length +
      r.sumoHits.length +
      r.meshHits.length +
      r.lcshHits.length +
      r.wikidataHits.length;
    return {
      query: q,
      tier: baselineQueries.includes(q) ? 'baseline-10' : 'extended-13',
      beforeGeneralistTitlesOnly: generalistTitles,
      openAlexKeywordsOrDesc: r.openAlexMetaHits.length,
      specialistTotal: specialistHits,
      spineTotal: r.spineHits.length,
      breakdown: {
        openAlexTitle: r.openAlexTitleHits.length,
        openAlexMeta: r.openAlexMetaHits.length,
        ilc2: r.ilcHits.length,
        msc2020: r.mscHits.length,
        iscedF: r.iscedHits.length,
        physh: r.physhHits.length,
        mesh: r.meshHits.length,
        lcsh: r.lcshHits.length,
        glottolog: r.glottologHits.length,
        sumo: r.sumoHits.length,
        wikidata: r.wikidataHits.length,
      },
      coveredAfter: generalistPlusMeta + specialistHits + r.spineHits.length > 0,
    };
  });

  const strataMatrix = (ctx.spine.strataMappings || []).map((s) => {
    const phenomena = (ctx.spine.phenomena || []).filter((p) => (p.participatingStrata || [p.stratum]).includes(s.stratum)).map((p) => p.id);
    const traditions = (ctx.spine.epistemicTraditions || []).filter((t) => (t.targetStrata || []).includes(s.stratum)).map((t) => t.id);
    const ilcResolved = (s.ilc2ClassUris || []).map((u) => resolveExternalUri(ctx, u).label).filter(Boolean);
    const oaResolved = (s.openAlexDomainUris || []).map((u) => resolveExternalUri(ctx, u).label).filter(Boolean);
    const exactPrefix = s.id.match(/^stratum-(?:4[a-e]|\d)/)?.[0] || s.id;
    const prefixRegex = new RegExp(`(?:^|,)${exactPrefix}(?:,|$)`);
    const vaultConceptsForStratum = ctx.vault
      ? ctx.vault.sources
          .filter((src) => prefixRegex.test(src.strata) || src.strata.includes('stratum-0..stratum-5'))
          .reduce((acc, src) => acc + src.concept_count, 0)
      : 0;
    return {
      id: s.id,
      stratum: s.stratum,
      ilc2Anchors: ilcResolved.length,
      openAlexAnchors: oaResolved.length,
      vaultAlignedConcepts: vaultConceptsForStratum,
      spinePhenomena: phenomena.length,
      spineTraditions: traditions.length,
    };
  });

  const beforeZeroCount = benchmark.filter((b) => b.beforeGeneralistTitlesOnly === 0).length;
  const afterZeroCount = benchmark.filter((b) => !b.coveredAfter).length;

  const payload = {
    mode: ctx.mode,
    benchmarkQueries: benchmark,
    summary: {
      totalQueries: benchmark.length,
      generalistTitleOnlyZeroes: beforeZeroCount,
      afterVaultZeroes: afterZeroCount,
    },
    strataCoverage: strataMatrix,
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log(`=== KNOWLEDGE MISSINGNESS AUDIT: ${benchmark.length}-QUERY RECALL & 10-STRATUM MATRIX (${ctx.mode}) ===`);
  console.log(`Queries with 0 generalist hits BEFORE specialist standards: ${beforeZeroCount}/${benchmark.length}`);
  console.log(`Queries with 0 total hits AFTER local Vault + Spine:      ${afterZeroCount}/${benchmark.length}\n`);
  for (const b of benchmark) {
    if (ctx.vault) {
      const topSrcs = Object.entries(b.countsBySource)
        .sort((x, y) => y[1] - x[1])
        .slice(0, 5)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');
      console.log(
        `  - "${b.query.padEnd(22)}" | GenTitle=${String(b.beforeGeneralistTitlesOnly).padStart(3)} | VaultTotal=${String(b.totalVaultHits).padStart(5)} | Spine=${b.spineTotal} | [${topSrcs || 'none'}]`
      );
    } else {
      const bk = b.breakdown;
      console.log(
        `  - "${b.query.padEnd(22)}" | Before(gen-title)=${String(b.beforeGeneralistTitlesOnly).padStart(3)} | OA-kw=${String(bk.openAlexMeta).padStart(2)} | PhySH=${bk.physh}, MeSH=${String(bk.mesh).padStart(3)}, LCSH=${bk.lcsh}, Glot=${bk.glottolog}, SUMO=${bk.sumo}, WD=${bk.wikidata} | Spine=${b.spineTotal}`
      );
    }
  }
  console.log('\nStratum Coverage Matrix (Spine + ILC2 + OpenAlex + Vault):');
  for (const m of strataMatrix) {
    console.log(
      `  - ${m.stratum.padEnd(28)} | ILC2=${m.ilc2Anchors}, OpenAlex=${m.openAlexAnchors}, Phenomena=${m.spinePhenomena}, Traditions=${m.spineTraditions}${ctx.vault ? `, VaultAlignedSources~=${m.vaultAlignedConcepts}` : ''}`
    );
  }
}

function handleDiscrepancies(ctx) {
  const unresolvedUris = [];
  for (const s of ctx.spine.strataMappings || []) {
    for (const u of [...(s.ilc2ClassUris || []), ...(s.openAlexDomainUris || [])]) {
      const r = resolveExternalUri(ctx, u);
      if (r.source === 'Unknown' || r.exists === false) unresolvedUris.push({ owner: s.id, uri: u });
    }
  }
  for (const p of ctx.spine.phenomena || []) {
    for (const u of [p.ilc2Uri, p.wikidataUri].filter(Boolean)) {
      const r = resolveExternalUri(ctx, u);
      if (r.source === 'Unknown' || r.exists === false) unresolvedUris.push({ owner: p.id, uri: u });
    }
  }
  for (const t of ctx.spine.epistemicTraditions || []) {
    for (const u of t.externalRegistryUris || []) {
      const r = resolveExternalUri(ctx, u);
      if (r.source === 'Unknown' || r.exists === false) unresolvedUris.push({ owner: t.id, uri: u });
    }
  }
  for (const c of ctx.spine.concepts || []) {
    for (const u of c.externalUris || []) {
      const r = resolveExternalUri(ctx, u);
      if (r.source === 'Unknown' || r.exists === false) unresolvedUris.push({ owner: c.id, uri: u });
    }
  }

  let psychoFields = [];
  let psychometricTopicName = null;
  let psychometricHierarchy = null;
  let oaDomains = [];
  let mscCount = 0;
  let oaStringTitleCount = 0;
  let oaAyurvedaTitleCount = 0;
  let physhStringCount = 0;
  let meshAyurvedaLabel = 'D008515';

  if (ctx.vault) {
    const psyRows = ctx.vault.db
      .prepare("SELECT DISTINCT hierarchy FROM concepts WHERE source = 'openalex' AND lower(label) LIKE '%psychoanaly%'")
      .all();
    psychoFields = psyRows.map((r) => r.hierarchy).filter(Boolean);
    const t10467 = ctx.vault.stmtByUri.get('https://openalex.org/T10467');
    if (t10467) {
      psychometricTopicName = t10467.label;
      psychometricHierarchy = t10467.hierarchy;
    }
    oaDomains = ctx.vault.db
      .prepare("SELECT label FROM concepts WHERE source = 'openalex' AND notation = 'domain'")
      .all()
      .map((r) => r.label);
    mscCount = ctx.vault.db.prepare("SELECT COUNT(*) AS c FROM concepts WHERE source = 'msc2020'").get().c;
    oaStringTitleCount = ctx.vault.db.prepare("SELECT COUNT(*) AS c FROM concepts WHERE source = 'openalex' AND lower(label) LIKE '%string theory%'").get().c;
    oaAyurvedaTitleCount = ctx.vault.db.prepare("SELECT COUNT(*) AS c FROM concepts WHERE source = 'openalex' AND lower(label) LIKE '%ayurved%'").get().c;
    physhStringCount = ctx.vault.db.prepare("SELECT COUNT(*) AS c FROM concepts WHERE source = 'physh' AND lower(label) LIKE '%string theory%'").get().c;
    meshAyurvedaLabel = ctx.vault.stmtByUri.get('http://id.nlm.nih.gov/mesh/D008515')?.label || 'D008515';
  } else {
    const psychoTopics = ctx.openAlex.topics.filter((t) => /psychoanaly/i.test(t.display_name));
    psychoFields = [...new Set(psychoTopics.map((t) => `${t.domain?.display_name} -> ${t.field?.display_name} -> ${t.subfield?.display_name}`))];
    const psychometricTopic = ctx.openAlex.byId.get('https://openalex.org/T10467');
    if (psychometricTopic) {
      psychometricTopicName = psychometricTopic.display_name;
      psychometricHierarchy = `${psychometricTopic.field?.display_name} -> ${psychometricTopic.subfield?.display_name}`;
    }
    oaDomains = ctx.openAlex.domains.map((d) => d.display_name);
    mscCount = ctx.mscConcepts.size;
    oaStringTitleCount = ctx.openAlex.topics.filter((t) => /string theory/i.test(t.display_name)).length;
    oaAyurvedaTitleCount = ctx.openAlex.topics.filter((t) => /ayurved/i.test(t.display_name)).length;
    physhStringCount = [...ctx.physhConcepts.values()].filter((c) => /string theory/i.test(c.label)).length;
    meshAyurvedaLabel = ctx.mesh.byUri.get('http://id.nlm.nih.gov/mesh/D008515')?.label || 'D008515';
  }

  const findings = [
    {
      kind: 'openalex_scatters_psychoanalysis_across_domains',
      detail: `OpenAlex splits "Psychoanalysis" across ${psychoFields.length} distinct field paths (${psychoFields.join('; ')}), whereas ILC2 unifies mental phenomena under ilc2:p (consciousness -> pj unconscious mind).`,
    },
    {
      kind: 'openalex_places_psychometrics_in_operations_research',
      detail: psychometricTopicName
        ? `OpenAlex files "${psychometricTopicName}" (T10467) under "${psychometricHierarchy}" rather than Psychology.`
        : 'T10467 not found',
    },
    {
      kind: 'openalex_lacks_formal_sciences_top_domain_vs_ilc2_and_msc2020',
      detail: `OpenAlex has only 4 root Domains (${oaDomains.join(', ')}), placing Mathematics (10 subfields) under Physical Sciences, while ILC2 isolates forms at root "a" and MSC2020 expands Mathematics to ${mscCount} concepts.`,
    },
    {
      kind: 'openalex_zero_string_theory_titles_vs_physh_and_msc2020',
      detail: `OpenAlex has ${oaStringTitleCount} topic titles matching "string theory" (collapsed into keywords), whereas APS PhySH indexes ${physhStringCount} direct concepts and MSC2020 isolates 81T30 / 83E30.`,
    },
    {
      kind: 'openalex_zero_ayurveda_titles_vs_mesh_ilc2_lcsh',
      detail: `OpenAlex has ${oaAyurvedaTitleCount} topic titles matching "ayurveda", whereas NLM MeSH holds "${meshAyurvedaLabel}" (D008515), ILC2 holds ilc:vmd, and LCSH holds sh85083119.`,
    },
    {
      kind: 'msc2020_invalid_xsd_date_literal',
      detail: 'TIBHannover mscvocab-2020.ttl contains invalid ISO literal "2021-03-xx"^^xsd:date (surfaced empirically by rdflib parse).',
    },
    {
      kind: 'endpoint_sparql_regex_timeout_vs_prefix_and_action_api',
      detail: 'Live endpoint behavior: query.wikidata.org SPARQL timed out on label VALUES queries (resolved via Action API wbsearchentities+wbgetentities); id.nlm.nih.gov SPARQL returned HTTP 500 on broad REGEX (resolved via STRSTARTS tree prefix + descriptor JSON).',
    },
  ];

  const payload = {
    unresolvedSpineExternalUris: unresolvedUris,
    empiricalStandardDiscrepancies: findings,
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    if (unresolvedUris.length > 0) process.exit(1);
    return;
  }

  console.log('=== EMPIRICAL DISCREPANCIES & URI RESOLUTION CHECK ===');
  console.log(`Unresolved spine external URIs: ${unresolvedUris.length}`);
  for (const u of unresolvedUris) console.log(`  - [BROKEN_URI] ${u.owner} -> ${u.uri}`);
  console.log(`Cross-standard discrepancies observed (${findings.length}):`);
  for (const f of findings) console.log(`  - [${f.kind}] ${f.detail}`);
  if (unresolvedUris.length > 0) process.exit(1);
}

const ctx = loadContext();
if (cmd === 'stats') handleStats(ctx);
else if (cmd === 'search') handleSearch(ctx, arg1);
else if (cmd === 'phenomenon') handlePhenomenon(ctx, arg1);
else if (cmd === 'compare') handleCompare(ctx, arg1, arg2);
else if (cmd === 'laminated') handleLaminated(ctx, arg1);
else if (cmd === 'missingness') handleMissingness(ctx);
else if (cmd === 'discrepancies') handleDiscrepancies(ctx);
else {
  console.error(`Unknown command: ${cmd}. Use stats | search | phenomenon | compare | laminated | missingness | discrepancies`);
  process.exit(1);
}
