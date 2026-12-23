#!/usr/bin/env node
/**
 * scripts/fetch-knowledge-standards.mjs
 *
 * Reproducibly downloads authoritative upstream Knowledge Organization files
 * into gitignored data/knowledge-standards/ and records URLs, sizes, statuses,
 * and SHA-256 digests in docs/architecture/ontology/external/knowledge-standards-manifest.json.
 *
 * Strictly zero invention and zero dependency on local app databases.
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildKnowledgeStandardsReceipt, readFlagValue, writeReceiptFile } from './lib/haha-receipt.mjs';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const OUT_DIR = path.join(ROOT, 'data', 'knowledge-standards');
const MANIFEST_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'external', 'knowledge-standards-manifest.json');
const REFRESH = process.argv.includes('--refresh');
const RECEIPT_PATH = readFlagValue(process.argv, '--receipt');
const RECEIPT_ONLY_PATH = readFlagValue(process.argv, '--receipt-only');

const HEADERS = {
  'User-Agent': 'EdLove-PureKnowledgeOrg/1.0 (https://github.com/NeevSK/EdLove)',
};

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, digest: hash.digest('hex') };
}

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 20000) {
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { ...HEADERS, ...(opts.headers || {}) },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      return res;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function downloadRangeParallel({ id, system, url, absPath, tmpPath, concurrency = 16, chunkSize = 1024 * 1024, timeoutMs = 900000 }) {
  const head = await fetchWithTimeout(url, { method: 'HEAD' }, 20000);
  if (!head.ok) return null;
  const finalUrl = head.url || url;
  const totalBytes = Number(head.headers.get('content-length') || 0);
  const acceptRanges = (head.headers.get('accept-ranges') || '').toLowerCase();
  if (!totalBytes || acceptRanges !== 'bytes') return null;

  const chunks = [];
  for (let start = 0; start < totalBytes; start += chunkSize) {
    const end = Math.min(totalBytes - 1, start + chunkSize - 1);
    chunks.push({ start, end });
  }

  const fh = await fs.promises.open(tmpPath, 'w');
  let nextIdx = 0;
  const deadline = Date.now() + timeoutMs;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= chunks.length) return;
      const { start, end } = chunks[idx];
      let lastErr;
      for (let attempt = 1; attempt <= 4; attempt++) {
        if (Date.now() > deadline) throw new Error('Parallel range download deadline exceeded');
        try {
          const r = await fetch(finalUrl, {
            headers: { ...HEADERS, Range: `bytes=${start}-${end}` },
            signal: AbortSignal.timeout(45000),
          });
          if (!(r.status === 206 || r.status === 200)) throw new Error(`HTTP ${r.status}`);
          const buf = Buffer.from(await r.arrayBuffer());
          const expected = end - start + 1;
          if (buf.length !== expected) throw new Error(`Short chunk ${buf.length} != ${expected}`);
          await fh.write(buf, 0, buf.length, start);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (lastErr) throw lastErr;
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker()));
  } finally {
    await fh.close();
  }

  const actualSize = fs.statSync(tmpPath).size;
  if (actualSize !== totalBytes) throw new Error(`Incomplete download ${actualSize} != ${totalBytes}`);
  fs.renameSync(tmpPath, absPath);
  const { bytes, digest } = await sha256File(absPath);
  return {
    id,
    system,
    url,
    localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
    status: 'downloaded',
    httpStatus: 200,
    bytes,
    sha256: digest,
  };
}

async function downloadFile({ id, system, url, relPath, timeoutMs = 45000, headers = {}, parallelRange = 0 }) {
  const absPath = path.join(OUT_DIR, relPath);
  const tmpPath = `${absPath}.tmp`;
  ensureDir(absPath);

  if (!REFRESH && fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
    const { bytes, digest } = await sha256File(absPath);
    return {
      id,
      system,
      url,
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'cached',
      bytes,
      sha256: digest,
    };
  }

  try {
    if (parallelRange > 1 && Object.keys(headers).length === 0) {
      const rangeResult = await downloadRangeParallel({ id, system, url, absPath, tmpPath, concurrency: parallelRange, timeoutMs });
      if (rangeResult) return rangeResult;
    }

    const maxSecs = Math.max(30, Math.ceil(timeoutMs / 1000));
    let downloadedViaCurl = false;
    if (Object.keys(headers).length === 0) {
      try {
        await execFileAsync(
          'curl.exe',
          ['-fsSL', '--retry', '2', '--connect-timeout', '20', '--max-time', String(maxSecs), '-A', HEADERS['User-Agent'], '-o', tmpPath, url],
          { timeout: timeoutMs + 5000 }
        );
        downloadedViaCurl = fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0;
      } catch {
        downloadedViaCurl = false;
      }
    }

    if (downloadedViaCurl) {
      fs.renameSync(tmpPath, absPath);
      const { bytes, digest } = await sha256File(absPath);
      return {
        id,
        system,
        url,
        localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
        status: 'downloaded',
        httpStatus: 200,
        bytes,
        sha256: digest,
      };
    }

    const res = await fetchWithTimeout(url, { headers }, timeoutMs);
    if (!res.ok) {
      return {
        id,
        system,
        url,
        localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
        status: 'error',
        httpStatus: res.status,
        error: `HTTP ${res.status} ${res.statusText}`,
      };
    }
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    const hasher = new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    if (res.body) {
      await pipeline(Readable.fromWeb(res.body), hasher, fs.createWriteStream(tmpPath));
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      bytes = buf.length;
      hash.update(buf);
      fs.writeFileSync(tmpPath, buf);
    }
    fs.renameSync(tmpPath, absPath);
    return {
      id,
      system,
      url,
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'downloaded',
      httpStatus: res.status,
      contentType: res.headers.get('content-type') || null,
      bytes,
      sha256: hash.digest('hex'),
    };
  } catch (err) {
    if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
    return {
      id,
      system,
      url,
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'error',
      error: err.message,
    };
  }
}

async function downloadOpenAlexEndpoint(endpoint, relPath) {
  const absPath = path.join(OUT_DIR, relPath);
  ensureDir(absPath);

  if (!REFRESH && fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
    const buf = fs.readFileSync(absPath);
    const parsed = JSON.parse(buf.toString('utf8'));
    return {
      id: `openalex-${endpoint}`,
      system: 'OpenAlex',
      url: `https://api.openalex.org/${endpoint}`,
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'cached',
      recordCount: parsed.length,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  }

  const all = [];
  let page = 1;
  const perPage = 200;
  let totalExpected = null;

  try {
    while (true) {
      const url = `https://api.openalex.org/${endpoint}?per-page=${perPage}&page=${page}`;
      const res = await fetchWithTimeout(url, {}, 20000);
      if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
      const json = await res.json();
      if (totalExpected === null) totalExpected = json.meta?.count ?? 0;
      const rows = json.results || [];
      if (rows.length === 0) break;
      all.push(...rows);
      if (all.length >= totalExpected || rows.length < perPage) break;
      page++;
    }
    const payload = JSON.stringify(all, null, 2);
    const buf = Buffer.from(payload, 'utf8');
    fs.writeFileSync(absPath, buf);
    return {
      id: `openalex-${endpoint}`,
      system: 'OpenAlex',
      url: `https://api.openalex.org/${endpoint}`,
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'downloaded',
      recordCount: all.length,
      expectedCount: totalExpected,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  } catch (err) {
    return {
      id: `openalex-${endpoint}`,
      system: 'OpenAlex',
      url: `https://api.openalex.org/${endpoint}`,
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'error',
      error: err.message,
    };
  }
}

async function downloadIscedViaSparql() {
  const relPath = 'isced-f/isced-f-2013.json';
  const absPath = path.join(OUT_DIR, relPath);
  ensureDir(absPath);

  if (!REFRESH && fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
    const buf = fs.readFileSync(absPath);
    const parsed = JSON.parse(buf.toString('utf8'));
    return {
      id: 'isced-f-sparql',
      system: 'UNESCO ISCED-F (EU Vocabularies)',
      url: 'https://publications.europa.eu/webapi/rdf/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'cached',
      recordCount: parsed.results?.bindings?.length ?? 0,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  }

  const sparql = `
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
SELECT ?concept ?notation ?label ?broader WHERE {
  ?concept skos:inScheme <http://data.europa.eu/snb/isced-f/25831c2> .
  OPTIONAL { ?concept skos:notation ?notation . }
  OPTIONAL { ?concept skos:prefLabel ?label . FILTER(LANG(?label) = "en") }
  OPTIONAL { ?concept skos:broader ?broader . }
} ORDER BY ?notation
`;
  const url = `https://publications.europa.eu/webapi/rdf/sparql?query=${encodeURIComponent(sparql)}`;
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/sparql-results+json' } },
      25000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const parsed = JSON.parse(buf.toString('utf8'));
    fs.writeFileSync(absPath, buf);
    return {
      id: 'isced-f-sparql',
      system: 'UNESCO ISCED-F (EU Vocabularies)',
      url: 'https://publications.europa.eu/webapi/rdf/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'downloaded',
      recordCount: parsed.results?.bindings?.length ?? 0,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  } catch (err) {
    return {
      id: 'isced-f-sparql',
      system: 'UNESCO ISCED-F (EU Vocabularies)',
      url: 'https://publications.europa.eu/webapi/rdf/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'error',
      error: err.message,
    };
  }
}

async function downloadMeshSlice() {
  const relPath = 'mesh/mesh-health-psych-slice.json';
  const absPath = path.join(OUT_DIR, relPath);
  ensureDir(absPath);

  if (!REFRESH && fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
    const buf = fs.readFileSync(absPath);
    const parsed = JSON.parse(buf.toString('utf8'));
    return {
      id: 'nlm-mesh-sparql-slice',
      system: 'NLM MeSH RDF (Health, Psychiatry & Traditional Medicine)',
      url: 'https://id.nlm.nih.gov/mesh/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'cached',
      recordCount: parsed.length,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  }

  const sparqlF = `
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX meshv: <http://id.nlm.nih.gov/mesh/vocab#>
SELECT DISTINCT ?d ?label ?tn WHERE {
  ?d a meshv:TopicalDescriptor ;
     rdfs:label ?label ;
     meshv:treeNumber ?tn .
  FILTER(STRSTARTS(STR(?tn), "http://id.nlm.nih.gov/mesh/F"))
} LIMIT 2500
`;
  const sparqlN = `
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX meshv: <http://id.nlm.nih.gov/mesh/vocab#>
SELECT DISTINCT ?d ?label ?tn WHERE {
  ?d a meshv:TopicalDescriptor ;
     rdfs:label ?label ;
     meshv:treeNumber ?tn .
  FILTER(STRSTARTS(STR(?tn), "http://id.nlm.nih.gov/mesh/N0"))
} LIMIT 1500
`;
  try {
    const byId = new Map();
    for (const q of [sparqlF, sparqlN]) {
      const url = `https://id.nlm.nih.gov/mesh/sparql?format=JSON&query=${encodeURIComponent(q)}`;
      const res = await fetchWithTimeout(url, { headers: { Accept: 'application/sparql-results+json' } }, 30000);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const json = await res.json();
      for (const row of json.results?.bindings || []) {
        const uri = row.d?.value;
        if (!uri) continue;
        if (!byId.has(uri)) {
          byId.set(uri, { uri, label: row.label?.value || '', treeNumbers: [] });
        }
        const tn = row.tn?.value?.split('/').pop();
        if (tn && !byId.get(uri).treeNumbers.includes(tn)) byId.get(uri).treeNumbers.push(tn);
      }
    }
    // Directly include verified Ayurvedic Medicine + Mental Health + Mindfulness descriptors
    for (const descUrl of [
      'https://id.nlm.nih.gov/mesh/D008515.json', // Medicine, Ayurvedic
      'https://id.nlm.nih.gov/mesh/D064866.json', // Mindfulness
      'https://id.nlm.nih.gov/mesh/D008603.json', // Mental Health
    ]) {
      const r = await fetchWithTimeout(descUrl, {}, 10000);
      if (r.ok) {
        const j = await r.json();
        const uri = j['@id'] || descUrl.replace('.json', '');
        const label = typeof j.label === 'object' ? j.label['@value'] : j.label || '';
        const tns = []
          .concat(j.treeNumber || [])
          .map((x) => (typeof x === 'string' ? x.split('/').pop() : x?.['@id']?.split('/').pop()))
          .filter(Boolean);
        byId.set(uri, { uri, label, treeNumbers: tns });
      }
    }
    const items = [...byId.values()];
    const buf = Buffer.from(JSON.stringify(items, null, 2), 'utf8');
    fs.writeFileSync(absPath, buf);
    return {
      id: 'nlm-mesh-sparql-slice',
      system: 'NLM MeSH RDF (Health, Psychiatry & Traditional Medicine)',
      url: 'https://id.nlm.nih.gov/mesh/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'downloaded',
      recordCount: items.length,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  } catch (err) {
    return {
      id: 'nlm-mesh-sparql-slice',
      system: 'NLM MeSH RDF (Health, Psychiatry & Traditional Medicine)',
      url: 'https://id.nlm.nih.gov/mesh/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'error',
      error: err.message,
    };
  }
}

async function downloadWikidataSlice() {
  const relPath = 'wikidata/benchmark-concepts.json';
  const absPath = path.join(OUT_DIR, relPath);
  ensureDir(absPath);

  if (!REFRESH && fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
    const buf = fs.readFileSync(absPath);
    const parsed = JSON.parse(buf.toString('utf8'));
    return {
      id: 'wikidata-sparql-slice',
      system: 'Wikidata Knowledge Graph (Cross-Domain + si/ta/en)',
      url: 'https://query.wikidata.org/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'cached',
      recordCount: parsed.length,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  }

  const terms = [
    'systems thinking',
    'system dynamics',
    'Ayurveda',
    'string theory',
    'pedagogy',
    'topology',
    'morphology',
    'mental health',
    'well-being',
    'psychoanalysis',
    'cognitive behavioral therapy',
    'psychometrics',
    'diglossia',
    'arithmetic',
    'Sinhala language',
    'Tamil language',
    'Pali',
  ];

  const items = new Map();
  try {
    for (const term of terms) {
      const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(term)}&language=en&limit=4&format=json`;
      const sr = await fetchWithTimeout(searchUrl, {}, 15000);
      if (!sr.ok) continue;
      const sj = await sr.json();
      for (const hit of sj.search || []) {
        if (!hit.id || items.has(hit.id)) continue;
        items.set(hit.id, {
          qid: hit.id,
          uri: `https://www.wikidata.org/wiki/${hit.id}`,
          matchedQuery: term,
          labelEn: hit.label || term,
          descriptionEn: hit.description || '',
          labelSi: null,
          labelTa: null,
          superclasses: [],
        });
      }
    }

    const qids = [...items.keys()];
    for (let i = 0; i < qids.length; i += 40) {
      const batch = qids.slice(i, i + 40).join('|');
      const wdUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(batch)}&props=labels|descriptions&languages=en|si|ta&format=json`;
      const wdRes = await fetchWithTimeout(wdUrl, {}, 15000);
      if (!wdRes.ok) continue;
      const wdJson = await wdRes.json();
      for (const [qid, ent] of Object.entries(wdJson.entities || {})) {
        const entry = items.get(qid);
        if (!entry) continue;
        if (ent.labels?.en?.value) entry.labelEn = ent.labels.en.value;
        if (ent.labels?.si?.value) entry.labelSi = ent.labels.si.value;
        if (ent.labels?.ta?.value) entry.labelTa = ent.labels.ta.value;
        if (ent.descriptions?.en?.value) entry.descriptionEn = ent.descriptions.en.value;
      }
    }

    const list = [...items.values()];
    const buf = Buffer.from(JSON.stringify(list, null, 2), 'utf8');
    fs.writeFileSync(absPath, buf);
    return {
      id: 'wikidata-sparql-slice',
      system: 'Wikidata Knowledge Graph (Cross-Domain + si/ta/en)',
      url: 'https://query.wikidata.org/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'downloaded',
      recordCount: list.length,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  } catch (err) {
    return {
      id: 'wikidata-sparql-slice',
      system: 'Wikidata Knowledge Graph (Cross-Domain + si/ta/en)',
      url: 'https://query.wikidata.org/sparql',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'error',
      error: err.message,
    };
  }
}

async function downloadLcshSlice() {
  const relPath = 'lcsh/subjects-slice.json';
  const absPath = path.join(OUT_DIR, relPath);
  ensureDir(absPath);

  if (!REFRESH && fs.existsSync(absPath) && fs.statSync(absPath).size > 0) {
    const buf = fs.readFileSync(absPath);
    const parsed = JSON.parse(buf.toString('utf8'));
    return {
      id: 'loc-lcsh-slice',
      system: 'Library of Congress Subject Headings (LCSH)',
      url: 'https://id.loc.gov/authorities/subjects',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'cached',
      recordCount: parsed.length,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  }

  const queries = [
    'String theory',
    'Systems thinking',
    'System dynamics',
    'Pedagogy',
    'Teacher-student relationships',
    'Morphology',
    'Topology',
    'Ayurveda',
    'Mental health',
    'Psychoanalysis',
    'Diglossia',
    'Sinhalese language',
  ];

  const byUri = new Map();
  try {
    for (const q of queries) {
      const url = `https://id.loc.gov/authorities/subjects/suggest2/?q=${encodeURIComponent(q)}&count=5`;
      const res = await fetchWithTimeout(url, {}, 15000);
      if (!res.ok) continue;
      const json = await res.json();
      for (const hit of json.hits || []) {
        if (!hit.uri || byUri.has(hit.uri)) continue;
        byUri.set(hit.uri, {
          uri: hit.uri,
          label: hit.suggestLabel || hit.aLabel || q,
          matchedQuery: q,
        });
      }
    }
    const items = [...byUri.values()];
    const buf = Buffer.from(JSON.stringify(items, null, 2), 'utf8');
    fs.writeFileSync(absPath, buf);
    return {
      id: 'loc-lcsh-slice',
      system: 'Library of Congress Subject Headings (LCSH)',
      url: 'https://id.loc.gov/authorities/subjects',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'downloaded',
      recordCount: items.length,
      bytes: buf.length,
      sha256: sha256(buf),
    };
  } catch (err) {
    return {
      id: 'loc-lcsh-slice',
      system: 'Library of Congress Subject Headings (LCSH)',
      url: 'https://id.loc.gov/authorities/subjects',
      localPath: path.relative(ROOT, absPath).replace(/\\/g, '/'),
      status: 'error',
      error: err.message,
    };
  }
}

async function main() {
  if (RECEIPT_ONLY_PATH) {
    const cached = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    const written = writeReceiptFile(RECEIPT_ONLY_PATH, buildKnowledgeStandardsReceipt(cached));
    console.log(`Wrote HAHA receipt from cached manifest -> ${written}`);
    return;
  }
  console.log('Fetching official upstream Knowledge Organization standards...');

  const targets = [
    {
      id: 'bfo-2020-ttl',
      system: 'BFO 2020 (ISO/IEC 21838-2)',
      url: 'https://raw.githubusercontent.com/BFO-ontology/BFO-2020/master/21838-2/owl/bfo-core.ttl',
      relPath: 'bfo-2020/bfo-core.ttl',
    },
    {
      id: 'bfo-2020-owl',
      system: 'BFO 2020 (ISO/IEC 21838-2)',
      url: 'https://raw.githubusercontent.com/BFO-ontology/BFO-2020/master/21838-2/owl/bfo-core.owl',
      relPath: 'bfo-2020/bfo-core.owl',
    },
    {
      id: 'dolce-basic-owl',
      system: 'DOLCE (ISO/IEC 21838-3)',
      url: 'https://raw.githubusercontent.com/appliedontolab/DOLCE/main/OWL/DOLCEbasic.owl',
      relPath: 'dolce/DOLCEbasic.owl',
    },
    {
      id: 'dolce-epistemic-owl',
      system: 'DOLCE Epistemic Module',
      url: 'https://raw.githubusercontent.com/appliedontolab/DOLCE/main/OWL/DOLCEepistemic.owl',
      relPath: 'dolce/DOLCEepistemic.owl',
    },
    {
      id: 'dolce-sosa-alignment',
      system: 'DOLCE SOSA Alignment',
      url: 'https://raw.githubusercontent.com/appliedontolab/DOLCE/main/OWL/Alignments/sosa-dolce.md',
      relPath: 'dolce/sosa-dolce.md',
    },
    {
      id: 'ilc2-skos-ttl',
      system: 'Integrative Levels Classification (ILC2)',
      url: 'https://www.iskoi.org/ilc/2/skos/ILC2.ttl',
      relPath: 'ilc2/ILC2.ttl',
      timeoutMs: 45000,
    },
    {
      id: 'msc2020-skos-ttl',
      system: 'AMS/zbMATH MSC2020 SKOS Vocab Schema',
      url: 'https://raw.githubusercontent.com/TIBHannover/MSC2020_SKOS/main/mscvocab-2020.ttl',
      relPath: 'msc2020/mscvocab-2020.ttl',
      timeoutMs: 45000,
    },
    {
      id: 'msc2020-concepts-ttl',
      system: 'AMS/zbMATH MSC2020 Concepts Graph',
      url: 'https://raw.githubusercontent.com/TIBHannover/MSC2020_SKOS/main/msc-2020-suggestion4.ttl',
      relPath: 'msc2020/msc-2020-suggestion4.ttl',
      timeoutMs: 60000,
    },
    {
      id: 'opencase-readme',
      system: '1EdTech OpenCASE Reference',
      url: 'https://raw.githubusercontent.com/1EdTech/OpenCASE/main/README.md',
      relPath: 'opencase/README.md',
    },
    {
      id: 'physh-skos-ttl',
      system: 'APS Physics Subject Headings (PhySH CC0)',
      url: 'https://raw.githubusercontent.com/physh-org/PhySH/master/physh_skos_compat.ttl',
      relPath: 'physh/physh_skos_compat.ttl',
      timeoutMs: 45000,
    },
    {
      id: 'glottolog-languages-csv',
      system: 'Glottolog CLDF Languoids',
      url: 'https://raw.githubusercontent.com/glottolog/glottolog-cldf/master/cldf/languages.csv',
      relPath: 'glottolog/languages.csv',
      timeoutMs: 45000,
    },
    {
      id: 'sumo-merge-kif',
      system: 'IEEE SUMO Upper Ontology (Merge.kif)',
      url: 'https://raw.githubusercontent.com/ontologyportal/sumo/master/Merge.kif',
      relPath: 'sumo/Merge.kif',
      timeoutMs: 45000,
    },
    {
      id: 'sumo-midlevel-kif',
      system: 'IEEE SUMO Mid-Level Ontology',
      url: 'https://raw.githubusercontent.com/ontologyportal/sumo/master/Mid-level-ontology.kif',
      relPath: 'sumo/Mid-level-ontology.kif',
      timeoutMs: 45000,
    },
    {
      id: 'acm-ccs-2012-xml',
      system: 'ACM Computing Classification System (2012 SKOS/XML)',
      url: 'https://dl.acm.org/pb-assets/dl_ccs/acm_ccs2012-1626988337597.xml',
      relPath: 'acm-ccs/acm_ccs2012.xml',
      timeoutMs: 60000,
    },
    {
      id: 'chebi-lite-obo',
      system: 'ChEBI Lite (Chemical Entities of Biological Interest)',
      url: 'https://ftp.ebi.ac.uk/pub/databases/chebi/ontology/chebi_lite.obo.gz',
      relPath: 'chebi/chebi_lite.obo.gz',
      timeoutMs: 120000,
    },
    {
      id: 'go-basic-obo',
      system: 'Gene Ontology (go-basic.obo)',
      url: 'http://purl.obolibrary.org/obo/go/go-basic.obo',
      relPath: 'go/go-basic.obo',
      timeoutMs: 180000,
    },
    {
      id: 'envo-basic-obo',
      system: 'ENVO Environment Ontology (envo-basic.obo)',
      url: 'http://purl.obolibrary.org/obo/envo/subsets/envo-basic.obo',
      relPath: 'envo/envo-basic.obo',
      timeoutMs: 60000,
    },
    {
      id: 'sweet-master-zip',
      system: 'NASA / ESIPFed SWEET Earth & Environmental Ontology',
      url: 'https://github.com/ESIPFed/sweet/archive/refs/heads/master.zip',
      relPath: 'sweet/sweet-master.zip',
      timeoutMs: 120000,
    },
    {
      id: 'nlm-mesh-full-nt-gz',
      system: 'NLM MeSH Full RDF N-Triples (.nt.gz)',
      url: 'https://nlmpubs.nlm.nih.gov/projects/mesh/rdf/mesh.nt.gz',
      relPath: 'mesh/mesh.nt.gz',
      timeoutMs: 300000,
    },
    {
      id: 'loc-lcsh-full-skosrdf-nt-gz',
      system: 'Library of Congress Subject Headings Full SKOS/RDF (.nt.gz)',
      url: 'https://id.loc.gov/download/authorities/subjects.skosrdf.nt.gz',
      relPath: 'lcsh/subjects.skosrdf.nt.gz',
      timeoutMs: 900000,
      parallelRange: 16,
    },
    {
      id: 'zbw-jel-ttl-zip',
      system: 'ZBW JEL Classification System (SKOS/Turtle)',
      url: 'https://zbw.eu/beta/external_identifiers/jel/download/jel.ttl.zip',
      relPath: 'jel/jel.ttl.zip',
      timeoutMs: 60000,
    },
    {
      id: 'zbw-stw-ttl-zip',
      system: 'ZBW STW Thesaurus for Economics (SKOS/Turtle)',
      url: 'https://zbw.eu/stw/version/latest/download/stw.ttl.zip',
      relPath: 'stw/stw.ttl.zip',
      timeoutMs: 60000,
    },
    {
      id: 'english-wordnet-2026-json-zip',
      system: 'Open English WordNet 2026 (Global WordNet JSON)',
      url: 'https://github.com/globalwordnet/english-wordnet/releases/download/2026-edition/english-wordnet-2026-json.zip',
      relPath: 'wordnet/english-wordnet-2026-json.zip',
      timeoutMs: 120000,
    },
  ];

  const artifacts = [];
  for (const t of targets) {
    process.stdout.write(`  -> ${t.id}... `);
    const res = await downloadFile(t);
    artifacts.push(res);
    console.log(res.status === 'error' ? `ERROR (${res.error})` : `${res.status} (${res.bytes} bytes)`);
  }

  for (const ep of ['domains', 'fields', 'subfields', 'topics']) {
    process.stdout.write(`  -> openalex-${ep}... `);
    const res = await downloadOpenAlexEndpoint(ep, `openalex/${ep}.json`);
    artifacts.push(res);
    console.log(res.status === 'error' ? `ERROR (${res.error})` : `${res.status} (${res.recordCount} records, ${res.bytes} bytes)`);
  }

  process.stdout.write('  -> isced-f-sparql... ');
  const iscedRes = await downloadIscedViaSparql();
  artifacts.push(iscedRes);
  console.log(iscedRes.status === 'error' ? `ERROR (${iscedRes.error})` : `${iscedRes.status} (${iscedRes.recordCount} bindings, ${iscedRes.bytes} bytes)`);

  for (const [label, fn] of [
    ['nlm-mesh-sparql-slice', downloadMeshSlice],
    ['wikidata-sparql-slice', downloadWikidataSlice],
    ['loc-lcsh-slice', downloadLcshSlice],
  ]) {
    process.stdout.write(`  -> ${label}... `);
    const res = await fn();
    artifacts.push(res);
    console.log(res.status === 'error' ? `ERROR (${res.error})` : `${res.status} (${res.recordCount} records, ${res.bytes} bytes)`);
  }

  ensureDir(MANIFEST_PATH);
  const manifest = {
    generatedAt: new Date().toISOString(),
    storageDir: 'data/knowledge-standards (gitignored)',
    artifacts,
  };
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Wrote provenance manifest to ${path.relative(ROOT, MANIFEST_PATH)}`);
  if (RECEIPT_PATH) {
    const written = writeReceiptFile(RECEIPT_PATH, buildKnowledgeStandardsReceipt(manifest));
    console.log(`Wrote HAHA receipt to ${written}`);
  }

  const requiredIds = ['bfo-2020-ttl', 'dolce-basic-owl', 'dolce-epistemic-owl', 'ilc2-skos-ttl', 'msc2020-skos-ttl', 'openalex-domains', 'openalex-fields', 'openalex-subfields', 'openalex-topics'];
  const failedRequired = artifacts.filter((a) => requiredIds.includes(a.id) && a.status === 'error');
  if (failedRequired.length > 0) {
    console.error('Required artifact downloads failed:', failedRequired.map((x) => `${x.id}: ${x.error}`).join('; '));
    process.exit(1);
  }
}

main();
