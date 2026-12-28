#!/usr/bin/env node
/**
 * scripts/build-knowledge-index.mjs
 *
 * Streams all downloaded Pure Knowledge Organization standards in /data/knowledge-standards/
 * (including compressed .nt.gz, .obo.gz, .obo, .ttl, .xml, .csv, .json, .kif, and .zip bundles)
 * directly into one unified, offline, SQLite FTS5 Knowledge Vault:
 *   data/knowledge-standards/knowledge-index.sqlite
 *
 * Strictly uses Node built-in node:sqlite (Node v24+), zlib, readline, fs — zero external npm deps,
 * zero OOM from loading multi-GB RDF files into RAM, and atomic tmp->rename swap.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data', 'knowledge-standards');
const EXTRACTED_DIR = path.join(DATA_DIR, '_extracted');
const DB_PATH = path.join(DATA_DIR, 'knowledge-index.sqlite');
const DB_TMP = path.join(DATA_DIR, 'knowledge-index.sqlite.tmp');

function isGzipFile(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(2);
  fs.readSync(fd, buf, 0, 2, 0);
  fs.closeSync(fd);
  return buf[0] === 0x1f && buf[1] === 0x8b;
}

function createLineReader(filePath) {
  const raw = fs.createReadStream(filePath);
  const input = isGzipFile(filePath) ? raw.pipe(zlib.createGunzip()) : raw;
  input.setEncoding('utf8');
  return readline.createInterface({ input, crlfDelay: Infinity });
}

function ensureExtractedArchives() {
  const archives = [
    ['jel', path.join(DATA_DIR, 'jel', 'jel.ttl.zip')],
    ['stw', path.join(DATA_DIR, 'stw', 'stw.ttl.zip')],
    ['sweet', path.join(DATA_DIR, 'sweet', 'sweet-master.zip')],
    ['wordnet', path.join(DATA_DIR, 'wordnet', 'english-wordnet-2026-json.zip')],
  ];
  fs.mkdirSync(EXTRACTED_DIR, { recursive: true });
  for (const [key, zipPath] of archives) {
    if (!fs.existsSync(zipPath)) continue;
    const targetDir = path.join(EXTRACTED_DIR, key);
    if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) continue;
    fs.mkdirSync(targetDir, { recursive: true });
    execFileSync(
      'python',
      ['-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zipPath, targetDir],
      { cwd: ROOT, stdio: 'inherit' }
    );
  }
}

function unescapeNtLiteral(s) {
  if (!s.includes('\\')) return s;
  return s
    .replace(/\\n/g, ' ')
    .replace(/\\r/g, '')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\U([0-9a-fA-F]{8})/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function parseNtLiteralObject(objStr) {
  const m = objStr.match(/^"((?:[^"\\]|\\.)*)"(?:@([a-zA-Z-]+)|\^\^<[^>]+>)?\s*\.?$/);
  if (!m) return null;
  return { value: unescapeNtLiteral(m[1]), lang: m[2] || '' };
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

class VaultWriter {
  constructor(db) {
    this.db = db;
    this.insertConcept = db.prepare(
      'INSERT OR IGNORE INTO concepts(source, uri, notation, label, alt_labels, description, hierarchy) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    this.insertRelation = db.prepare(
      'INSERT INTO relations(source, subject_uri, predicate, object_uri) VALUES (?, ?, ?, ?)'
    );
    this.upsertSource = db.prepare(
      'INSERT OR REPLACE INTO sources(source_id, name, strata, concept_count, relation_count, artifact_path, built_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    this.conceptBuf = [];
    this.relBuf = [];
    this.counts = new Map();
  }

  bump(source, key, n = 1) {
    if (!this.counts.has(source)) this.counts.set(source, { concepts: 0, relations: 0 });
    this.counts.get(source)[key] += n;
  }

  addConcept(source, uri, notation, label, altLabels = '', description = '', hierarchy = '') {
    if (!uri || !label) return;
    this.conceptBuf.push([source, uri, notation || null, label, altLabels || null, description || null, hierarchy || null]);
    this.bump(source, 'concepts');
    if (this.conceptBuf.length >= 5000) this.flushConcepts();
  }

  addRelation(source, subj, pred, obj) {
    if (!subj || !pred || !obj) return;
    this.relBuf.push([source, subj, pred, obj]);
    this.bump(source, 'relations');
    if (this.relBuf.length >= 10000) this.flushRelations();
  }

  flushConcepts() {
    if (!this.conceptBuf.length) return;
    this.db.exec('BEGIN');
    for (const row of this.conceptBuf) this.insertConcept.run(...row);
    this.db.exec('COMMIT');
    this.conceptBuf.length = 0;
  }

  flushRelations() {
    if (!this.relBuf.length) return;
    this.db.exec('BEGIN');
    for (const row of this.relBuf) this.insertRelation.run(...row);
    this.db.exec('COMMIT');
    this.relBuf.length = 0;
  }

  flushAll() {
    this.flushConcepts();
    this.flushRelations();
  }

  registerSource(sourceId, name, strata, artifactPath) {
    this.flushAll();
    const stat = this.counts.get(sourceId) || { concepts: 0, relations: 0 };
    this.upsertSource.run(sourceId, name, strata, stat.concepts, stat.relations, artifactPath, new Date().toISOString());
    console.log(`  [vault] ${sourceId.padEnd(14)} -> concepts=${String(stat.concepts).padStart(7)}, relations=${String(stat.relations).padStart(7)} (${strata})`);
  }
}

function indexBfoAndDolce(vault) {
  const bfoPath = path.join(DATA_DIR, 'bfo-2020', 'bfo-core.ttl');
  if (fs.existsSync(bfoPath)) {
    const raw = fs.readFileSync(bfoPath, 'utf8');
    let cur = null;
    let label = null;
    let def = null;
    const flush = () => {
      if (cur && label) vault.addConcept('bfo', cur, cur.split('/').pop(), label, '', def || '', 'Upper Realist Ontology');
      cur = null;
      label = null;
      def = null;
    };
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^<(http:\/\/purl\.obolibrary\.org\/obo\/BFO_\d+)>\s+/);
      if (m) {
        flush();
        cur = m[1];
      }
      if (cur) {
        const lm = line.match(/rdfs:label\s+"([^"]+)"(?:@en)?/);
        if (lm) label = lm[1];
        const dm = line.match(/skos:definition\s+"([^"]+)"(?:@en)?/);
        if (dm) def = dm[1];
        const sc = line.match(/rdfs:subClassOf\s+<(http:\/\/purl\.obolibrary\.org\/obo\/BFO_\d+)>/);
        if (sc) vault.addRelation('bfo', cur, 'subClassOf', sc[1]);
        if (line.trim().endsWith('.')) flush();
      }
    }
    flush();
    vault.registerSource('bfo', 'BFO 2020 (ISO/IEC 21838-2)', 'stratum-0,stratum-5', 'bfo-2020/bfo-core.ttl');
  }

  for (const [sid, relPath, ns] of [
    ['dolce_basic', 'dolce/DOLCEbasic.owl', 'https://w3id.org/DOLCE/OWL/DOLCEbasic#'],
    ['dolce_epistemic', 'dolce/DOLCEepistemic.owl', 'https://w3id.org/DOLCE/OWL/DOLCEepistemic#'],
  ]) {
    const fp = path.join(DATA_DIR, relPath);
    if (!fs.existsSync(fp)) continue;
    const raw = fs.readFileSync(fp, 'utf8');
    const seen = new Set();
    const classBlocks = raw.matchAll(/<owl:(?:Class|ObjectProperty)\s+rdf:about="([^"]+)"[\s\S]*?(?:<\/owl:(?:Class|ObjectProperty)>|\/>)/g);
    for (const m of classBlocks) {
      let uri = m[1];
      if (!uri.startsWith('http')) uri = ns + uri.replace(/^#/, '');
      const body = m[0];
      const lbl = body.match(/<rdfs:label[^>]*>([^<]+)<\/rdfs:label>/i)?.[1] || uri.split('#').pop();
      const cmt = body.match(/<rdfs:comment[^>]*>([^<]+)<\/rdfs:comment>/i)?.[1] || '';
      if (!seen.has(uri)) {
        seen.add(uri);
        vault.addConcept(sid, uri, uri.split('#').pop(), lbl.trim(), '', cmt.replace(/\s+/g, ' ').trim(), 'Epistemic/Descriptive Upper');
      }
      for (const sc of body.matchAll(/<rdfs:subClassOf\s+rdf:resource="([^"]+)"/g)) {
        const tgt = sc[1].startsWith('http') ? sc[1] : ns + sc[1].replace(/^#/, '');
        vault.addRelation(sid, uri, 'subClassOf', tgt);
      }
    }
    vault.registerSource(sid, sid === 'dolce_basic' ? 'DOLCEbasic OWL' : 'DOLCEepistemic OWL', 'stratum-0,stratum-5', relPath);
  }
}

function indexSumo(vault) {
  const docs = new Map();
  const classes = new Set();
  for (const fname of ['Merge.kif', 'Mid-level-ontology.kif']) {
    const fp = path.join(DATA_DIR, 'sumo', fname);
    if (!fs.existsSync(fp)) continue;
    const raw = fs.readFileSync(fp, 'utf8');
    for (const m of raw.matchAll(/\(subclass\s+([A-Za-z0-9_-]+)\s+([A-Za-z0-9_-]+)\)/g)) {
      classes.add(m[1]);
      classes.add(m[2]);
      vault.addRelation('sumo', `http://www.ontologyportal.org/SUMO.owl#${m[1]}`, 'subClassOf', `http://www.ontologyportal.org/SUMO.owl#${m[2]}`);
    }
    for (const m of raw.matchAll(/\(documentation\s+([A-Za-z0-9_-]+)\s+EnglishLanguage\s+"([^"]{1,600})"\)/g)) {
      if (!docs.has(m[1])) docs.set(m[1], m[2].replace(/\s+/g, ' ').trim());
    }
  }
  for (const cls of classes) {
    vault.addConcept(
      'sumo',
      `http://www.ontologyportal.org/SUMO.owl#${cls}`,
      cls,
      cls,
      cls.replace(/([a-z])([A-Z])/g, '$1 $2'),
      docs.get(cls) || '',
      'IEEE SUMO'
    );
  }
  vault.registerSource('sumo', 'IEEE SUMO Upper & Mid-Level', 'stratum-1,stratum-4b,stratum-5', 'sumo/Merge.kif');
}

function indexIlc2(vault) {
  const fp = path.join(DATA_DIR, 'ilc2', 'ILC2.ttl');
  if (!fs.existsSync(fp)) return;
  const raw = fs.readFileSync(fp, 'utf8');
  let cur = null;
  let isConcept = false;
  let pref = null;
  let notation = null;
  const alts = [];
  const broader = [];
  const flush = () => {
    if (cur && isConcept) {
      vault.addConcept('ilc2', cur, notation, pref || cur.split('/').pop(), alts.join(' | '), '', 'ILC2 Integrative Levels');
      for (const b of broader) vault.addRelation('ilc2', cur, 'broader', b);
    }
    cur = null;
    isConcept = false;
    pref = null;
    notation = null;
    alts.length = 0;
    broader.length = 0;
  };
  for (const line of raw.split(/\r?\n/)) {
    const s = line.match(/^<(http:\/\/www\.iskoi\.org\/ilc\/2\/[^>]+)>\s+(.*)$/);
    if (s) {
      flush();
      cur = s[1];
      isConcept = s[2].includes('skos:Concept') || s[2].includes('skos/core#Concept');
    }
    if (cur) {
      if (line.includes('skos:Concept') || line.includes('skos/core#Concept')) isConcept = true;
      const pm = line.match(/(?:skos:prefLabel|<http:\/\/www\.w3\.org\/2004\/02\/skos\/core#prefLabel>)\s+"([^"]+)"(?:@en)?/);
      if (pm && !pref) pref = pm[1];
      const am = line.match(/(?:skos:altLabel|<http:\/\/www\.w3\.org\/2004\/02\/skos\/core#altLabel>)\s+"([^"]+)"/);
      if (am) alts.push(am[1]);
      const nm = line.match(/(?:skos:notation|<http:\/\/www\.w3\.org\/2004\/02\/skos\/core#notation>)\s+"([^"]+)"/);
      if (nm && !notation) notation = nm[1];
      const bm = line.match(/(?:skos:broader|<http:\/\/www\.w3\.org\/2004\/02\/skos\/core#broader>)\s+<(http:\/\/www\.iskoi\.org\/ilc\/2\/[^>]+)>/);
      if (bm) broader.push(bm[1]);
      if (line.trim().endsWith('.')) flush();
    }
  }
  flush();
  vault.registerSource('ilc2', 'ILC2 SKOS (Integrative Levels Classification)', 'stratum-0..stratum-5', 'ilc2/ILC2.ttl');
}

function indexMsc2020(vault) {
  const fp = path.join(DATA_DIR, 'msc2020', 'msc-2020-suggestion4.ttl');
  if (!fs.existsSync(fp)) return;
  const raw = fs.readFileSync(fp, 'utf8');
  let cur = null;
  let pref = null;
  let notation = null;
  const broader = [];
  const flush = () => {
    if (cur) {
      vault.addConcept('msc2020', cur, notation, pref || notation || cur.split('/').pop(), '', '', 'Mathematics Subject Classification 2020');
      for (const b of broader) vault.addRelation('msc2020', cur, 'broader', b);
    }
    cur = null;
    pref = null;
    notation = null;
    broader.length = 0;
  };
  for (const line of raw.split(/\r?\n/)) {
    const s = line.match(/^<(http:\/\/msc2020\.org\/resources\/MSC\/msc2020\/[^>]+)>\s/);
    if (s) {
      flush();
      cur = s[1];
      notation = cur.split('/').pop();
    }
    if (cur) {
      const pm = line.match(/skos:prefLabel\s+"([^"]+)"(?:@en)?/);
      if (pm && !pref) pref = pm[1];
      const nm = line.match(/skos:notation\s+"([^"]+)"/);
      if (nm) notation = nm[1];
      const bm = line.match(/skos:broader\s+<(http:\/\/msc2020\.org\/resources\/MSC\/msc2020\/[^>]+)>/);
      if (bm) broader.push(bm[1]);
      if (line.trim().endsWith('.')) flush();
    }
  }
  flush();
  vault.registerSource('msc2020', 'MSC2020 Math SKOS', 'stratum-0,stratum-4c', 'msc2020/msc-2020-suggestion4.ttl');
}

function indexPhysh(vault) {
  const fp = path.join(DATA_DIR, 'physh', 'physh_skos_compat.ttl');
  if (!fs.existsSync(fp)) return;
  const raw = fs.readFileSync(fp, 'utf8');
  let cur = null;
  let isConcept = false;
  let pref = null;
  const alts = [];
  const broader = [];
  const flush = () => {
    if (cur && isConcept) {
      vault.addConcept('physh', cur, cur.split('/').pop(), pref || cur.split('/').pop(), alts.join(' | '), '', 'APS Physics Subject Headings');
      for (const b of broader) vault.addRelation('physh', cur, 'broader', b);
    }
    cur = null;
    isConcept = false;
    pref = null;
    alts.length = 0;
    broader.length = 0;
  };
  for (const line of raw.split(/\r?\n/)) {
    const pm = line.match(/^physh:([0-9a-f-]+)\s+(.*)$/i);
    const fm = !pm ? line.match(/^<(https:\/\/doi\.org\/10\.29172\/[^>]+)>\s+(.*)$/i) : null;
    if (pm) {
      flush();
      cur = `https://doi.org/10.29172/${pm[1]}`;
      isConcept = pm[2].includes('skos:Concept');
    } else if (fm) {
      flush();
      cur = fm[1];
      isConcept = fm[2].includes('skos:Concept');
    }
    if (cur) {
      if (line.includes('skos:Concept')) isConcept = true;
      const lbl = line.match(/(?:skos:prefLabel|physh_rdf:prefLabel)\s+"([^"]+)"/);
      if (lbl && !pref) pref = lbl[1];
      const alt = line.match(/skos:altLabel\s+"([^"]+)"/);
      if (alt) alts.push(alt[1]);
      for (const b of line.matchAll(/skos:broader\s+physh:([0-9a-f-]+)/gi)) {
        broader.push(`https://doi.org/10.29172/${b[1]}`);
      }
      if (line.trim().endsWith('.')) flush();
    }
  }
  flush();
  vault.registerSource('physh', 'APS Physics Subject Headings (PhySH)', 'stratum-1', 'physh/physh_skos_compat.ttl');
}

function indexAcmCcs(vault) {
  const fp = path.join(DATA_DIR, 'acm-ccs', 'acm_ccs2012.xml');
  if (!fs.existsSync(fp)) return;
  const raw = fs.readFileSync(fp, 'utf8');
  for (const m of raw.matchAll(/<skos:Concept\s+rdf:about="([^"]+)">([\s\S]*?)<\/skos:Concept>/g)) {
    const id = m[1];
    const uri = `https://dl.acm.org/ccs#${id}`;
    const body = m[2];
    const pref = body.match(/<skos:prefLabel[^>]*>([^<]+)<\/skos:prefLabel>/)?.[1]?.trim();
    const alts = [...body.matchAll(/<skos:altLabel[^>]*>([^<]+)<\/skos:altLabel>/g)].map((x) => x[1].trim());
    vault.addConcept('acm_ccs', uri, id, pref || id, alts.join(' | '), '', 'ACM Computing Classification System 2012');
    for (const n of body.matchAll(/<skos:narrower\s+rdf:resource="([^"]+)"/g)) {
      vault.addRelation('acm_ccs', uri, 'narrower', `https://dl.acm.org/ccs#${n[1]}`);
    }
    for (const b of body.matchAll(/<skos:broader\s+rdf:resource="([^"]+)"/g)) {
      vault.addRelation('acm_ccs', uri, 'broader', `https://dl.acm.org/ccs#${b[1]}`);
    }
  }
  vault.registerSource('acm_ccs', 'ACM CCS 2012 SKOS', 'stratum-0', 'acm-ccs/acm_ccs2012.xml');
}

function indexOpenAlex(vault) {
  for (const [tier, file] of [
    ['domain', 'domains.json'],
    ['field', 'fields.json'],
    ['subfield', 'subfields.json'],
    ['topic', 'topics.json'],
  ]) {
    const fp = path.join(DATA_DIR, 'openalex', file);
    if (!fs.existsSync(fp)) continue;
    const arr = JSON.parse(fs.readFileSync(fp, 'utf8'));
    for (const entry of arr) {
      const hierarchy = entry.field?.display_name
        ? `${entry.domain?.display_name || ''} -> ${entry.field.display_name} -> ${entry.subfield?.display_name || ''}`.replace(/^ -> /, '')
        : entry.domain?.display_name || tier;
      vault.addConcept(
        'openalex',
        entry.id,
        tier,
        entry.display_name,
        Array.isArray(entry.keywords) ? entry.keywords.join(' | ') : '',
        entry.description || '',
        hierarchy
      );
      if (entry.subfield?.id) vault.addRelation('openalex', entry.id, 'broader', entry.subfield.id);
      else if (entry.field?.id) vault.addRelation('openalex', entry.id, 'broader', entry.field.id);
      else if (entry.domain?.id) vault.addRelation('openalex', entry.id, 'broader', entry.domain.id);
    }
  }
  vault.registerSource('openalex', 'OpenAlex 4-Tier Research Taxonomy', 'stratum-1,stratum-2,stratum-3,stratum-4c,stratum-4e', 'openalex/topics.json');
}

function indexIscedF(vault) {
  const fp = path.join(DATA_DIR, 'isced-f', 'isced-f-2013.json');
  if (!fs.existsSync(fp)) return;
  const data = JSON.parse(fs.readFileSync(fp, 'utf8'));
  for (const b of data.results?.bindings || []) {
    const uri = b.concept?.value;
    const notation = b.notation?.value || '';
    const label = b.label?.value || '';
    if (!uri || !label) continue;
    vault.addConcept('isced_f', uri, notation, label, '', '', 'UNESCO ISCED-F 2013');
    if (b.broader?.value) vault.addRelation('isced_f', uri, 'broader', b.broader.value);
  }
  vault.registerSource('isced_f', 'UNESCO ISCED-F 2013', 'stratum-4c', 'isced-f/isced-f-2013.json');
}

async function indexGlottolog(vault) {
  const fp = path.join(DATA_DIR, 'glottolog', 'languages.csv');
  if (!fs.existsSync(fp)) return;
  const rl = readline.createInterface({ input: fs.createReadStream(fp, { encoding: 'utf8' }), crlfDelay: Infinity });
  let idx = null;
  for await (const line of rl) {
    if (!line.trim()) continue;
    const cols = splitCsvLine(line);
    if (!idx) {
      idx = Object.fromEntries(cols.map((h, i) => [h.trim(), i]));
      continue;
    }
    const id = cols[idx.ID];
    const name = cols[idx.Name];
    if (!id || !name) continue;
    const uri = `https://glottolog.org/resource/languoid/id/${id}`;
    const iso = cols[idx.ISO639P3code] || '';
    const level = cols[idx.Level] || '';
    const macro = cols[idx.Macroarea] || '';
    const fam = cols[idx.Family_ID] || '';
    vault.addConcept('glottolog', uri, id, name, iso, `${level} | ${macro}`, macro);
    if (fam) vault.addRelation('glottolog', uri, 'inFamily', `https://glottolog.org/resource/languoid/id/${fam}`);
  }
  vault.registerSource('glottolog', 'Glottolog CLDF Languoids', 'stratum-4b,stratum-4d', 'glottolog/languages.csv');
}

async function indexObo(vault, sourceId, name, strata, relPath) {
  const fp = path.join(DATA_DIR, relPath);
  if (!fs.existsSync(fp)) return;
  const rl = createLineReader(fp);
  let inTerm = false;
  let id = null;
  let label = null;
  let def = '';
  let ns = '';
  let obsolete = false;
  const syns = [];
  const parents = [];

  const flush = () => {
    if (inTerm && id && label && !obsolete) {
      const uri = `http://purl.obolibrary.org/obo/${id.replace(':', '_')}`;
      vault.addConcept(sourceId, uri, id, label, syns.join(' | '), def, ns);
      for (const p of parents) {
        vault.addRelation(sourceId, uri, 'is_a', `http://purl.obolibrary.org/obo/${p.replace(':', '_')}`);
      }
    }
    inTerm = false;
    id = null;
    label = null;
    def = '';
    ns = '';
    obsolete = false;
    syns.length = 0;
    parents.length = 0;
  };

  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed === '[Term]') {
      flush();
      inTerm = true;
      continue;
    }
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      flush();
      continue;
    }
    if (!inTerm) continue;
    if (trimmed.startsWith('id: ')) id = trimmed.slice(4).trim();
    else if (trimmed.startsWith('name: ')) label = trimmed.slice(6).trim();
    else if (trimmed.startsWith('namespace: ')) ns = trimmed.slice(11).trim();
    else if (trimmed === 'is_obsolete: true') obsolete = true;
    else if (trimmed.startsWith('def: ')) {
      const dm = trimmed.match(/^def:\s+"((?:[^"\\]|\\.)*)"/);
      if (dm) def = dm[1].replace(/\\"/g, '"');
    } else if (trimmed.startsWith('synonym: ')) {
      const sm = trimmed.match(/^synonym:\s+"((?:[^"\\]|\\.)*)"/);
      if (sm && syns.length < 15) syns.push(sm[1].replace(/\\"/g, '"'));
    } else if (trimmed.startsWith('is_a: ')) {
      const pm = trimmed.slice(6).split('!')[0].trim();
      if (pm) parents.push(pm);
    }
  }
  flush();
  vault.registerSource(sourceId, name, strata, relPath);
}

function indexZbwSkos(vault, sourceId, name, strata, ttlPath, baseUri) {
  if (!fs.existsSync(ttlPath)) return;
  const raw = fs.readFileSync(ttlPath, 'utf8');
  let cur = null;
  let blockLines = [];

  const flush = () => {
    if (!cur) return;
    const rawBlock = blockLines.join('\n');
    if (!/\ba\s+[^\.;]*skos:Concept\b/.test(rawBlock)) {
      cur = null;
      blockLines = [];
      return;
    }
    const resolveUri = (ref) => {
      if (ref.startsWith('http://') || ref.startsWith('https://')) return ref;
      if (ref.startsWith('../')) return new URL(ref, baseUri).href;
      return baseUri + ref.replace(/^\/+/, '');
    };
    const uri = resolveUri(cur);
    const notation = rawBlock.match(/skos:notation\s+"([^"]+)"/)?.[1] || '';

    const extractByPredicate = (pred) => {
      const secMatch = rawBlock.match(new RegExp(`(?:^|\\n)\\s*${pred}\\s+([\\s\\S]*?)(?=\\s*[;\\.]\\s*(?:\\n|$))`));
      if (!secMatch) return { en: [], other: [] };
      const en = [];
      const other = [];
      for (const m of secMatch[1].matchAll(/"((?:[^"\\]|\\.)*)"(?:@([a-z-]+))?/gi)) {
        const val = m[1].replace(/\\"/g, '"');
        const lang = (m[2] || '').toLowerCase();
        if (lang === 'en' || lang === '') en.push(val);
        else other.push(`${val} (${lang})`);
      }
      return { en, other };
    };

    const prefs = extractByPredicate('skos:prefLabel');
    const alts = extractByPredicate('skos:altLabel');
    const primaryLabel = prefs.en[0] || prefs.other[0] || alts.en[0] || uri.split(/[#/]/).pop();
    const allAlts = [...prefs.en.slice(1), ...prefs.other, ...alts.en, ...alts.other.slice(0, 6)];

    vault.addConcept(sourceId, uri, notation, primaryLabel, [...new Set(allAlts)].join(' | '), '', name);

    for (const relPred of ['skos:broader', 'skos:narrower', 'skos:related']) {
      const m = rawBlock.match(new RegExp(`(?:^|\\n)\\s*${relPred}\\s+([\\s\\S]*?)(?=\\s*[;\\.]\\s*(?:\\n|$))`));
      if (m) {
        for (const u of m[1].matchAll(/<([^>]+)>/g)) {
          vault.addRelation(sourceId, uri, relPred.replace('skos:', ''), resolveUri(u[1]));
        }
      }
    }
    cur = null;
    blockLines = [];
  };

  for (const line of raw.split(/\r?\n/)) {
    const start = line.match(/^<([^>]+)>\s*(.*)$/);
    if (start && !cur && !line.startsWith('@')) {
      cur = start[1];
      blockLines.push(start[2] || '');
      if (/\.\s*$/.test(line.trim())) flush();
      continue;
    }
    if (cur) {
      blockLines.push(line.trim());
      if (/\.\s*$/.test(line.trim()) && !/"""\s*$/.test(line.trim())) flush();
    }
  }
  flush();
  vault.registerSource(sourceId, name, strata, path.relative(DATA_DIR, ttlPath).replace(/\\/g, '/'));
}

function indexSweet(vault) {
  const srcDir = path.join(EXTRACTED_DIR, 'sweet', 'sweet-master', 'src');
  if (!fs.existsSync(srcDir)) return;
  const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.ttl'));
  for (const f of files) {
    const raw = fs.readFileSync(path.join(srcDir, f), 'utf8').replace(/\r\n/g, '\n');
    const prefixes = {};
    for (const pm of raw.matchAll(/^@prefix\s+([A-Za-z0-9_-]*):\s+<([^>]+)>\s+\./gm)) {
      prefixes[pm[1]] = pm[2];
    }
    const resolvePrefixed = (tok) => {
      if (tok.startsWith('<') && tok.endsWith('>')) return tok.slice(1, -1);
      const idx = tok.indexOf(':');
      if (idx === -1) return tok;
      const p = tok.slice(0, idx);
      const rest = tok.slice(idx + 1);
      return prefixes[p] ? `${prefixes[p]}${rest}` : tok;
    };
    for (const m of raw.matchAll(/^([A-Za-z0-9_-]+:[A-Za-z0-9_-]+|<[^>]+>)\s+rdf:type\s+owl:Class([\s\S]*?)\.\s*$/gm)) {
      const uri = resolvePrefixed(m[1]);
      const body = m[2];
      const lbl = body.match(/rdfs:label\s+"([^"]+)"(?:@en)?/)?.[1] || uri.split(/[#/]/).pop().replace(/([a-z])([A-Z])/g, '$1 $2');
      const cmt = body.match(/rdfs:comment\s+"((?:[^"\\]|\\.)*)"/)?.[1] || '';
      vault.addConcept('sweet', uri, f.replace('.ttl', ''), lbl, '', cmt.replace(/\s+/g, ' '), `NASA SWEET (${f.replace('.ttl', '')})`);
      for (const sc of body.matchAll(/rdfs:subClassOf\s+([A-Za-z0-9_-]+:[A-Za-z0-9_-]+|<[^>]+>)/g)) {
        vault.addRelation('sweet', uri, 'subClassOf', resolvePrefixed(sc[1]));
      }
    }
  }
  vault.registerSource('sweet', 'NASA / ESIPFed SWEET Earth Ontology', 'stratum-1,stratum-4e', 'sweet/sweet-master.zip');
}

function indexWordNet(vault) {
  const wnDir = path.join(EXTRACTED_DIR, 'wordnet', 'src', 'yaml');
  if (!fs.existsSync(wnDir)) return;
  const files = fs.readdirSync(wnDir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const obj = JSON.parse(fs.readFileSync(path.join(wnDir, f), 'utf8'));
    for (const [synId, data] of Object.entries(obj)) {
      if (!data || !Array.isArray(data.members) || !data.members.length) continue;
      const uri = `https://en-word.net/id/${synId}`;
      const label = data.members[0];
      const alts = data.members.slice(1).join(' | ');
      const def = Array.isArray(data.definition) ? data.definition.join(' ') : String(data.definition || '');
      vault.addConcept('wordnet', uri, `${data.partOfSpeech || ''} ${synId}`.trim(), label, alts, def, `WordNet (${f.replace('.json', '')})`);
      for (const h of data.hypernym || []) {
        vault.addRelation('wordnet', uri, 'hypernym', `https://en-word.net/id/${h}`);
      }
      for (const s of data.similar || []) {
        vault.addRelation('wordnet', uri, 'similar', `https://en-word.net/id/${s}`);
      }
    }
  }
  vault.registerSource('wordnet', 'Open English WordNet 2026', 'stratum-3,stratum-4a,stratum-4b,stratum-5', 'wordnet/english-wordnet-2026-json.zip');
}

async function indexMeshFull(vault) {
  const fp = path.join(DATA_DIR, 'mesh', 'mesh.nt.gz');
  if (!fs.existsSync(fp)) return;
  const map = new Map();
  const rels = [];
  const rl = createLineReader(fp);
  for await (const line of rl) {
    const m = line.match(/^<(http:\/\/id\.nlm\.nih\.gov\/mesh\/([DCQ]\d+))>\t<([^>]+)>\t(.+)$/);
    if (!m) continue;
    const [, uri, code, pred, rawObj] = m;
    const shortPred = pred.split(/[#/]/).pop();
    if (!map.has(uri)) map.set(uri, { code, label: '', trees: [], notes: [] });
    const rec = map.get(uri);
    if (shortPred === 'label' || shortPred === 'prefLabel') {
      const lit = parseNtLiteralObject(rawObj);
      if (lit && (!lit.lang || lit.lang === 'en') && !rec.label) rec.label = lit.value;
    } else if (shortPred === 'scopeNote' || shortPred === 'onlineNote') {
      const lit = parseNtLiteralObject(rawObj);
      if (lit && rec.notes.length < 2) rec.notes.push(lit.value);
    } else if (shortPred === 'treeNumber') {
      const um = rawObj.match(/^<http:\/\/id\.nlm\.nih\.gov\/mesh\/([^>]+)>/);
      if (um && rec.trees.length < 8) rec.trees.push(um[1]);
    } else if (shortPred === 'broaderDescriptor') {
      const um = rawObj.match(/^<(http:\/\/id\.nlm\.nih\.gov\/mesh\/[DCQ]\d+)>/);
      if (um) rels.push([uri, 'broaderDescriptor', um[1]]);
    }
  }
  for (const [uri, rec] of map) {
    if (!rec.label) continue;
    vault.addConcept('mesh_full', uri, `${rec.code}${rec.trees.length ? ` [${rec.trees.join(', ')}]` : ''}`, rec.label, '', rec.notes.join(' | '), 'NLM MeSH RDF Full');
  }
  for (const [s, p, o] of rels) vault.addRelation('mesh_full', s, p, o);
  map.clear();
  rels.length = 0;
  vault.registerSource('mesh_full', 'NLM MeSH Full RDF', 'stratum-2,stratum-3,stratum-4a', 'mesh/mesh.nt.gz');
}

async function indexLcshFull(vault) {
  const fullPath = path.join(DATA_DIR, 'lcsh', 'subjects.skosrdf.nt.gz');
  if (fs.existsSync(fullPath) && fs.statSync(fullPath).size > 0) {
    const map = new Map();
    const rels = [];
    const rl = createLineReader(fullPath);
    for await (const line of rl) {
      const m = line.match(/^<(http:\/\/id\.loc\.gov\/authorities\/subjects\/[a-z0-9]+)>\s+<([^>]+)>\s+(.+)$/i);
      if (!m) continue;
      const [, uri, pred, rawObj] = m;
      const shortPred = pred.split(/[#/]/).pop();
      if (!map.has(uri)) map.set(uri, { label: '', alts: [], notes: [] });
      const rec = map.get(uri);
      if (shortPred === 'prefLabel') {
        const lit = parseNtLiteralObject(rawObj);
        if (lit && (!lit.lang || lit.lang.startsWith('en'))) rec.label = lit.value;
      } else if (shortPred === 'altLabel') {
        const lit = parseNtLiteralObject(rawObj);
        if (lit && (!lit.lang || lit.lang.startsWith('en')) && rec.alts.length < 10) rec.alts.push(lit.value);
      } else if (shortPred === 'scopeNote' || shortPred === 'note') {
        const lit = parseNtLiteralObject(rawObj);
        if (lit && rec.notes.length < 2) rec.notes.push(lit.value);
      } else if (shortPred === 'broader' || shortPred === 'related') {
        const um = rawObj.match(/^<(http:\/\/id\.loc\.gov\/authorities\/subjects\/[a-z0-9]+)>/i);
        if (um) rels.push([uri, shortPred, um[1]]);
      }
    }
    for (const [uri, rec] of map) {
      if (!rec.label) continue;
      vault.addConcept('lcsh_full', uri, uri.split('/').pop(), rec.label, rec.alts.join(' | '), rec.notes.join(' | '), 'Library of Congress Subject Headings');
    }
    for (const [s, p, o] of rels) vault.addRelation('lcsh_full', s, p, o);
    map.clear();
    rels.length = 0;
    vault.registerSource('lcsh_full', 'Library of Congress LCSH Full SKOS/RDF', 'stratum-3,stratum-4a,stratum-4b,stratum-4c,stratum-4d,stratum-5', 'lcsh/subjects.skosrdf.nt.gz');
    return;
  }

  const slicePath = path.join(DATA_DIR, 'lcsh', 'subjects-slice.json');
  if (fs.existsSync(slicePath)) {
    for (const item of JSON.parse(fs.readFileSync(slicePath, 'utf8'))) {
      vault.addConcept('lcsh_slice', item.uri, item.uri.split('/').pop(), item.label, '', item.matchedQuery || '', 'LOC LCSH Slice');
    }
    vault.registerSource('lcsh_slice', 'LOC LCSH Targeted Slice', 'stratum-4b,stratum-5', 'lcsh/subjects-slice.json');
  }
}

function indexWikidataSlice(vault) {
  const fp = path.join(DATA_DIR, 'wikidata', 'benchmark-concepts.json');
  if (!fs.existsSync(fp)) return;
  for (const w of JSON.parse(fs.readFileSync(fp, 'utf8'))) {
    const alts = [w.labelSi ? `si:${w.labelSi}` : '', w.labelTa ? `ta:${w.labelTa}` : '', w.matchedQuery || ''].filter(Boolean).join(' | ');
    vault.addConcept('wikidata_slice', w.uri, w.qid, w.labelEn || w.qid, alts, w.descriptionEn || '', 'Wikidata Multilingual Slice');
  }
  vault.registerSource('wikidata_slice', 'Wikidata Multilingual Benchmark Slice', 'stratum-4b,stratum-5', 'wikidata/benchmark-concepts.json');
}

async function main() {
  const t0 = Date.now();
  console.log('Ensuring zip archives are unpacked under data/knowledge-standards/_extracted/...');
  ensureExtractedArchives();

  if (fs.existsSync(DB_TMP)) fs.rmSync(DB_TMP, { force: true });
  const db = new DatabaseSync(DB_TMP);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = OFF;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -131072;

    CREATE TABLE sources (
      source_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      strata TEXT NOT NULL,
      concept_count INTEGER NOT NULL,
      relation_count INTEGER NOT NULL,
      artifact_path TEXT NOT NULL,
      built_at TEXT NOT NULL
    );

    CREATE TABLE concepts (
      id INTEGER PRIMARY KEY,
      source TEXT NOT NULL,
      uri TEXT NOT NULL,
      notation TEXT,
      label TEXT NOT NULL,
      alt_labels TEXT,
      description TEXT,
      hierarchy TEXT,
      UNIQUE(source, uri)
    );

    CREATE TABLE relations (
      source TEXT NOT NULL,
      subject_uri TEXT NOT NULL,
      predicate TEXT NOT NULL,
      object_uri TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE concepts_fts USING fts5(
      label,
      alt_labels,
      description,
      notation,
      content='concepts',
      content_rowid='id',
      tokenize='porter unicode61'
    );
  `);

  const vault = new VaultWriter(db);
  console.log('Streaming local knowledge standards into SQLite FTS5 Vault...');

  indexBfoAndDolce(vault);
  indexSumo(vault);
  indexIlc2(vault);
  indexMsc2020(vault);
  indexPhysh(vault);
  indexAcmCcs(vault);
  indexOpenAlex(vault);
  indexIscedF(vault);
  await indexGlottolog(vault);
  await indexObo(vault, 'chebi', 'ChEBI Lite (Chemistry)', 'stratum-1,stratum-2', path.join('chebi', 'chebi_lite.obo.gz'));
  await indexObo(vault, 'go', 'Gene Ontology (go-basic)', 'stratum-2', path.join('go', 'go-basic.obo'));
  await indexObo(vault, 'envo', 'ENVO Environment Ontology', 'stratum-2,stratum-4e', path.join('envo', 'envo-basic.obo'));
  indexZbwSkos(vault, 'jel', 'ZBW JEL Classification', 'stratum-4c', path.join(EXTRACTED_DIR, 'jel', 'jel.ttl'), 'http://zbw.eu/beta/external_identifiers/jel');
  indexZbwSkos(vault, 'stw', 'ZBW STW Economics Thesaurus', 'stratum-4c,stratum-4d', path.join(EXTRACTED_DIR, 'stw', 'stw.ttl'), 'http://zbw.eu/stw/');
  indexSweet(vault);
  indexWordNet(vault);
  await indexMeshFull(vault);
  await indexLcshFull(vault);
  indexWikidataSlice(vault);

  console.log('Building B-tree indexes & FTS5 porter index...');
  db.exec(`
    CREATE INDEX idx_concepts_uri ON concepts(uri);
    CREATE INDEX idx_concepts_source ON concepts(source);
    CREATE INDEX idx_rel_subj ON relations(subject_uri);
    CREATE INDEX idx_rel_obj ON relations(object_uri);
    INSERT INTO concepts_fts(concepts_fts) VALUES('rebuild');
    INSERT INTO concepts_fts(concepts_fts) VALUES('optimize');
    PRAGMA journal_mode = DELETE;
    PRAGMA synchronous = FULL;
  `);

  const summary = db.prepare('SELECT COUNT(*) AS concepts FROM concepts').get();
  const relSummary = db.prepare('SELECT COUNT(*) AS relations FROM relations').get();
  db.close();

  fs.renameSync(DB_TMP, DB_PATH);
  const bytes = fs.statSync(DB_PATH).size;
  console.log(`Built ${path.relative(ROOT, DB_PATH)} cleanly in ${((Date.now() - t0) / 1000).toFixed(1)}s (${summary.concepts} concepts, ${relSummary.relations} relations, ${(bytes / (1024 * 1024)).toFixed(1)} MB).`);
}

main();
