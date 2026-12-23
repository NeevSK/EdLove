/**
 * Zero-dep helper emitting HAHA Workbench Layer 3 (`pipeline.cue` #PipelineReceipt v0.1.0)
 * JSON receipts from C:\x scripts without adding any runtime dependency or coupling.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function readFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx === -1) return null;
  const val = argv[idx + 1];
  return val && !val.startsWith('--') ? val : null;
}

export function sha256Hex(payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function writeReceiptFile(filePath, receipt) {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  return abs;
}

export function buildDepsOntologyReceipt(nextModel, { isFixture = false } = {}) {
  const deps = Array.isArray(nextModel.dependencies) ? nextModel.dependencies : [];
  const digest = sha256Hex(nextModel);
  const today = new Date().toISOString().slice(0, 10);
  const snap = `sha256:${digest.slice(0, 16)}`;

  return {
    schemaVersion: '0.1.0',
    sourceId: 'npm',
    arenaId: 'arena:edlove-deps',
    snapshotRef: snap,
    snapshotSha256: digest,
    lastPulledAt: today,
    isFixture,
    totalScanned: deps.length,
    unmappedKeyCount: 0,
    unmappedKeys: [],
    counts: {
      mapped: deps.length,
      candidateNew: 0,
      excluded: 0,
      needsHumanReview: 0,
      conflicts: 0,
      proposedUpdates: 0,
    },
    mapped: deps.map((d) => ({
      externalId: String(d.name ?? d.id ?? 'unknown'),
      localId: `dep:${String(d.name ?? d.id ?? 'unknown')}`,
      matchMethod: 'exact_id_or_alias',
      diffs: [],
    })),
    candidateNew: [],
    excluded: [],
    needsHumanReview: [],
    hygieneWarnings: [],
    autoProvenance: deps.slice(0, 50).map((d) => ({
      subjectId: `dep:${String(d.name ?? d.id ?? 'unknown')}`,
      field: 'resolvedVersion',
      value: String(d.resolved ?? d.version ?? ''),
      state: 'confirmed',
      sourceId: 'npm',
      snapshotRef: snap,
      recordedAt: today,
    })),
    openConflicts: [],
  };
}

export function buildKnowledgeStandardsReceipt(manifest, { isFixture = false } = {}) {
  const artifacts = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
  const digest = sha256Hex(manifest);
  const today = new Date().toISOString().slice(0, 10);
  const snap = `sha256:${digest.slice(0, 16)}`;

  const mapped = [];
  const excluded = [];
  const hygieneWarnings = [];
  const autoProvenance = [];

  for (const a of artifacts) {
    const id = String(a.id ?? 'unknown');
    if (a.status === 'error') {
      excluded.push({
        externalId: id,
        reason: String(a.error ?? 'download failed'),
      });
      hygieneWarnings.push(`Artifact "${id}" failed: ${String(a.error ?? 'unknown error')}`);
      continue;
    }
    mapped.push({
      externalId: id,
      localId: `artifact:${id}`,
      matchMethod: 'external_ref_id',
      diffs: [],
    });
    autoProvenance.push({
      subjectId: `artifact:${id}`,
      field: 'sha256',
      value: String(a.sha256 ?? ''),
      state: a.sha256 ? 'confirmed' : 'proposed',
      sourceId: 'wikidata',
      snapshotRef: snap,
      recordedAt: today,
    });
  }

  return {
    schemaVersion: '0.1.0',
    sourceId: 'bartoc',
    arenaId: 'arena:knowledge-standards',
    snapshotRef: snap,
    snapshotSha256: digest,
    lastPulledAt: today,
    isFixture,
    totalScanned: artifacts.length,
    unmappedKeyCount: 0,
    unmappedKeys: [],
    counts: {
      mapped: mapped.length,
      candidateNew: 0,
      excluded: excluded.length,
      needsHumanReview: 0,
      conflicts: 0,
      proposedUpdates: 0,
    },
    mapped,
    candidateNew: [],
    excluded,
    needsHumanReview: [],
    hygieneWarnings,
    autoProvenance,
    openConflicts: [],
  };
}
