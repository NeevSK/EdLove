import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseYaml } from './structured-parsers.mjs';

/**
 * Pure read-only extractors comparing live workspace truth sources against
 * docs/architecture/ontology/instances/reality-domain.yaml, monorepo-map.yaml,
 * reality-baseline.json, PJC specs, and docs/infra/.
 */

function canonicalSort(value) {
  if (Array.isArray(value)) return value.map(canonicalSort);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      out[k] = canonicalSort(value[k]);
    }
    return out;
  }
  return value;
}

export function hashRealityEntity(entity) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalSort(entity)))
    .digest('hex');
}

const REALITY_COLLECTIONS = [
  { key: 'persons', kind: 'person' },
  { key: 'roleCapacities', kind: 'roleCapacity' },
  { key: 'bondArchetypes', kind: 'bondArchetype' },
  { key: 'erdConstraints', kind: 'erdConstraint' },
  { key: 'sectorBoundaries', kind: 'sectorBoundary' },
  { key: 'organizations', kind: 'organization' },
  { key: 'temporalPatterns', kind: 'temporalPattern' },
  { key: 'spatialLoci', kind: 'spatialLocus' },
  { key: 'knowledgeDomains', kind: 'knowledgeDomain' },
  { key: 'curriculumFrameworks', kind: 'curriculumFramework' },
  { key: 'resourceArchetypes', kind: 'resourceArchetype' },
  { key: 'endeavorArchetypes', kind: 'endeavorArchetype' },
  { key: 'eventArchetypes', kind: 'eventArchetype' },
  { key: 'exchangeArchetypes', kind: 'exchangeArchetype' },
  { key: 'trustPolicies', kind: 'trustPolicy' },
  { key: 'knowledgeSystems', kind: 'knowledgeSystem' },
  { key: 'systemParadigms', kind: 'systemParadigm' },
  { key: 'systemGoals', kind: 'systemGoal' },
  { key: 'normativeInstruments', kind: 'normativeInstrument' },
  { key: 'informationFlows', kind: 'informationFlow' },
  { key: 'causalLinks', kind: 'causalLink' },
  { key: 'contexts', kind: 'context' },
  { key: 'relations', kind: 'relation' },
  { key: 'capacities', kind: 'capacity' },
  { key: 'worldLaws', kind: 'worldLaw' },
];

export function buildRealityBaseline(reality, timestamp = new Date().toISOString().slice(0, 10)) {
  const collections = {};
  for (const { key } of REALITY_COLLECTIONS) {
    const entries = {};
    for (const item of reality[key] || []) {
      entries[item.id] = {
        hash: hashRealityEntity(item),
        snapshot: canonicalSort(item),
      };
    }
    collections[key] = entries;
  }
  return {
    schemaVersion: 1,
    updatedAt: timestamp,
    realityVersion: reality.version || '1.0.0',
    collections,
  };
}

export function diffRealityBaseline(reality, baseline) {
  if (!baseline || !baseline.collections) {
    return {
      hasBaseline: false,
      addedNodes: [],
      removedNodes: [],
      modifiedNodes: [],
    };
  }

  const addedNodes = [];
  const removedNodes = [];
  const modifiedNodes = [];

  for (const { key, kind } of REALITY_COLLECTIONS) {
    const baseEntries = baseline.collections[key] || {};
    const liveItems = reality[key] || [];
    const liveById = new Map(liveItems.map((item) => [item.id, item]));

    for (const item of liveItems) {
      const prev = baseEntries[item.id];
      if (!prev) {
        addedNodes.push({ id: item.id, kind, collection: key });
        continue;
      }
      const liveHash = hashRealityEntity(item);
      if (liveHash !== prev.hash) {
        const changedFields = [];
        const allKeys = new Set([
          ...Object.keys(prev.snapshot || {}),
          ...Object.keys(item || {}),
        ]);
        for (const field of allKeys) {
          if (
            JSON.stringify(canonicalSort(prev.snapshot?.[field])) !==
            JSON.stringify(canonicalSort(item?.[field]))
          ) {
            changedFields.push({
              field,
              before: prev.snapshot?.[field] ?? null,
              after: item?.[field] ?? null,
            });
          }
        }
        modifiedNodes.push({
          id: item.id,
          kind,
          collection: key,
          previousHash: prev.hash.slice(0, 12),
          currentHash: liveHash.slice(0, 12),
          changedFields,
        });
      }
    }

    for (const id of Object.keys(baseEntries)) {
      if (!liveById.has(id)) {
        removedNodes.push({ id, kind, collection: key });
      }
    }
  }

  return {
    hasBaseline: true,
    baselineUpdatedAt: baseline.updatedAt || null,
    addedNodes,
    removedNodes,
    modifiedNodes,
  };
}

export function extractPjcFacts(rootDir) {
  const catalogJsonPath = path.join(
    rootDir,
    'packages',
    'core',
    'src',
    'flows',
    'pjc',
    'catalog.v2.json'
  );
  if (!fs.existsSync(catalogJsonPath)) {
    return { exists: false, features: [], actorNames: [] };
  }
  const manifest = JSON.parse(fs.readFileSync(catalogJsonPath, 'utf8'));
  const dir = path.dirname(catalogJsonPath);
  const features = [];
  const actorSet = new Set();

  for (const modFile of manifest.modules || []) {
    const absPath = path.join(dir, modFile);
    if (!fs.existsSync(absPath)) continue;
    const parsed = parseYaml(fs.readFileSync(absPath, 'utf8'));
    const intents = [];
    for (const intent of parsed.intents || []) {
      if (intent.actor) actorSet.add(intent.actor);
      const journeys = (intent.journeys || []).map((j) => ({
        id: j.id,
        title: j.title,
        context: j.context || null,
        integrationPoints: j.development?.integrationPoints || [],
        bindings: (j.bindings || []).map((b) => ({
          id: b.id,
          title: b.title || null,
          category: b.category || null,
          reference: b.reference || null,
          status: b.status || null,
        })),
      }));
      intents.push({
        id: intent.id,
        title: intent.title,
        actor: intent.actor || null,
        journeys,
      });
    }
    features.push({
      id: parsed.id,
      title: parsed.title,
      filePath: path.relative(rootDir, absPath).replace(/\\/g, '/'),
      maturity: parsed.lifecycle?.maturity || null,
      intents,
    });
  }

  return {
    exists: true,
    features,
    actorNames: [...actorSet].sort(),
  };
}

export function extractWorkspaceFloors(rootDir) {
  const catalogPath = path.join(
    rootDir,
    'packages',
    'core',
    'src',
    'logic',
    'places',
    'workspaceCatalog.ts'
  );
  if (!fs.existsSync(catalogPath)) {
    return { exists: false, features: [], floors: {} };
  }
  const src = fs.readFileSync(catalogPath, 'utf8');

  const featuresBlock = src.match(/export const WORKSPACE_FEATURES = \{([\s\S]*?)\} as const/)?.[1] || '';
  const features = [...featuresBlock.matchAll(/^\s*(\w+):\s*\{/gm)].map((m) => m[1]);

  const namedFloors = {};
  for (const m of src.matchAll(/const\s+(\w+)\s*:\s*Floor\s*=\s*\[([^\]]+)\]/gs)) {
    namedFloors[m[1]] = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  }

  const floors = {};
  const floorsBlock = src.match(/export const WORKSPACE_FLOORS[^=]*=\s*\{([\s\S]*?)\};/)?.[1] || '';
  const resolveExpr = (expr) => {
    const trimmed = expr.trim();
    if (!trimmed.startsWith('[')) {
      return [...(namedFloors[trimmed] || [])];
    }
    const items = [];
    for (const tok of trimmed.slice(1, -1).split(',')) {
      const t = tok.trim();
      if (!t) continue;
      if (t.startsWith('...')) {
        items.push(...(namedFloors[t.slice(3).trim()] || []));
      } else {
        const str = t.match(/^'([^']+)'$/)?.[1];
        if (str) items.push(str);
      }
    }
    return [...new Set(items)];
  };

  // Walk top-level entries inside WORKSPACE_FLOORS = { ... };
  let buf = '';
  let depth = 0;
  const entries = [];
  for (const ch of floorsBlock) {
    if (ch === '[') depth++;
    else if (ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      if (buf.trim()) entries.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) entries.push(buf.trim());

  for (const entry of entries) {
    const colonIdx = entry.indexOf(':');
    if (colonIdx < 0) {
      if (/^\w+$/.test(entry)) {
        floors[entry] = [...(namedFloors[entry] || [])];
      }
    } else {
      const key = entry.slice(0, colonIdx).trim();
      const expr = entry.slice(colonIdx + 1).trim();
      floors[key] = resolveExpr(expr);
    }
  }

  const webRegistryPath = path.join(
    rootDir,
    'apps',
    'gurudevi-web',
    'app',
    '(sanctuary)',
    'workspace',
    'workspaceFeatureRegistry.ts'
  );
  const webDelivery = {};
  if (fs.existsSync(webRegistryPath)) {
    const regSrc = fs.readFileSync(webRegistryPath, 'utf8');
    const block = regSrc.match(/const WEB_DELIVERY[^=]*=\s*\{([\s\S]*?)\n\};/)?.[1] || '';
    for (const m of block.matchAll(/^\s*(\w+):\s*\{[^}]*?href:\s*'([^']+)'/gm)) {
      webDelivery[m[1]] = m[2];
    }
  }

  return { exists: true, features, floors, webDelivery };
}

export function extractFlowDags(rootDir) {
  const flowsRoot = path.join(rootDir, 'packages', 'core', 'src', 'flows');
  const indexPath = path.join(flowsRoot, 'index.ts');
  if (!fs.existsSync(flowsRoot)) {
    return { exists: false, flows: [] };
  }

  const varToFlowId = new Map();
  if (fs.existsSync(indexPath)) {
    const idxSrc = fs.readFileSync(indexPath, 'utf8');
    const regBlock = idxSrc.match(/export const FLOW_REGISTRY = \{([\s\S]*?)\} as const;/)?.[1] || '';
    for (const m of regBlock.matchAll(/'([^']+)':\s*(\w+)/g)) {
      varToFlowId.set(m[2], m[1]);
    }
  }

  const walkFlowFiles = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkFlowFiles(full));
      else if (entry.name.endsWith('.flow.ts')) out.push(full);
    }
    return out;
  };

  const flows = walkFlowFiles(flowsRoot).map((absPath) => {
    const src = fs.readFileSync(absPath, 'utf8');
    const relPath = path.relative(rootDir, absPath).replace(/\\/g, '/');
    const varName = src.match(/export const (\w+)\s*:\s*FeatureJTBDGraph/)?.[1] || null;
    const featureId = src.match(/featureId:\s*'([^']+)'/)?.[1] || null;
    const flowId = (varName && varToFlowId.get(varName)) || featureId || path.basename(absPath, '.flow.ts');
    const personasRaw = src.match(/targetPersonas:\s*\[([^\]]+)\]/)?.[1] || '';
    const targetPersonas = [...personasRaw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const mobileRoutes = new Set([
      ...[...src.matchAll(/mobileRoute:\s*'([^']+)'/g)].map((m) => m[1]),
      ...[...src.matchAll(/fallbackRoute:\s*'([^']+)'/g)].map((m) => m[1]),
      ...[...src.matchAll(/nextCircadianRoute:\s*'([^']+)'/g)].map((m) => m[1]),
    ]);
    const webRoutes = new Set([...src.matchAll(/webRoute:\s*'([^']+)'/g)].map((m) => m[1]));
    const surfaces = new Set([
      ...[...src.matchAll(/surfaceId:\s*'([^']+)'/g)].map((m) => m[1]),
      ...[...src.matchAll(/fallbackScreenId:\s*'([^']+)'/g)].map((m) => m[1]),
    ]);
    return {
      flowId,
      featureId,
      filePath: relPath,
      targetPersonas,
      mobileRoutes: [...mobileRoutes].sort(),
      webRoutes: [...webRoutes].sort(),
      surfaces: [...surfaces].sort(),
    };
  });

  return { exists: true, flows };
}

export function extractDiskPackagesAndApps(rootDir) {
  const readGroup = (baseRel) => {
    const baseDir = path.join(rootDir, baseRel);
    if (!fs.existsSync(baseDir)) return [];
    const entries = fs
      .readdirSync(baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    return entries.map((dirName) => {
      const relPath = `${baseRel}/${dirName}`;
      const pkgJsonPath = path.join(baseDir, dirName, 'package.json');
      if (!fs.existsSync(pkgJsonPath)) {
        return { dirName, relPath, hasPackageJson: false, pkgName: null, repoDeps: [] };
      }
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      const repoDeps = Object.keys(pkg.dependencies || {})
        .filter((d) => d.startsWith('@repo/'))
        .sort();
      return {
        dirName,
        relPath,
        hasPackageJson: true,
        pkgName: pkg.name || null,
        repoDeps,
      };
    });
  };

  return {
    packages: readGroup('packages'),
    apps: readGroup('apps'),
  };
}

export function extractSanctuaryCatalog(rootDir) {
  const catalogPath = path.join(rootDir, 'apps', 'sanctuary-api', 'src', 'modules', 'catalog.ts');
  if (!fs.existsSync(catalogPath)) {
    return { exists: false, platformModules: [], domainModules: [], channels: [] };
  }
  const src = fs.readFileSync(catalogPath, 'utf8');

  const platformBlock = src.match(/export const platformModules = \[(.*?)\] as const/s)?.[1] || '';
  const platformModules = [...platformBlock.matchAll(/\{\s*name:\s*'([^']+)'[^}]*status:\s*'([^']+)'/g)].map(
    (m) => ({ id: m[1], status: m[2] })
  );

  const domainsBlock = src.match(/const domains = \{(.*?)\} as const/s)?.[1] || '';
  const domainModules = [];
  for (const m of domainsBlock.matchAll(/(\w+):\s*\[([^\]]+)\]/gs)) {
    const domain = m[1];
    for (const sub of m[2].matchAll(/'([^']+)'/g)) {
      const id = `${domain}.${sub[1]}`;
      const status = id === 'ops.institutions' ? 'admitted' : 'skeleton';
      domainModules.push({ id, domain, status });
    }
  }

  const channelsBlock = src.match(/export const channels = \[(.*?)\] as const/s)?.[1] || '';
  const channels = [...channelsBlock.matchAll(/\{\s*name:\s*'([^']+)',\s*status:\s*'([^']+)'/g)].map(
    (m) => ({ id: m[1], status: m[2] })
  );

  return { exists: true, platformModules, domainModules, channels };
}

export function extractLikeC4Facts(rootDir) {
  const c4Path = path.join(rootDir, 'docs', 'architecture', 'model', 'gurudevi.c4');
  if (!fs.existsSync(c4Path)) {
    return { exists: false, apps: [], rawText: '' };
  }
  const rawText = fs.readFileSync(c4Path, 'utf8');
  const apps = [...rawText.matchAll(/\b(\w+)\s*=\s*(app|service|store|saas)\s+'([^']+)'/g)].map((m) => ({
    id: m[1],
    elementKind: m[2],
    label: m[3],
  }));
  const dateMatch = rawText.match(/measured live on (\d{4}-\d{2}-\d{2})/)?.[1] || null;
  return { exists: true, elements: apps, measuredOn: dateMatch, rawText };
}

export function diffDiskVsOntology(disk, map) {
  const checkGroup = (diskItems, ontoItems) => {
    const ontoByPath = new Map((ontoItems || []).map((i) => [i.path, i]));
    const diskByPath = new Map(diskItems.map((d) => [d.relPath, d]));

    const missingInOntology = diskItems
      .filter((d) => !ontoByPath.has(d.relPath))
      .map((d) => ({ path: d.relPath, pkgName: d.pkgName }));

    const missingOnDisk = (ontoItems || [])
      .filter((o) => !diskByPath.has(o.path))
      .map((o) => ({ id: o.id, path: o.path }));

    const dependencyDrift = [];
    for (const d of diskItems) {
      const o = ontoByPath.get(d.relPath);
      if (!o || !d.hasPackageJson) continue;
      const ontoDeps = [...(o.dependsOn || [])].sort();
      const missingInOnto = d.repoDeps.filter((x) => !ontoDeps.includes(x));
      const extraInOnto = ontoDeps.filter((x) => !d.repoDeps.includes(x));
      if (missingInOnto.length > 0 || extraInOnto.length > 0) {
        dependencyDrift.push({ id: o.id, path: d.relPath, missingInOnto, extraInOnto });
      }
    }

    return {
      diskCount: diskItems.length,
      ontologyCount: (ontoItems || []).length,
      missingInOntology,
      missingOnDisk,
      dependencyDrift,
    };
  };

  return {
    packages: checkGroup(disk.packages, map.packages),
    apps: checkGroup(disk.apps, map.apps),
  };
}

export function diffCatalogVsOntology(catalog, map) {
  const diffList = (catItems, ontoItems) => {
    const ontoById = new Map((ontoItems || []).map((i) => [i.id, i]));
    const catById = new Map(catItems.map((c) => [c.id, c]));
    return {
      catalogCount: catItems.length,
      ontologyCount: (ontoItems || []).length,
      missingInOntology: catItems.filter((c) => !ontoById.has(c.id)).map((c) => c.id),
      extraInOntology: (ontoItems || []).filter((o) => !catById.has(o.id)).map((o) => o.id),
      statusMismatches: catItems
        .filter((c) => ontoById.has(c.id) && ontoById.get(c.id).status !== c.status)
        .map((c) => ({ id: c.id, catalog: c.status, ontology: ontoById.get(c.id).status })),
    };
  };

  return {
    platformModules: diffList(catalog.platformModules, map.capabilities),
    domainModules: diffList(catalog.domainModules, map.domainModules),
    channels: diffList(catalog.channels, map.channels),
  };
}

export function diffLikeC4VsOntology(c4, map, infraTools) {
  const deviations = [];
  const activeApps = (map.apps || []).filter(
    (a) => !['retired', 'experimental'].includes(a.lifecycleStatus)
  );
  const c4Text = c4.rawText || '';

  if (c4.measuredOn && c4.measuredOn < '2026-12-14') {
    deviations.push({
      kind: 'stale_timestamp',
      detail: `gurudevi.c4 still states measured live on ${c4.measuredOn} (predates 2026-12-14 Singapore cutover)`,
    });
  }

  for (const app of activeApps) {
    const shortName = app.path.replace(/^apps\//, '');
    const mentioned =
      c4Text.toLowerCase().includes(shortName.toLowerCase()) ||
      (shortName === 'gurudevi-mobile' && /\bmobile\s*=\s*app\b/.test(c4Text)) ||
      (shortName === 'gurudevi-web' && /\bweb\s*=\s*app\b/.test(c4Text)) ||
      (shortName === 'sanctuary-api' && /\bapi\s*=\s*service\b/.test(c4Text));
    if (!mentioned) {
      deviations.push({
        kind: 'missing_app_in_c4',
        detail: `Active app ${app.id} (${app.path}) is not modeled in docs/architecture/model/gurudevi.c4`,
      });
    }
  }

  const activeRegion = infraTools.supabase?.configuration?.region;
  if (activeRegion && !c4Text.includes(activeRegion)) {
    deviations.push({
      kind: 'missing_region_in_c4',
      detail: `Active Supabase region (${activeRegion}) from docs/infra/tools/supabase.yaml is not reflected in gurudevi.c4`,
    });
  }

  return {
    exists: c4.exists,
    elementCount: c4.elements?.length || 0,
    measuredOn: c4.measuredOn,
    deviations,
  };
}

export function diffRealityVsSoftware(reality, map, pjc = { exists: false, features: [], actorNames: [] }) {
  const personIds = new Set((reality.persons || []).map((p) => p.id));
  const roleIds = new Set((reality.roleCapacities || []).map((r) => r.id));
  const subjectIds = new Set([...personIds, ...roleIds]);
  const bondIds = new Set((reality.bondArchetypes || []).map((b) => b.id));
  const orgIds = new Set((reality.organizations || []).map((o) => o.id));
  const ctxIds = new Set((reality.contexts || []).map((c) => c.id));

  const realityConcepts = new Map();
  for (const r of reality.relations || []) realityConcepts.set(r.id, { kind: 'relation', item: r });
  for (const c of reality.capacities || []) realityConcepts.set(c.id, { kind: 'capacity', item: c });
  for (const l of reality.worldLaws || []) realityConcepts.set(l.id, { kind: 'worldLaw', item: l });

  const softwareModules = [...(map.capabilities || []), ...(map.domainModules || [])];
  const pkgIds = new Set((map.packages || []).map((p) => p.id));
  const pjcFeatureIds = new Set((pjc.features || []).map((f) => f.id));

  const realizedByAll = new Map();
  const realizedByAdmitted = new Map();
  const ungroundedSoftware = [];
  const unknownRealityRefs = [];
  const unknownModulePackages = [];
  const unknownModulePjcFeatures = [];

  for (const mod of softwareModules) {
    for (const pkgRef of mod.ownedByPackages || []) {
      if (!pkgIds.has(pkgRef)) {
        unknownModulePackages.push({ moduleId: mod.id, pkgRef });
      }
    }
    if (pjc.exists) {
      for (const fRef of mod.pjcFeatures || []) {
        if (!pjcFeatureIds.has(fRef)) {
          unknownModulePjcFeatures.push({ moduleId: mod.id, featureRef: fRef });
        }
      }
    }

    const refs = mod.realizes || [];
    if (refs.length === 0) {
      ungroundedSoftware.push({ id: mod.id, status: mod.status });
      continue;
    }
    for (const ref of refs) {
      if (!realityConcepts.has(ref)) {
        unknownRealityRefs.push({ softwareId: mod.id, realityRef: ref });
        continue;
      }
      if (!realizedByAll.has(ref)) realizedByAll.set(ref, []);
      realizedByAll.get(ref).push(mod.id);
      if (mod.status === 'admitted') {
        if (!realizedByAdmitted.has(ref)) realizedByAdmitted.set(ref, []);
        realizedByAdmitted.get(ref).push(mod.id);
      }
    }
  }

  const unmodeledInSoftware = [];
  const skeletonOnlyInSoftware = [];
  for (const [id, meta] of realityConcepts.entries()) {
    const allRefs = realizedByAll.get(id) || [];
    const admittedRefs = realizedByAdmitted.get(id) || [];
    if (allRefs.length === 0) {
      unmodeledInSoftware.push({ id, kind: meta.kind });
    } else if (admittedRefs.length === 0) {
      skeletonOnlyInSoftware.push({ id, kind: meta.kind, plannedModules: allRefs });
    }
  }

  // Track Person / Bond-Conferred Roles, Contexts + PJC coverage
  const actorMappings = map.actorMappings || [];
  const mappedPjcActors = new Set();
  const unknownActorMappingRefs = [];
  const subjectsWithPjc = new Set();
  const livePjcActors = new Set(pjc.actorNames || []);

  for (const mapping of actorMappings) {
    if (mapping.realitySubject && !subjectIds.has(mapping.realitySubject)) {
      unknownActorMappingRefs.push({ mappingId: mapping.id, ref: mapping.realitySubject, kind: 'realitySubject' });
    }
    for (const bRef of mapping.viaBonds || []) {
      if (!bondIds.has(bRef)) {
        unknownActorMappingRefs.push({ mappingId: mapping.id, ref: bRef, kind: 'bondArchetype' });
      }
    }
    for (const ctxRef of mapping.realizedInContexts || []) {
      if (!ctxIds.has(ctxRef)) {
        unknownActorMappingRefs.push({ mappingId: mapping.id, ref: ctxRef, kind: 'context' });
      }
    }
    for (const name of mapping.pjcActorNames || []) {
      mappedPjcActors.add(name);
      if (mapping.realitySubject && livePjcActors.has(name)) {
        subjectsWithPjc.add(mapping.realitySubject);
      }
    }
  }

  const rolesWithoutPjcJourneys = (reality.roleCapacities || [])
    .filter((r) => !subjectsWithPjc.has(r.id))
    .map((r) => r.id);
  const unmappedPjcActors = [...livePjcActors].filter((n) => !mappedPjcActors.has(n));

  const usedOrgs = new Set();
  const usedContexts = new Set();
  for (const ctx of reality.contexts || []) {
    if (ctx.scopedToOrg && orgIds.has(ctx.scopedToOrg)) usedOrgs.add(ctx.scopedToOrg);
  }
  for (const rel of reality.relations || []) {
    if (rel.subjectHolder && !subjectIds.has(rel.subjectHolder)) {
      unknownActorMappingRefs.push({ mappingId: rel.id, ref: rel.subjectHolder, kind: 'subjectHolder' });
    }
    for (const bRef of rel.requiredBonds || []) {
      if (!bondIds.has(bRef)) {
        unknownActorMappingRefs.push({ mappingId: rel.id, ref: bRef, kind: 'requiredBond' });
      }
    }
    if (orgIds.has(rel.objectTarget)) usedOrgs.add(rel.objectTarget);
    if (ctxIds.has(rel.objectTarget)) usedContexts.add(rel.objectTarget);
    if (rel.inContext && ctxIds.has(rel.inContext)) usedContexts.add(rel.inContext);
  }
  for (const cap of reality.capacities || []) {
    if (cap.holder && !subjectIds.has(cap.holder)) {
      unknownActorMappingRefs.push({ mappingId: cap.id, ref: cap.holder, kind: 'holder' });
    }
    if (cap.inContext && ctxIds.has(cap.inContext)) usedContexts.add(cap.inContext);
  }
  const unreferencedContexts = [...ctxIds].filter((c) => !usedContexts.has(c));

  return {
    realityCounts: {
      persons: (reality.persons || []).length,
      roleCapacities: (reality.roleCapacities || []).length,
      bondArchetypes: (reality.bondArchetypes || []).length,
      erdConstraints: (reality.erdConstraints || []).length,
      sectorBoundaries: (reality.sectorBoundaries || []).length,
      organizations: (reality.organizations || []).length,
      temporalPatterns: (reality.temporalPatterns || []).length,
      spatialLoci: (reality.spatialLoci || []).length,
      knowledgeDomains: (reality.knowledgeDomains || []).length,
      curriculumFrameworks: (reality.curriculumFrameworks || []).length,
      resourceArchetypes: (reality.resourceArchetypes || []).length,
      endeavorArchetypes: (reality.endeavorArchetypes || []).length,
      eventArchetypes: (reality.eventArchetypes || []).length,
      exchangeArchetypes: (reality.exchangeArchetypes || []).length,
      trustPolicies: (reality.trustPolicies || []).length,
      knowledgeSystems: (reality.knowledgeSystems || []).length,
      systemParadigms: (reality.systemParadigms || []).length,
      systemGoals: (reality.systemGoals || []).length,
      normativeInstruments: (reality.normativeInstruments || []).length,
      informationFlows: (reality.informationFlows || []).length,
      causalLinks: (reality.causalLinks || []).length,
      contexts: (reality.contexts || []).length,
      relations: (reality.relations || []).length,
      capacities: (reality.capacities || []).length,
      worldLaws: (reality.worldLaws || []).length,
    },
    admittedCoverage: realizedByAdmitted.size,
    totalTrackableRealityConcepts: realityConcepts.size,
    unmodeledInSoftware,
    skeletonOnlyInSoftware,
    ungroundedSoftware,
    unknownRealityRefs,
    unknownModulePackages,
    unknownModulePjcFeatures,
    actorCoverage: {
      totalRoles: roleIds.size,
      rolesWithPjcJourneys: roleIds.size - rolesWithoutPjcJourneys.length,
      rolesWithoutPjcJourneys,
      unmappedPjcActors,
      unknownActorMappingRefs,
    },
    unreferencedContexts,
    orgParticipationCount: usedOrgs.size,
  };
}

export function extractZModelBondFacts(rootDir) {
  const zmodelPath = path.join(rootDir, 'packages', 'schema', 'schema.zmodel');
  if (!fs.existsSync(zmodelPath)) return { exists: false };
  const src = fs.readFileSync(zmodelPath, 'utf8');
  const userBlock = src.match(/model User \{([\s\S]*?)\n\}/)?.[1] || '';
  const bondBlock = src.match(/model Bond \{([\s\S]*?)\n\}/)?.[1] || '';
  const guardianBlock = src.match(/model GuardianBond \{([\s\S]*?)\n\}/)?.[1] || '';

  const userHasCapacity = /^\s*capacity\s+String/m.test(userBlock) && !/\/\/\/\s*@deprecated[^\n]*\n\s*capacity\s+String/.test(userBlock);
  const userHasCitizenship = /^\s*citizenship\s+String/m.test(userBlock) && !/\/\/\/\s*@deprecated[^\n]*\n\s*citizenship\s+String/.test(userBlock);
  const bondHasCitizenship = /^\s*citizenship\s+String/m.test(bondBlock);
  const bondHasClientCreatePolicy = /@@allow\('create'/.test(bondBlock);
  const statusCommentMatch = bondBlock.match(/status\s+String[^\n]*\/\/\s*([^\n]+)/)?.[1] || '';
  const bondStatusHints = statusCommentMatch
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    exists: true,
    path: 'packages/schema/schema.zmodel',
    userHasCapacity,
    userHasCitizenship,
    bondHasCitizenship,
    bondHasClientCreatePolicy,
    bondStatusHints,
    hasGuardianBondModel: guardianBlock.length > 0,
  };
}

export function extractSqlBondFacts(rootDir) {
  const migDir = path.join(rootDir, 'apps', 'gurudevi-mobile', 'supabase', 'migrations');
  if (!fs.existsSync(migDir)) return { exists: false };
  const files = fs
    .readdirSync(migDir)
    .filter((f) => /^\d+.*\.sql$/.test(f))
    .sort();
  const readMig = (name) => {
    const p = path.join(migDir, name);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  };

  const extractInList = (text, checkName) => {
    const re = new RegExp(`${checkName}[\\s\\S]{0,120}?CHECK\\s*\\([^)]*?IN\\s*\\(([^)]+)\\)`, 'i');
    const m = text.match(re)?.[1] || '';
    return [...m.matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };

  let bondsStatusEnum = [];
  let bondsCitizenshipEnum = [];
  let guardianBondStatusEnum = [];
  let hasCapacityBody = '';
  let revokeBondBody = '';
  let approveJoinBody = '';
  let hasServerOwnedRevoke = false;

  for (const file of files) {
    const sql = readMig(file);
    const statusVals = extractInList(sql, 'bonds_status_check');
    if (statusVals.length > 0) bondsStatusEnum = statusVals;
    const citVals = extractInList(sql, 'bonds_citizenship_check');
    if (citVals.length > 0) bondsCitizenshipEnum = citVals;
    const gMatch = sql.match(/guardian_bonds[\s\S]*?status text[^\n]*IN\s*\(([^)]+)\)/i)?.[1] || '';
    if (gMatch) guardianBondStatusEnum = [...gMatch.matchAll(/'([^']+)'/g)].map((x) => x[1]);

    const capM = sql.match(/CREATE OR REPLACE FUNCTION public\.has_capacity\([\s\S]*?AS\s+\$\$[\s\S]*?\$\$;/i)?.[0];
    if (capM) hasCapacityBody = capM;

    const revM = sql.match(/CREATE OR REPLACE FUNCTION public\.revoke_school_bond\([\s\S]*?AS\s+\$\$[\s\S]*?\$\$;/i)?.[0];
    if (revM) revokeBondBody = revM;

    const appM = sql.match(/CREATE OR REPLACE FUNCTION public\.approve_school_join_request\([\s\S]*?AS\s+\$\$[\s\S]*?\$\$;/i)?.[0];
    if (appM) approveJoinBody = appM;

    if (/revoke insert, update, delete, truncate on table public\.bonds from anon, authenticated/i.test(sql)) {
      hasServerOwnedRevoke = true;
    }
  }

  const hasCapacityChecksStatus = /status\s*=\s*'active'/.test(hasCapacityBody) && /valid_until/.test(hasCapacityBody);
  const hasHardDeleteOnBonds = /DELETE FROM public\.bonds\b/i.test(revokeBondBody);
  const stillUpdatesUsersCitizenship = /UPDATE public\.users[\s\S]*?SET[\s\S]*?citizenship\s*=/i.test(approveJoinBody);

  return {
    exists: true,
    bondsStatusEnum,
    bondsCitizenshipEnum,
    guardianBondStatusEnum,
    hasCapacityChecksStatus,
    hasHardDeleteOnBonds,
    stillUpdatesUsersCitizenship,
    hasServerOwnedRevoke,
  };
}

export function extractZodBondFacts(rootDir) {
  const schemaPath = path.join(rootDir, 'packages', 'core', 'src', 'logic', 'schemas', 'identity.schema.ts');
  if (!fs.existsSync(schemaPath)) return { exists: false };
  const src = fs.readFileSync(schemaPath, 'utf8');
  const bondBlock = src.match(/export const BondSchema = z[\s\S]*?\.catchall/)?.[0] || '';
  const statusEnum = [...(bondBlock.match(/status:\s*z\s*\.enum\(\[([^\]]+)\]/)?.[1] || '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const citizenshipEnum = [...(bondBlock.match(/z\.enum\(\[([^\]]*FIRST_CLASS[^\]]*)\]/)?.[1] || '').matchAll(/'([^']+)'/g)].map((m) => m[1]);

  return {
    exists: true,
    path: 'packages/core/src/logic/schemas/identity.schema.ts',
    statusEnum,
    citizenshipEnum,
  };
}

export function extractDocsBondFacts(rootDir) {
  const authDocPath = path.join(rootDir, 'docs', 'architecture', 'authority-model.md');
  if (!fs.existsSync(authDocPath)) return { exists: false };
  const src = fs.readFileSync(authDocPath, 'utf8');
  const staleNoColumnClaim = /`bonds` has no column/.test(src);
  const lifecycleMatch = src.match(/### Bond lifecycle\s+`([^`]+)`/)?.[1] || '';
  const docLifecycleStates = lifecycleMatch
    .replace(/\([^)]*\)/g, '')
    .split(/→|->/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    exists: true,
    path: 'docs/architecture/authority-model.md',
    staleNoColumnClaim,
    docLifecycleStates,
  };
}

export function diffBondAndSchemaAlignment(rootDir, reality) {
  const zmodel = extractZModelBondFacts(rootDir);
  const sql = extractSqlBondFacts(rootDir);
  const zod = extractZodBondFacts(rootDir);
  const docs = extractDocsBondFacts(rootDir);

  const canonicalLifecycle = [
    ...new Set((reality.bondArchetypes || []).flatMap((b) => b.lifecycleStates || [])),
  ];

  const deviations = [];
  if (zmodel.exists) {
    if (!zmodel.bondHasCitizenship) {
      deviations.push({
        kind: 'zmodel_missing_bond_citizenship',
        file: zmodel.path,
        detail: 'model Bond in schema.zmodel lacks `citizenship` field even though SQL migration 20261106010000 added public.bonds.citizenship',
      });
    }
    if (zmodel.userHasCapacity || zmodel.userHasCitizenship) {
      deviations.push({
        kind: 'zmodel_legacy_user_role_citizenship_fields',
        file: zmodel.path,
        detail: `model User still carries legacy fields (${[zmodel.userHasCapacity && 'capacity', zmodel.userHasCitizenship && 'citizenship'].filter(Boolean).join(', ')}); Reality invariant places them solely on Bond`,
      });
    }
    if (zmodel.bondHasClientCreatePolicy && sql.hasServerOwnedRevoke) {
      deviations.push({
        kind: 'zmodel_client_bond_create_policy_drift',
        file: zmodel.path,
        detail: "model Bond still declares `@@allow('create', user_id == auth().id)` while SQL migration 20261106010000 revoked authenticated writes on public.bonds",
      });
    }
  }

  const includesAllCanonical = (canon, actual) => canon.every((x) => actual.includes(x));
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  if (canonicalLifecycle.length > 0) {
    if (sql.exists && !includesAllCanonical(canonicalLifecycle, sql.bondsStatusEnum)) {
      deviations.push({
        kind: 'lifecycle_enum_drift_sql',
        file: 'apps/gurudevi-mobile/supabase/migrations',
        detail: `SQL public.bonds status [${sql.bondsStatusEnum.join(', ')}] does not cover Reality/authority-model normative lifecycle [${canonicalLifecycle.join(', ')}]`,
      });
    }
    if (zod.exists && !includesAllCanonical(canonicalLifecycle, zod.statusEnum)) {
      deviations.push({
        kind: 'lifecycle_enum_drift_zod',
        file: zod.path,
        detail: `Zod BondSchema.status [${zod.statusEnum.join(', ')}] does not cover Reality [${canonicalLifecycle.join(', ')}]`,
      });
    }
    if (sql.exists && sql.guardianBondStatusEnum.length > 0 && !sameSet(canonicalLifecycle, sql.guardianBondStatusEnum)) {
      deviations.push({
        kind: 'lifecycle_enum_drift_guardian_bonds',
        file: 'apps/gurudevi-mobile/supabase/migrations/20260908010000_multi_perspective_tables.sql',
        detail: `SQL public.guardian_bonds uses separate status enum [${sql.guardianBondStatusEnum.join(', ')}] alongside public.bonds`,
      });
    }
  }

  if (sql.exists) {
    if (!sql.hasCapacityChecksStatus) {
      deviations.push({
        kind: 'sql_has_capacity_missing_active_status_filter',
        file: 'apps/gurudevi-mobile/supabase/migrations/20260504000000_rebac_purge_legacy.sql',
        detail: "public.has_capacity() queries public.bonds without checking status = 'active' or validity window",
      });
    }
    if (sql.hasHardDeleteOnBonds) {
      deviations.push({
        kind: 'sql_hard_deletes_bonds',
        file: 'apps/gurudevi-mobile/supabase/migrations/20260726000004_official_school_invite_claim.sql',
        detail: 'Migration contains `DELETE FROM public.bonds`, violating Reality `persistsHistoryOnEnd: true` (ended/revoked bonds must retain audit history)',
      });
    }
    if (sql.stillUpdatesUsersCitizenship) {
      deviations.push({
        kind: 'sql_legacy_users_citizenship_write',
        file: 'apps/gurudevi-mobile/supabase/migrations/20261106010000_server_owned_bonds_and_citizenship.sql',
        detail: 'approve_school_join_request still writes `UPDATE public.users SET citizenship = ...` on Person row',
      });
    }
  }

  if (docs.exists && docs.staleNoColumnClaim) {
    deviations.push({
      kind: 'doc_stale_no_citizenship_column',
      file: docs.path,
      detail: 'authority-model.md still states "`bonds` has no column" even though 20261106010000 added public.bonds.citizenship',
    });
  }

  return {
    canonicalLifecycle,
    zmodel,
    sql,
    zod,
    docs,
    deviations,
  };
}

export function extractOrgAndSchemaFacts(rootDir) {
  const readRel = (relPath) => {
    const abs = path.join(rootDir, relPath);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  };

  const sriLankanPath = 'packages/core/src/constants/SriLankanSchools.ts';
  const schoolSchemaPath = 'packages/core/src/logic/schemas/school.schema.ts';
  const identitySchemaPath = 'packages/core/src/logic/schemas/identity.schema.ts';
  const zmodelPath = 'packages/schema/schema.zmodel';
  const securityPath = 'apps/sanctuary-api/src/security/security.ts';
  const tuitionSqlPath = 'apps/gurudevi-mobile/supabase/migrations/20260908010000_multi_perspective_tables.sql';
  const institutionsDocPath = 'docs/architecture/domains/ops/institutions.md';

  const sriLankanSrc = readRel(sriLankanPath);
  const schoolSchemaSrc = readRel(schoolSchemaPath);
  const identitySchemaSrc = readRel(identitySchemaPath);
  const zmodelSrc = readRel(zmodelPath);
  const securitySrc = readRel(securityPath);
  const tuitionSqlSrc = readRel(tuitionSqlPath);
  const institutionsDocSrc = readRel(institutionsDocPath);

  const extractQuotedOrIdentKeys = (block) => {
    const keys = [];
    for (const m of block.matchAll(/^\s*(?:'([^']+)'|([A-Za-z0-9_]+))\s*:/gm)) {
      keys.push(m[1] || m[2]);
    }
    return keys;
  };

  let sriLankanSchoolTypes = [];
  if (sriLankanSrc) {
    const typesBlock =
      sriLankanSrc.match(/export const SRI_LANKAN_SCHOOL_TYPES[\s\S]*?=\s*\{([\s\S]*?)\}\s*as const/)?.[1] || '';
    sriLankanSchoolTypes = [...typesBlock.matchAll(/^\s{2}(?:'([^']+)'|([A-Za-z0-9_]+))\s*:\s*\{/gm)].map(
      (m) => m[1] || m[2]
    );
    if (sriLankanSchoolTypes.length === 0) {
      sriLankanSchoolTypes = extractQuotedOrIdentKeys(typesBlock);
    }
  }

  let schoolKindEnum = [];
  let schoolLevelEnum = [];
  if (schoolSchemaSrc) {
    const kindRaw = schoolSchemaSrc.match(/export const SchoolKindSchema\s*=\s*z\.enum\(\[([^\]]+)\]/s)?.[1] || '';
    const levelRaw = schoolSchemaSrc.match(/export const SchoolLevelSchema\s*=\s*z\.enum\(\[([^\]]+)\]/s)?.[1] || '';
    schoolKindEnum = [...kindRaw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    schoolLevelEnum = [...levelRaw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  }

  let bondEntityTypes = [];
  if (identitySchemaSrc) {
    const bondBlock = identitySchemaSrc.match(/export const BondSchema = z[\s\S]*?\.catchall/)?.[0] || '';
    const entityRaw = bondBlock.match(/entity_type:\s*z\.enum\(\[([^\]]+)\]/s)?.[1] || '';
    bondEntityTypes = [...entityRaw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  }

  const schoolBlock = zmodelSrc ? zmodelSrc.match(/model School\s*\{[\s\S]*?\n\}/)?.[0] || '' : '';
  let zmodelSchoolHasKindOrSector = false;
  let zmodelSchoolHasStatus = false;
  let zmodelSchoolHasPermissiveCreate = false;
  let hasDualAcademicHierarchy = false;
  if (zmodelSrc) {
    zmodelSchoolHasKindOrSector = /\b(school_kind|sector|kind)\b/.test(schoolBlock);
    zmodelSchoolHasStatus = /\bstatus\b/.test(schoolBlock);
    zmodelSchoolHasPermissiveCreate =
      /@@allow\(\s*['"]create['"]\s*,\s*auth\(\)\s*!=\s*null\s*\)/.test(schoolBlock) &&
      !/FROZEN_LEGACY_BRIDGE/.test(schoolBlock);
    const hasNewCycleHierarchy =
      /^model AcademicCycle\b/m.test(zmodelSrc) &&
      /^model GradeLevel\b/m.test(zmodelSrc) &&
      /^model GradeClass\b/m.test(zmodelSrc);
    const hasLegacyHierarchy =
      /^model Classroom\b/m.test(zmodelSrc) || /^model SchoolGrade\b/m.test(zmodelSrc);
    hasDualAcademicHierarchy = hasNewCycleHierarchy && hasLegacyHierarchy;
  }

  const hasCleanCensusSplit = Boolean(sriLankanSrc && /export const\s*\{[^}]*\}\s*=\s*SRI_LANKAN_SCHOOL_TYPES|SRI_LANKAN_CENSUS_SCHOOL_TYPES/.test(sriLankanSrc));
  const personalDeprecated = Boolean(sriLankanSrc && /@deprecated[^\n]*\n\s*personal_workspace\s*:/.test(sriLankanSrc));
  const tuitionCreatorRefUsers = Boolean(
    zmodelSrc && /model TuitionInstitute\s*\{[\s\S]*?creator\s+User\?/m.test(zmodelSrc)
  );

  let securityAllowedEntityTypes = [];
  if (securitySrc) {
    const guardMatch = securitySrc.match(/bond\.entity_type\s*!==[\s\S]{0,160}/)?.[0] || '';
    securityAllowedEntityTypes = [...guardMatch.matchAll(/bond\.entity_type\s*!==\s*'([^']+)'/g)].map((m) => m[1]);
  }

  const hasSeparateTuitionTable = Boolean(
    tuitionSqlSrc && /CREATE TABLE IF NOT EXISTS public\.tuition_institutes\b/i.test(tuitionSqlSrc)
  );
  const tuitionUsesAuthUsersFk = Boolean(
    tuitionSqlSrc && /tuition_institutes[\s\S]*?REFERENCES auth\.users\(id\)/i.test(tuitionSqlSrc)
  );

  const institutionsHasLegacyPolymath = Boolean(
    institutionsDocSrc && /\bPolymath\b/.test(institutionsDocSrc)
  );

  return {
    paths: {
      sriLankanPath,
      schoolSchemaPath,
      identitySchemaPath,
      zmodelPath,
      securityPath,
      tuitionSqlPath,
      institutionsDocPath,
    },
    sriLankanSchoolTypes,
    schoolKindEnum,
    schoolLevelEnum,
    bondEntityTypes,
    zmodelSchoolHasKindOrSector,
    zmodelSchoolHasStatus,
    zmodelSchoolHasPermissiveCreate,
    hasDualAcademicHierarchy,
    hasCleanCensusSplit,
    personalDeprecated,
    tuitionCreatorRefUsers,
    securityAllowedEntityTypes,
    hasSeparateTuitionTable,
    tuitionUsesAuthUsersFk: tuitionUsesAuthUsersFk && !tuitionCreatorRefUsers,
    institutionsHasLegacyPolymath,
  };
}

export function diffOrgAndEntityAlignment(rootDir, reality) {
  const facts = extractOrgAndSchemaFacts(rootDir);
  const deviations = [];

  const nonOrgSchoolKeys = facts.sriLankanSchoolTypes.filter((k) => /personal/i.test(k));
  if (
    facts.sriLankanSchoolTypes.length > 0 &&
    !(facts.hasCleanCensusSplit && facts.personalDeprecated) &&
    (nonOrgSchoolKeys.length > 0 || facts.schoolKindEnum.length > 0 || facts.schoolLevelEnum.length > 0)
  ) {
    deviations.push({
      kind: 'org_school_type_taxonomy_split',
      file: `${facts.paths.sriLankanPath} <-> ${facts.paths.schoolSchemaPath}`,
      detail: `SRI_LANKAN_SCHOOL_TYPES=[${facts.sriLankanSchoolTypes.join(', ')}] differs from SchoolKindSchema=[${facts.schoolKindEnum.join(', ')}] and SchoolLevelSchema=[${facts.schoolLevelEnum.join(', ')}]${nonOrgSchoolKeys.length > 0 ? ` (contains non-org type: ${nonOrgSchoolKeys.join(', ')})` : ''}`,
    });
  }

  if (!facts.zmodelSchoolHasKindOrSector || !facts.zmodelSchoolHasStatus) {
    const missing = [];
    if (!facts.zmodelSchoolHasKindOrSector) missing.push('school_kind/sector');
    if (!facts.zmodelSchoolHasStatus) missing.push('status');
    deviations.push({
      kind: 'zmodel_school_missing_kind_and_status',
      file: facts.paths.zmodelPath,
      detail: `model School lacks ${missing.join(' and ')} columns while SchoolSchema/SchoolKindSchema declare them`,
    });
  }

  if (facts.zmodelSchoolHasPermissiveCreate) {
    deviations.push({
      kind: 'zmodel_school_permissive_client_create',
      file: facts.paths.zmodelPath,
      detail: `model School permits direct client create via @@allow('create', auth() != null) bypassing /api/v1 provisioning`,
    });
  }

  if (
    facts.securityAllowedEntityTypes.length > 0 &&
    facts.bondEntityTypes.length > facts.securityAllowedEntityTypes.length
  ) {
    const excluded = facts.bondEntityTypes.filter((t) => !facts.securityAllowedEntityTypes.includes(t));
    deviations.push({
      kind: 'api_entity_type_narrower_than_bond_schema',
      file: `${facts.paths.securityPath} <-> ${facts.paths.identitySchemaPath}`,
      detail: `security.ts allows only [${facts.securityAllowedEntityTypes.join(', ')}] whereas BondSchema declares [${facts.bondEntityTypes.join(', ')}] (excludes ${excluded.join(', ')}; also lacks FAMILY / TUITION_INSTITUTE)`,
    });
  }

  if (facts.hasSeparateTuitionTable) {
    deviations.push({
      kind: 'org_tuition_institute_silo',
      file: facts.paths.tuitionSqlPath,
      detail: `public.tuition_institutes lives outside public.schools/bonds${facts.tuitionUsesAuthUsersFk ? ' and created_by references auth.users(id) instead of public.users(id)' : ''}`,
    });
  }

  if (facts.hasDualAcademicHierarchy) {
    deviations.push({
      kind: 'org_dual_academic_hierarchy',
      file: facts.paths.zmodelPath,
      detail: `Legacy Classroom/SchoolGrade coexist alongside AcademicCycle/GradeLevel/GradeClass`,
    });
  }

  if (facts.institutionsHasLegacyPolymath) {
    deviations.push({
      kind: 'org_doc_legacy_polymath_term',
      file: facts.paths.institutionsDocPath,
      detail: `Contains retired "Polymath" naming`,
    });
  }

  return {
    realitySectors: (reality.sectorBoundaries || []).map((s) => s.sector),
    realityOrgsCount: (reality.organizations || []).length,
    facts,
    deviations,
  };
}

export function extractSpacetimeFacts(rootDir) {
  const readRel = (relPath) => {
    const abs = path.join(rootDir, relPath);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  };

  const zmodelPath = 'packages/schema/schema.zmodel';
  const sriLankanPath = 'packages/core/src/constants/SriLankanSchools.ts';
  const zmodelSrc = readRel(zmodelPath);
  const sriLankanSrc = readRel(sriLankanPath);

  const intervalConventions = new Set();
  let timetableMissingCycleOrTimezone = false;
  let libraryMixesGeoAndVirtual = false;
  let eduSchoolUsesUnsupportedGeo = false;
  let tuitionLacksJurisdictionOrGeo = false;
  let hasJurisdictionModel = false;

  if (zmodelSrc) {
    if (/\bvalid_from\b[\s\S]{0,120}\bvalid_until\b/.test(zmodelSrc)) intervalConventions.add('valid_from/valid_until');
    if (/\bvalid_from\b[\s\S]{0,120}\bvalid_to\b/.test(zmodelSrc)) intervalConventions.add('valid_from/valid_to');
    if (/\bstarts_at\b[\s\S]{0,120}\bends_at\b/.test(zmodelSrc)) intervalConventions.add('starts_at/ends_at');
    if (/\beffective_from\b[\s\S]{0,120}\beffective_to\b/.test(zmodelSrc)) intervalConventions.add('effective_from/effective_to');
    if (/\bstart_date\b[\s\S]{0,120}\bend_date\b/.test(zmodelSrc)) intervalConventions.add('start_date/end_date');

    const timetableBlock = zmodelSrc.match(/model TimetablePeriod\s*\{[\s\S]*?\n\}/)?.[0] || '';
    timetableMissingCycleOrTimezone = Boolean(
      timetableBlock &&
        /\bday_of_week\b/.test(timetableBlock) &&
        (!/\bacademic_cycle_id\b/.test(timetableBlock) || !/\btimezone\b/.test(timetableBlock) || !/\bschool_id\b/.test(timetableBlock))
    );

    const libraryBlock = zmodelSrc.match(/model LibraryResource\s*\{[\s\S]*?\n\}/)?.[0] || '';
    libraryMixesGeoAndVirtual = Boolean(
      libraryBlock &&
        /\blatitude\b/.test(libraryBlock) &&
        /\blongitude\b/.test(libraryBlock) &&
        /\bmap_x\b/.test(libraryBlock) &&
        /\bmap_y\b/.test(libraryBlock)
    );

    const eduBlock = zmodelSrc.match(/model EduSchool\s*\{[\s\S]*?\n\}/)?.[0] || '';
    eduSchoolUsesUnsupportedGeo = Boolean(eduBlock && /Unsupported\(\s*["']geography["']\s*\)/.test(eduBlock));

    const tuitionBlock = zmodelSrc.match(/model TuitionInstitute\s*\{[\s\S]*?\n\}/)?.[0] || '';
    tuitionLacksJurisdictionOrGeo = Boolean(
      tuitionBlock &&
        /\baddress\b/.test(tuitionBlock) &&
        !/\b(jurisdiction|province_id|zone_id|location)\b/.test(tuitionBlock)
    );

    hasJurisdictionModel = /^model JurisdictionNode\b/m.test(zmodelSrc);
  }

  const hasStaticProvinces = Boolean(sriLankanSrc && /export const SRI_LANKAN_PROVINCES\b/.test(sriLankanSrc));

  return {
    paths: {
      zmodelPath,
      sriLankanPath,
    },
    intervalConventions: [...intervalConventions],
    timetableMissingCycleOrTimezone,
    libraryMixesGeoAndVirtual,
    eduSchoolUsesUnsupportedGeo,
    tuitionLacksJurisdictionOrGeo,
    hasJurisdictionModel,
    hasStaticProvinces,
  };
}

export function diffSpacetimeAlignment(rootDir, reality) {
  const facts = extractSpacetimeFacts(rootDir);
  const deviations = [];

  if (facts.intervalConventions.length >= 3) {
    deviations.push({
      kind: 'spacetime_inconsistent_interval_field_names',
      file: facts.paths.zmodelPath,
      detail: `ZModel uses ${facts.intervalConventions.length} incompatible interval field pairs: [${facts.intervalConventions.join(', ')}]`,
    });
  }

  if (facts.timetableMissingCycleOrTimezone) {
    deviations.push({
      kind: 'spacetime_timetable_missing_cycle_and_timezone',
      file: facts.paths.zmodelPath,
      detail: 'model TimetablePeriod stores day_of_week + string start_time/end_time scoped to user_id without school_id, academic_cycle_id, or IANA timezone',
    });
  }

  if (facts.libraryMixesGeoAndVirtual) {
    deviations.push({
      kind: 'spacetime_spatial_mixed_geo_and_virtual_coords',
      file: facts.paths.zmodelPath,
      detail: 'model LibraryResource mixes physical WGS84 GPS coordinates (latitude/longitude) with virtual knowledge-map coordinates (map_x/map_y/island_id) on one table',
    });
  }

  if (facts.hasJurisdictionModel && (facts.hasStaticProvinces || facts.tuitionLacksJurisdictionOrGeo)) {
    deviations.push({
      kind: 'spacetime_jurisdiction_code_split',
      file: `${facts.paths.sriLankanPath} <-> ${facts.paths.zmodelPath}`,
      detail: 'Static province/district codes (SRI_LANKAN_PROVINCES/DISTRICTS) are separate from JurisdictionNode/EduSchool IDs, and TuitionInstitute relies on unindexed free-text address/city',
    });
  }

  if (facts.eduSchoolUsesUnsupportedGeo) {
    deviations.push({
      kind: 'spacetime_postgis_unsupported_in_zmodel',
      file: facts.paths.zmodelPath,
      detail: 'EduSchool.location uses Unsupported("geography")? (invisible to typed ZenStack queries; requires explicit SQL/PostGIS boundary)',
    });
  }

  return {
    temporalCount: (reality.temporalPatterns || []).length,
    spatialCount: (reality.spatialLoci || []).length,
    facts,
    deviations,
  };
}

export function extractKnowledgeResourceEndeavorFacts(rootDir) {
  const readRel = (relPath) => {
    const abs = path.join(rootDir, relPath);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  };

  const zmodelPath = 'packages/schema/schema.zmodel';
  const sriLankanPath = 'packages/core/src/constants/SriLankanSchools.ts';
  const libraryCardPath = 'docs/architecture/domains/library/resources.md';
  const zmodelSrc = readRel(zmodelPath);
  const sriLankanSrc = readRel(sriLankanPath);

  let subjectLockedToSchool = false;
  let userSubjectsUntypedStringArray = false;
  let hasCanonicalCurriculumModel = false;
  let lessonMaterialOwnedByClassroom = false;
  let flatLibraryRowWithoutVersions = false;
  let inventoryUsesInlineRoleRls = false;
  let hasProgramProjectModels = false;
  let hasGiftTables = false;

  if (zmodelSrc) {
    const subjectBlock = zmodelSrc.match(/model Subject\s*\{[\s\S]*?\n\}/)?.[0] || '';
    subjectLockedToSchool = Boolean(
      subjectBlock &&
        /\bschool_id\b/.test(subjectBlock) &&
        !/\b(knowledge_domain_id|curriculum_id)\b/.test(subjectBlock)
    );

    const userBlock = zmodelSrc.match(/model User\s*\{[\s\S]*?\n\}/)?.[0] || '';
    userSubjectsUntypedStringArray = Boolean(userBlock && /\bsubjects_taught\s+String\[\]/.test(userBlock));

    hasCanonicalCurriculumModel =
      /^model CurriculumFramework\b/m.test(zmodelSrc) || /^model KnowledgeDomain\b/m.test(zmodelSrc);

    const lessonBlock = zmodelSrc.match(/model Lesson\s*\{[\s\S]*?\n\}/)?.[0] || '';
    const materialBlock = zmodelSrc.match(/model Material\s*\{[\s\S]*?\n\}/)?.[0] || '';
    lessonMaterialOwnedByClassroom = Boolean(
      lessonBlock && materialBlock && /\bclassroom_id\b/.test(lessonBlock) && /\bclassroom_id\b/.test(materialBlock)
    );

    const libBlock = zmodelSrc.match(/model LibraryResource\s*\{[\s\S]*?\n\}/)?.[0] || '';
    flatLibraryRowWithoutVersions = Boolean(
      libBlock &&
        /\btitle_si\b/.test(libBlock) &&
        /\bcurriculum_aligned\b/.test(libBlock) &&
        !/^model ContentWork\b/m.test(zmodelSrc)
    );

    const invBlock = zmodelSrc.match(/model InventoryItem\s*\{[\s\S]*?\n\}/)?.[0] || '';
    const invReqBlock = zmodelSrc.match(/model InventoryRequest\s*\{[\s\S]*?\n\}/)?.[0] || '';
    inventoryUsesInlineRoleRls = Boolean(
      (invBlock && /capacity\s*==\s*['"]teacher['"]/.test(invBlock)) ||
        (invReqBlock && /capacity\s*==\s*['"]section_head['"]/.test(invReqBlock))
    );

    hasProgramProjectModels =
      /^model EndeavorProgram\b/m.test(zmodelSrc) || /^model Program\b/m.test(zmodelSrc);
    hasGiftTables = /^model ThuthimalGift\b/m.test(zmodelSrc) && /^model GratitudeGift\b/m.test(zmodelSrc);
  }

  const hasStaticSyllabusConstants = Boolean(
    sriLankanSrc &&
      /export const SYLLABUS_VERSIONS\b/.test(sriLankanSrc) &&
      /export const SRI_LANKAN_SUBJECTS_BY_LEVEL\b/.test(sriLankanSrc)
  );

  return {
    paths: { zmodelPath, sriLankanPath, libraryCardPath },
    subjectLockedToSchool,
    userSubjectsUntypedStringArray,
    hasCanonicalCurriculumModel,
    hasStaticSyllabusConstants,
    lessonMaterialOwnedByClassroom,
    flatLibraryRowWithoutVersions,
    inventoryUsesInlineRoleRls,
    hasProgramProjectModels,
    hasGiftTables,
  };
}

export function diffKnowledgeResourceEndeavorAlignment(rootDir, reality) {
  const facts = extractKnowledgeResourceEndeavorFacts(rootDir);
  const deviations = [];

  if (facts.subjectLockedToSchool || facts.userSubjectsUntypedStringArray) {
    deviations.push({
      kind: 'knowledge_subject_locked_to_school',
      file: facts.paths.zmodelPath,
      detail: 'model Subject requires school_id with no canonical KnowledgeDomain/CurriculumFramework root, and User.subjects_taught is an untyped String[]',
    });
  }

  if (facts.hasStaticSyllabusConstants && !facts.hasCanonicalCurriculumModel) {
    deviations.push({
      kind: 'knowledge_syllabus_isolated_in_static_ts',
      file: `${facts.paths.sriLankanPath} <-> ${facts.paths.zmodelPath}`,
      detail: 'SYLLABUS_VERSIONS (legacy/reform2026) and SRI_LANKAN_SUBJECTS_BY_LEVEL live only in static TypeScript without ZModel KnowledgeDomain/Curriculum tables',
    });
  }

  if (facts.lessonMaterialOwnedByClassroom) {
    deviations.push({
      kind: 'resource_content_owned_by_classroom',
      file: `${facts.paths.zmodelPath} <-> ${facts.paths.libraryCardPath}`,
      detail: 'model Lesson and model Material are owned by classroom_id instead of Person/Work (contrary to library/resources.md Axiom 1)',
    });
  }

  if (facts.flatLibraryRowWithoutVersions) {
    deviations.push({
      kind: 'resource_flat_library_row_without_versions',
      file: `${facts.paths.zmodelPath} <-> ${facts.paths.libraryCardPath}`,
      detail: 'model LibraryResource uses fixed title_si/ta/en columns, boolean curriculum_aligned, and stored counters instead of immutable Work -> Version -> Variant -> Pack',
    });
  }

  if (facts.inventoryUsesInlineRoleRls) {
    deviations.push({
      kind: 'resource_inventory_uses_inline_role_rls',
      file: facts.paths.zmodelPath,
      detail: "InventoryItem/InventoryRequest inline @@allow capacity == 'teacher'/'section_head' checks instead of server/Cedar authority policies",
    });
  }

  if (!facts.hasProgramProjectModels && facts.hasGiftTables) {
    deviations.push({
      kind: 'endeavor_edcare_program_project_unmodeled',
      file: facts.paths.zmodelPath,
      detail: 'No Program/Project/Activity tables exist yet for EdKind/EdLife/EdResearch endeavors; only isolated ThuthimalGift/GratitudeGift tables are present',
    });
  }

  return {
    knowledgeCount: (reality.knowledgeDomains || []).length,
    curriculumCount: (reality.curriculumFrameworks || []).length,
    resourceCount: (reality.resourceArchetypes || []).length,
    endeavorCount: (reality.endeavorArchetypes || []).length,
    facts,
    deviations,
  };
}

export function extractEventExchangeTrustFacts(rootDir) {
  const readRel = (relPath) => {
    const abs = path.join(rootDir, relPath);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  };

  const zmodelPath = 'packages/schema/schema.zmodel';
  const erpTypesPath = 'packages/core/src/types/InstitutionalERP.ts';
  const workforcePath = 'packages/workforce/src/workforceService.ts';
  const zmodelSrc = readRel(zmodelPath);
  const erpSrc = readRel(erpTypesPath);
  const workforceSrc = readRel(workforcePath);

  let unscopedFinanceModels = [];
  let directMessageMissingMinorGuard = false;
  let erpMissingPersistence = false;
  let inlineCommsZmodelRls = false;

  if (zmodelSrc) {
    for (const modelName of ['Account', 'FinancialTransaction', 'Budget', 'PaymentIntent', 'Invoice']) {
      const block = zmodelSrc.match(new RegExp(`model ${modelName}\\s*\\{[\\s\\S]*?\\n\\}`))?.[0] || '';
      if (block && !/\b(school_id|entity_id|organization_id)\b/.test(block)) {
        unscopedFinanceModels.push(modelName);
      }
    }

    const dmConvBlock = zmodelSrc.match(/model DirectConversation\s*\{[\s\S]*?\n\}/)?.[0] || '';
    const dmMsgBlock = zmodelSrc.match(/model DirectMessage\s*\{[\s\S]*?\n\}/)?.[0] || '';
    directMessageMissingMinorGuard = Boolean(
      dmConvBlock &&
        /@@allow\(\s*['"]create['"]/.test(dmConvBlock) &&
        !/\b(bonds|guardian|blocked|block)\b/.test(dmConvBlock) &&
        dmMsgBlock
    );

    const schoolEventBlock = zmodelSrc.match(/model SchoolEvent\s*\{[\s\S]*?\n\}/)?.[0] || '';
    const hasBoardOfSurveyModel = /^model BoardOfSurvey\b/m.test(zmodelSrc);
    const hasCompetitionModel = /^model Competition\b/m.test(zmodelSrc);
    erpMissingPersistence = Boolean(
      erpSrc &&
        /\bBoardOfSurveyStatus\b/.test(erpSrc) &&
        (!hasBoardOfSurveyModel || !hasCompetitionModel || !/\bSchool\b/.test(schoolEventBlock))
    );

    const groupBlock = zmodelSrc.match(/model Group\s*\{[\s\S]*?\n\}/)?.[0] || '';
    const annBlock = zmodelSrc.match(/model Announcement\s*\{[\s\S]*?\n\}/)?.[0] || '';
    inlineCommsZmodelRls = Boolean(
      (groupBlock && /@@allow\(/.test(groupBlock)) ||
        (annBlock && /@@allow\(/.test(annBlock)) ||
        (schoolEventBlock && /@@allow\(/.test(schoolEventBlock))
    );
  }

  const workforceUsesLocalStorage = Boolean(
    workforceSrc && /@repo\/core\/lib\/storage\.adapter/.test(workforceSrc) && /LEAVE_STORAGE_KEY/.test(workforceSrc)
  );

  return {
    paths: { zmodelPath, erpTypesPath, workforcePath },
    unscopedFinanceModels,
    directMessageMissingMinorGuard,
    erpMissingPersistence,
    workforceUsesLocalStorage,
    inlineCommsZmodelRls,
  };
}

export function diffEventExchangeTrustAlignment(rootDir, reality) {
  const facts = extractEventExchangeTrustFacts(rootDir);
  const deviations = [];

  if (facts.unscopedFinanceModels.length > 0) {
    deviations.push({
      kind: 'exchange_money_unscoped_global_ledger',
      file: facts.paths.zmodelPath,
      detail: `Finance models [${facts.unscopedFinanceModels.join(', ')}] lack school_id/entity_id scoping (single global ledger accessible only to PLATFORM admin)`,
    });
  }

  if (facts.directMessageMissingMinorGuard) {
    deviations.push({
      kind: 'exchange_direct_message_missing_minor_and_bond_guard',
      file: facts.paths.zmodelPath,
      detail: "DirectConversation / DirectMessage allow open @@allow('create') and client delete without Bond, adult-to-minor safety, or UserBlock checks",
    });
  }

  if (facts.erpMissingPersistence) {
    deviations.push({
      kind: 'event_erp_domain_missing_persistence',
      file: `${facts.paths.erpTypesPath} <-> ${facts.paths.zmodelPath}`,
      detail: 'InstitutionalERP BoardOfSurvey/Facility/EventApproval and Competition domains lack ZModel/SQL tables; SchoolEvent lacks a relation to School',
    });
  }

  if (facts.workforceUsesLocalStorage) {
    deviations.push({
      kind: 'exchange_labor_workforce_storage_silo',
      file: facts.paths.workforcePath,
      detail: 'workforceService persists faculty & leave allocations in local storage keys outside School / AcademicCycle / Bond tables',
    });
  }

  if (facts.inlineCommsZmodelRls) {
    deviations.push({
      kind: 'trust_announcement_and_group_inline_zmodel_rls',
      file: facts.paths.zmodelPath,
      detail: 'Group, Announcement, and SchoolEvent carry inline ZModel @@allow rules rather than canonical API/Cedar trust policies',
    });
  }

  return {
    eventCount: (reality.eventArchetypes || []).length,
    exchangeCount: (reality.exchangeArchetypes || []).length,
    trustPolicyCount: (reality.trustPolicies || []).length,
    facts,
    deviations,
  };
}

export function extractMethodAndGovernanceFacts(rootDir) {
  const readRel = (relPath) => {
    const abs = path.join(rootDir, relPath);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  };

  const atlasSchemaPath = 'scripts/education-atlas/schema.sql';
  const zmodelPath = 'packages/schema/schema.zmodel';
  const corePkgPath = 'packages/core/package.json';
  const vergerSimPath = 'packages/verger-core/src/sim/closedLoop.ts';

  const atlasSchemaSrc = readRel(atlasSchemaPath);
  const zmodelSrc = readRel(zmodelPath);
  const corePkgSrc = readRel(corePkgPath);
  const vergerSimSrc = readRel(vergerSimPath);

  const flatCircularCatalogOnly = Boolean(
    atlasSchemaSrc &&
      /circular_number\s+TEXT/i.test(atlasSchemaSrc) &&
      !/CREATE TABLE IF NOT EXISTS normative_instruments/i.test(atlasSchemaSrc) &&
      (!zmodelSrc || !/^model NormativeInstrument\b/m.test(zmodelSrc))
  );

  const hasDomainSdOrOrEngine = Boolean(
    corePkgSrc && /\b(pysd|simulation|sdeverywhere|highs|ortools|or-tools|catala|openfisca)\b/i.test(corePkgSrc)
  );
  const hasDeviceSimOnly = Boolean(vergerSimSrc && /\bstepPlant\b/.test(vergerSimSrc));

  const missingVsmAuditAndBurdenModels = Boolean(
    zmodelSrc &&
      (!/^model NormativeInstrument\b/m.test(zmodelSrc) || !/^model AlgedonicAlert\b/m.test(zmodelSrc))
  );

  return {
    paths: { atlasSchemaPath, zmodelPath, corePkgPath, vergerSimPath },
    flatCircularCatalogOnly,
    hasDomainSdOrOrEngine,
    hasDeviceSimOnly,
    missingVsmAuditAndBurdenModels,
  };
}

export function diffMethodAndGovernanceAlignment(rootDir, reality) {
  const facts = extractMethodAndGovernanceFacts(rootDir);
  const deviations = [];

  const kdIds = new Set((reality.knowledgeDomains || []).map((k) => k.id));
  for (const ks of reality.knowledgeSystems || []) {
    if (ks.parentKnowledgeDomain && !kdIds.has(ks.parentKnowledgeDomain)) {
      deviations.push({
        kind: 'ks_unknown_parent_knowledge_domain',
        file: 'docs/architecture/ontology/instances/reality-domain.yaml',
        detail: `${ks.id} references missing KnowledgeDomain ${ks.parentKnowledgeDomain}`,
      });
    }
    if (
      ['constraint_optimization_or', 'structural_domain_ontology'].includes(ks.kind) &&
      ((ks.validCynefinRegimes || []).includes('complex') || ks.forbiddenInComplex === false)
    ) {
      deviations.push({
        kind: 'ks_cynefin_complex_enclosure',
        file: 'docs/architecture/ontology/instances/reality-domain.yaml',
        detail: `${ks.id} (${ks.kind}) must forbid Complex-regime automation (forbiddenInComplex: true, exclude 'complex')`,
      });
    }
  }

  if (facts.flatCircularCatalogOnly) {
    deviations.push({
      kind: 'normative_circular_flat_catalog_without_deontic_rules',
      file: `${facts.paths.atlasSchemaPath} <-> ${facts.paths.zmodelPath}`,
      detail: 'Circulars and gazettes exist only as flat circular_number/gazette_date columns in education-atlas schema without executable Deontic clauses, supersedes precedence, or adminBurden tracking',
    });
  }

  if (facts.hasDeviceSimOnly && !facts.hasDomainSdOrOrEngine) {
    deviations.push({
      kind: 'system_dynamics_and_or_limited_to_device_plant',
      file: `${facts.paths.vergerSimPath} <-> ${facts.paths.corePkgPath}`,
      detail: 'Closed-loop discrete simulation exists for device thermals (verger-core/src/sim), while domain-level System Dynamics (PySD/simulation) and OR timetabling/routing (HiGHS/OR-Tools) engines are not yet wired into @repo/core',
    });
  }

  if (facts.missingVsmAuditAndBurdenModels) {
    deviations.push({
      kind: 'vsm_algedonic_and_burden_unpersisted',
      file: facts.paths.zmodelPath,
      detail: 'Schema lacks explicit NormativeInstrument burden/supersedes and VSM Algedonic safeguarding channel models to cross-check stated SystemGoals against runtime POSIWID outcomes',
    });
  }

  return {
    knowledgeSystemCount: (reality.knowledgeSystems || []).length,
    paradigmCount: (reality.systemParadigms || []).length,
    goalCount: (reality.systemGoals || []).length,
    normativeInstrumentCount: (reality.normativeInstruments || []).length,
    informationFlowCount: (reality.informationFlows || []).length,
    causalLinkCount: (reality.causalLinks || []).length,
    facts,
    deviations,
  };
}

export function diffLawBindingsAndAnchors(rootDir, reality, map) {
  const worldLawsById = new Map((reality.worldLaws || []).map((l) => [l.id, l]));
  const realityAllIds = new Set([
    ...(reality.relations || []).map((x) => x.id),
    ...(reality.capacities || []).map((x) => x.id),
    ...(reality.worldLaws || []).map((x) => x.id),
  ]);
  const moduleIds = new Set([
    ...(map.capabilities || []).map((m) => m.id),
    ...(map.domainModules || []).map((m) => m.id),
  ]);

  const bindings = map.lawBindings || [];
  const boundLawIds = new Set();
  const unknownBindingTargets = [];
  const unknownBindingModules = [];
  const thresholdMismatches = [];
  const missingAnchorFiles = [];
  const failedRegexProbes = [];
  let totalAnchors = 0;

  for (const binding of bindings) {
    if (!realityAllIds.has(binding.realityLaw)) {
      unknownBindingTargets.push({ bindingId: binding.id, target: binding.realityLaw });
    } else {
      boundLawIds.add(binding.realityLaw);
    }

    for (const modId of binding.realizedByModules || []) {
      if (!moduleIds.has(modId)) {
        unknownBindingModules.push({ bindingId: binding.id, moduleId: modId });
      }
    }

    const law = worldLawsById.get(binding.realityLaw);
    if (law && law.threshold && binding.expectedThreshold !== law.threshold) {
      thresholdMismatches.push({
        bindingId: binding.id,
        lawId: law.id,
        realityThreshold: law.threshold,
        bindingExpectedThreshold: binding.expectedThreshold || null,
      });
    }

    for (const anchor of binding.anchors || []) {
      totalAnchors++;
      const absPath = path.join(rootDir, anchor.path);
      if (!fs.existsSync(absPath)) {
        missingAnchorFiles.push({
          bindingId: binding.id,
          lawId: binding.realityLaw,
          path: anchor.path,
        });
        continue;
      }
      if (anchor.mustMatchRegex) {
        const text = fs.readFileSync(absPath, 'utf8');
        const re = new RegExp(anchor.mustMatchRegex, 'm');
        if (!re.test(text)) {
          failedRegexProbes.push({
            bindingId: binding.id,
            lawId: binding.realityLaw,
            path: anchor.path,
            symbolOrPolicy: anchor.symbolOrPolicy,
            mustMatchRegex: anchor.mustMatchRegex,
          });
        }
      }
    }
  }

  const unboundLaws = (reality.worldLaws || [])
    .filter((l) => !boundLawIds.has(l.id))
    .map((l) => l.id);

  return {
    totalWorldLaws: worldLawsById.size,
    boundWorldLaws: boundLawIds.size,
    totalBindings: bindings.length,
    totalAnchors,
    unboundLaws,
    unknownBindingTargets,
    unknownBindingModules,
    thresholdMismatches,
    missingAnchorFiles,
    failedRegexProbes,
  };
}

export function computeImpactGraph(startInput, { rootDir, reality, map, pjc, baseline, flowDags }, options = {}) {
  const { dir = 'both' } = options;
  const startId = String(startInput || '').replace(/\\/g, '/');

  const realityNodes = new Map();
  for (const { key, kind } of REALITY_COLLECTIONS) {
    for (const item of reality[key] || []) {
      realityNodes.set(item.id, { kind, item });
    }
  }
  const modules = [...(map.capabilities || []), ...(map.domainModules || [])];
  const modulesById = new Map(modules.map((m) => [m.id, m]));
  const pkgsById = new Map((map.packages || []).map((p) => [p.id, p]));
  const appsById = new Map((map.apps || []).map((a) => [a.id, a]));
  const bindingsById = new Map((map.lawBindings || []).map((b) => [b.id, b]));
  const pjcById = new Map((pjc.features || []).map((f) => [f.id, f]));

  const touchedReality = new Set();
  const touchedModules = new Set();
  const touchedBindings = new Set();
  const touchedPackages = new Set();
  const touchedApps = new Set();
  const touchedPjc = new Set();
  const touchedFlowDags = new Set();

  let seedKind = null;
  if (realityNodes.has(startId)) {
    seedKind = realityNodes.get(startId).kind;
    touchedReality.add(startId);
  } else if (modulesById.has(startId)) {
    seedKind = 'module';
    touchedModules.add(startId);
  } else if (pkgsById.has(startId)) {
    seedKind = 'package';
    touchedPackages.add(startId);
  } else if (appsById.has(startId)) {
    seedKind = 'app';
    touchedApps.add(startId);
  } else if (bindingsById.has(startId)) {
    seedKind = 'lawBinding';
    touchedBindings.add(startId);
    const b = bindingsById.get(startId);
    if (realityNodes.has(b.realityLaw)) touchedReality.add(b.realityLaw);
  } else if (pjcById.has(startId)) {
    seedKind = 'pjcFeature';
    touchedPjc.add(startId);
  } else {
    // Check if startId is a file path on disk (for downstream -> upstream traversal!)
    const matchedBindings = (map.lawBindings || []).filter((b) =>
      (b.anchors || []).some((a) => a.path === startId)
    );
    const matchedFlows = (flowDags?.flows || []).filter((fd) => fd.filePath === startId);
    const matchedPjc = (pjc.features || []).filter(
      (f) =>
        f.filePath === startId ||
        (f.intents || []).some((i) =>
          (i.journeys || []).some(
            (j) =>
              (j.integrationPoints || []).includes(startId) ||
              (j.bindings || []).some((b) => b.reference === startId)
          )
        )
    );
    const matchedPkg = (map.packages || []).find((p) => startId.startsWith(`${p.path}/`) || startId === p.path);
    const matchedApp = (map.apps || []).find((a) => startId.startsWith(`${a.path}/`) || startId === a.path);

    if (
      matchedBindings.length === 0 &&
      matchedFlows.length === 0 &&
      matchedPjc.length === 0 &&
      !matchedPkg &&
      !matchedApp
    ) {
      return null;
    }

    seedKind = 'downstreamArtifact';
    for (const b of matchedBindings) touchedBindings.add(b.id);
    for (const fd of matchedFlows) touchedFlowDags.add(fd.flowId);
    for (const pf of matchedPjc) touchedPjc.add(pf.id);
    if (matchedPkg) touchedPackages.add(matchedPkg.id);
    if (matchedApp) touchedApps.add(matchedApp.id);
  }

  // Upstream walk (Downstream -> Software Modules -> Reality Laws/Bonds/Roles/Person)
  if (dir === 'up' || dir === 'both') {
    for (const bId of touchedBindings) {
      const b = bindingsById.get(bId);
      if (!b) continue;
      if (realityNodes.has(b.realityLaw)) touchedReality.add(b.realityLaw);
      for (const mId of b.realizedByModules || []) touchedModules.add(mId);
    }
    for (const mod of modules) {
      if ((mod.ownedByPackages || []).some((p) => touchedPackages.has(p))) touchedModules.add(mod.id);
      if ((mod.pjcFeatures || []).some((f) => touchedPjc.has(f))) touchedModules.add(mod.id);
    }
    for (const mId of touchedModules) {
      const mod = modulesById.get(mId);
      for (const r of mod?.realizes || []) {
        if (realityNodes.has(r)) touchedReality.add(r);
      }
    }
    let upChanged = true;
    while (upChanged) {
      upChanged = false;
      for (const b of reality.bondArchetypes || []) {
        const hit =
          touchedReality.has(b.id) ||
          (b.governedBy || []).some((l) => touchedReality.has(l)) ||
          (b.conferredRoles || []).some((rc) => touchedReality.has(rc));
        if (hit && !touchedReality.has(b.id)) {
          touchedReality.add(b.id);
          upChanged = true;
        }
        if (touchedReality.has(b.id)) {
          for (const rc of b.conferredRoles || []) {
            if (!touchedReality.has(rc)) {
              touchedReality.add(rc);
              upChanged = true;
            }
          }
        }
      }
      for (const r of reality.relations || []) {
        if (touchedReality.has(r.id)) {
          for (const l of r.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
          for (const bRef of r.requiredBonds || []) {
            if (!touchedReality.has(bRef)) { touchedReality.add(bRef); upChanged = true; }
          }
          if (r.subjectHolder && realityNodes.has(r.subjectHolder) && !touchedReality.has(r.subjectHolder)) {
            touchedReality.add(r.subjectHolder); upChanged = true;
          }
        }
      }
      for (const c of reality.capacities || []) {
        if (touchedReality.has(c.id)) {
          for (const l of c.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
          for (const bRef of c.requiredBonds || []) {
            if (!touchedReality.has(bRef)) { touchedReality.add(bRef); upChanged = true; }
          }
          if (c.holder && realityNodes.has(c.holder) && !touchedReality.has(c.holder)) {
            touchedReality.add(c.holder); upChanged = true;
          }
        }
      }
      for (const sb of reality.sectorBoundaries || []) {
        if (touchedReality.has(sb.id)) {
          for (const l of sb.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const org of reality.organizations || []) {
        if (touchedReality.has(org.id)) {
          for (const l of org.boundaryLaws || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
          if (org.parentEntity && realityNodes.has(org.parentEntity) && !touchedReality.has(org.parentEntity)) {
            touchedReality.add(org.parentEntity); upChanged = true;
          }
          if (org.overseenBy && realityNodes.has(org.overseenBy) && !touchedReality.has(org.overseenBy)) {
            touchedReality.add(org.overseenBy); upChanged = true;
          }
          if (org.sector) {
            for (const sb of reality.sectorBoundaries || []) {
              if (sb.sector === org.sector && !touchedReality.has(sb.id)) {
                touchedReality.add(sb.id); upChanged = true;
              }
            }
          }
          for (const tpId of org.temporalDimensions || []) {
            if (realityNodes.has(tpId) && !touchedReality.has(tpId)) { touchedReality.add(tpId); upChanged = true; }
          }
          for (const slId of org.spatialLoci || []) {
            if (realityNodes.has(slId) && !touchedReality.has(slId)) { touchedReality.add(slId); upChanged = true; }
          }
        }
      }
      for (const p of reality.persons || []) {
        if (touchedReality.has(p.id)) {
          for (const tpId of p.temporalDimensions || []) {
            if (realityNodes.has(tpId) && !touchedReality.has(tpId)) { touchedReality.add(tpId); upChanged = true; }
          }
          for (const slId of p.spatialLoci || []) {
            if (realityNodes.has(slId) && !touchedReality.has(slId)) { touchedReality.add(slId); upChanged = true; }
          }
        }
      }
      for (const b of reality.bondArchetypes || []) {
        if (touchedReality.has(b.id)) {
          if (b.temporalPattern && realityNodes.has(b.temporalPattern) && !touchedReality.has(b.temporalPattern)) {
            touchedReality.add(b.temporalPattern); upChanged = true;
          }
          for (const slId of b.spatialLoci || []) {
            if (realityNodes.has(slId) && !touchedReality.has(slId)) { touchedReality.add(slId); upChanged = true; }
          }
        }
      }
      for (const ctx of reality.contexts || []) {
        if (touchedReality.has(ctx.id)) {
          if (ctx.temporalPattern && realityNodes.has(ctx.temporalPattern) && !touchedReality.has(ctx.temporalPattern)) {
            touchedReality.add(ctx.temporalPattern); upChanged = true;
          }
          if (ctx.spatialLocus && realityNodes.has(ctx.spatialLocus) && !touchedReality.has(ctx.spatialLocus)) {
            touchedReality.add(ctx.spatialLocus); upChanged = true;
          }
        }
      }
      for (const tp of reality.temporalPatterns || []) {
        if (touchedReality.has(tp.id)) {
          for (const l of tp.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const sl of reality.spatialLoci || []) {
        if (touchedReality.has(sl.id)) {
          for (const l of sl.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const kd of reality.knowledgeDomains || []) {
        if (touchedReality.has(kd.id)) {
          if (kd.parentDomain && realityNodes.has(kd.parentDomain) && !touchedReality.has(kd.parentDomain)) {
            touchedReality.add(kd.parentDomain); upChanged = true;
          }
        }
      }
      for (const cf of reality.curriculumFrameworks || []) {
        if (touchedReality.has(cf.id)) {
          if (cf.governingBody && realityNodes.has(cf.governingBody) && !touchedReality.has(cf.governingBody)) {
            touchedReality.add(cf.governingBody); upChanged = true;
          }
          for (const kdId of cf.knowledgeDomains || []) {
            if (realityNodes.has(kdId) && !touchedReality.has(kdId)) { touchedReality.add(kdId); upChanged = true; }
          }
          if (cf.temporalPattern && realityNodes.has(cf.temporalPattern) && !touchedReality.has(cf.temporalPattern)) {
            touchedReality.add(cf.temporalPattern); upChanged = true;
          }
          if (cf.spatialLocus && realityNodes.has(cf.spatialLocus) && !touchedReality.has(cf.spatialLocus)) {
            touchedReality.add(cf.spatialLocus); upChanged = true;
          }
        }
      }
      for (const ra of reality.resourceArchetypes || []) {
        if (touchedReality.has(ra.id)) {
          for (const l of ra.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const en of reality.endeavorArchetypes || []) {
        if (touchedReality.has(en.id)) {
          if (en.parentEndeavor && realityNodes.has(en.parentEndeavor) && !touchedReality.has(en.parentEndeavor)) {
            touchedReality.add(en.parentEndeavor); upChanged = true;
          }
          if (en.stewardedByOrg && realityNodes.has(en.stewardedByOrg) && !touchedReality.has(en.stewardedByOrg)) {
            touchedReality.add(en.stewardedByOrg); upChanged = true;
          }
          if (en.temporalPattern && realityNodes.has(en.temporalPattern) && !touchedReality.has(en.temporalPattern)) {
            touchedReality.add(en.temporalPattern); upChanged = true;
          }
          if (en.spatialLocus && realityNodes.has(en.spatialLocus) && !touchedReality.has(en.spatialLocus)) {
            touchedReality.add(en.spatialLocus); upChanged = true;
          }
          for (const rb of en.requiredBonds || []) {
            if (realityNodes.has(rb) && !touchedReality.has(rb)) { touchedReality.add(rb); upChanged = true; }
          }
          for (const cr of en.circulatesResources || []) {
            if (realityNodes.has(cr) && !touchedReality.has(cr)) { touchedReality.add(cr); upChanged = true; }
          }
          for (const l of en.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const ev of reality.eventArchetypes || []) {
        if (touchedReality.has(ev.id)) {
          if (ev.stewardedByOrg && realityNodes.has(ev.stewardedByOrg) && !touchedReality.has(ev.stewardedByOrg)) {
            touchedReality.add(ev.stewardedByOrg); upChanged = true;
          }
          if (ev.temporalPattern && realityNodes.has(ev.temporalPattern) && !touchedReality.has(ev.temporalPattern)) {
            touchedReality.add(ev.temporalPattern); upChanged = true;
          }
          if (ev.spatialLocus && realityNodes.has(ev.spatialLocus) && !touchedReality.has(ev.spatialLocus)) {
            touchedReality.add(ev.spatialLocus); upChanged = true;
          }
          for (const rb of ev.requiredBonds || []) {
            if (realityNodes.has(rb) && !touchedReality.has(rb)) { touchedReality.add(rb); upChanged = true; }
          }
          for (const ex of ev.spawnsExchanges || []) {
            if (realityNodes.has(ex) && !touchedReality.has(ex)) { touchedReality.add(ex); upChanged = true; }
          }
          for (const l of ev.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const ex of reality.exchangeArchetypes || []) {
        if (touchedReality.has(ex.id)) {
          for (const fRef of [...(ex.fromRoles || []), ...(ex.toRoles || [])]) {
            if (realityNodes.has(fRef) && !touchedReality.has(fRef)) { touchedReality.add(fRef); upChanged = true; }
          }
          for (const cr of ex.circulatesResources || []) {
            if (realityNodes.has(cr) && !touchedReality.has(cr)) { touchedReality.add(cr); upChanged = true; }
          }
          for (const tp of reality.trustPolicies || []) {
            if (tp.sensitivityTier === ex.sensitivityTier && !touchedReality.has(tp.id)) {
              touchedReality.add(tp.id); upChanged = true;
            }
          }
          for (const l of ex.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const tp of reality.trustPolicies || []) {
        if (touchedReality.has(tp.id)) {
          for (const l of tp.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const ks of reality.knowledgeSystems || []) {
        if (touchedReality.has(ks.id)) {
          if (ks.parentKnowledgeDomain && realityNodes.has(ks.parentKnowledgeDomain) && !touchedReality.has(ks.parentKnowledgeDomain)) {
            touchedReality.add(ks.parentKnowledgeDomain); upChanged = true;
          }
          for (const l of ks.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const sp of reality.systemParadigms || []) {
        if (touchedReality.has(sp.id)) {
          for (const op of sp.opposedTo || []) {
            if (realityNodes.has(op) && !touchedReality.has(op)) { touchedReality.add(op); upChanged = true; }
          }
          for (const l of sp.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const sg of reality.systemGoals || []) {
        if (touchedReality.has(sg.id)) {
          if (sg.servedParadigm && realityNodes.has(sg.servedParadigm) && !touchedReality.has(sg.servedParadigm)) {
            touchedReality.add(sg.servedParadigm); upChanged = true;
          }
          for (const l of sg.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const ni of reality.normativeInstruments || []) {
        if (touchedReality.has(ni.id)) {
          for (const ref of [ni.issuingOrg, ni.effectivePattern, ni.servesGoal, ...(ni.targetRoles || []), ...(ni.supersedesInstruments || [])]) {
            if (ref && realityNodes.has(ref) && !touchedReality.has(ref)) { touchedReality.add(ref); upChanged = true; }
          }
          for (const l of ni.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const inf of reality.informationFlows || []) {
        if (touchedReality.has(inf.id)) {
          for (const ref of [inf.cadencePattern, inf.viaExchange]) {
            if (ref && realityNodes.has(ref) && !touchedReality.has(ref)) { touchedReality.add(ref); upChanged = true; }
          }
          for (const l of inf.governedBy || []) {
            if (!touchedReality.has(l)) { touchedReality.add(l); upChanged = true; }
          }
        }
      }
      for (const cl of reality.causalLinks || []) {
        if (touchedReality.has(cl.id)) {
          for (const ref of [cl.delayPattern, cl.anchoredMethod, ...(cl.anchoredResources || []), ...(cl.anchoredExchanges || [])]) {
            if (ref && realityNodes.has(ref) && !touchedReality.has(ref)) { touchedReality.add(ref); upChanged = true; }
          }
        }
      }
    }
  }

  // 1. Expand downstream within Reality (Person/Role/Bond/Org/Context/WorldLaw -> Relations & Capacities)
  if (dir === 'down' || dir === 'both') {
    let changed = true;
    while (changed) {
      changed = false;
      for (const b of reality.bondArchetypes || []) {
        const hits =
          (b.conferredRoles || []).some((rc) => touchedReality.has(rc)) ||
          (b.governedBy || []).some((l) => touchedReality.has(l)) ||
          (touchedReality.has('person') && dir === 'down' && seedKind === 'person');
        if (hits && !touchedReality.has(b.id)) {
          touchedReality.add(b.id);
          changed = true;
        }
      }
      for (const r of reality.relations || []) {
        const hits =
          touchedReality.has(r.subjectHolder) ||
          touchedReality.has(r.objectTarget) ||
          (r.requiredBonds || []).some((b) => touchedReality.has(b)) ||
          (r.inContext && touchedReality.has(r.inContext)) ||
          (r.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(r.id)) {
          touchedReality.add(r.id);
          changed = true;
        }
      }
      for (const c of reality.capacities || []) {
        const hits =
          touchedReality.has(c.holder) ||
          (c.requiredBonds || []).some((b) => touchedReality.has(b)) ||
          (c.inContext && touchedReality.has(c.inContext)) ||
          (c.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(c.id)) {
          touchedReality.add(c.id);
          changed = true;
        }
      }
      for (const sb of reality.sectorBoundaries || []) {
        const hits = (sb.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(sb.id)) {
          touchedReality.add(sb.id);
          changed = true;
        }
      }
      for (const org of reality.organizations || []) {
        const sectorMatch =
          org.sector &&
          (reality.sectorBoundaries || []).some((sb) => sb.sector === org.sector && touchedReality.has(sb.id));
        const hits =
          sectorMatch ||
          (org.boundaryLaws || []).some((l) => touchedReality.has(l)) ||
          (org.parentEntity && touchedReality.has(org.parentEntity)) ||
          (org.overseenBy && touchedReality.has(org.overseenBy));
        if (hits && !touchedReality.has(org.id)) {
          touchedReality.add(org.id);
          changed = true;
        }
      }
      for (const tp of reality.temporalPatterns || []) {
        const hits = (tp.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(tp.id)) {
          touchedReality.add(tp.id);
          changed = true;
        }
      }
      for (const sl of reality.spatialLoci || []) {
        const hits = (sl.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(sl.id)) {
          touchedReality.add(sl.id);
          changed = true;
        }
      }
      for (const p of reality.persons || []) {
        const hits =
          (p.temporalDimensions || []).some((tpId) => touchedReality.has(tpId)) ||
          (p.spatialLoci || []).some((slId) => touchedReality.has(slId));
        if (hits && !touchedReality.has(p.id)) {
          touchedReality.add(p.id);
          changed = true;
        }
      }
      for (const b of reality.bondArchetypes || []) {
        const hits =
          (b.temporalPattern && touchedReality.has(b.temporalPattern)) ||
          (b.spatialLoci || []).some((slId) => touchedReality.has(slId));
        if (hits && !touchedReality.has(b.id)) {
          touchedReality.add(b.id);
          changed = true;
        }
      }
      for (const org of reality.organizations || []) {
        const hits =
          (org.temporalDimensions || []).some((tpId) => touchedReality.has(tpId)) ||
          (org.spatialLoci || []).some((slId) => touchedReality.has(slId));
        if (hits && !touchedReality.has(org.id)) {
          touchedReality.add(org.id);
          changed = true;
        }
      }
      for (const ctx of reality.contexts || []) {
        const hits =
          (ctx.scopedToOrg && touchedReality.has(ctx.scopedToOrg)) ||
          (ctx.temporalPattern && touchedReality.has(ctx.temporalPattern)) ||
          (ctx.spatialLocus && touchedReality.has(ctx.spatialLocus));
        if (hits && !touchedReality.has(ctx.id)) {
          touchedReality.add(ctx.id);
          changed = true;
        }
      }
      for (const kd of reality.knowledgeDomains || []) {
        if (kd.parentDomain && touchedReality.has(kd.parentDomain) && !touchedReality.has(kd.id)) {
          touchedReality.add(kd.id);
          changed = true;
        }
      }
      for (const cf of reality.curriculumFrameworks || []) {
        const hits =
          (cf.governingBody && touchedReality.has(cf.governingBody)) ||
          (cf.knowledgeDomains || []).some((k) => touchedReality.has(k));
        if (hits && !touchedReality.has(cf.id)) {
          touchedReality.add(cf.id);
          changed = true;
        }
      }
      for (const ra of reality.resourceArchetypes || []) {
        const hits = (ra.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(ra.id)) {
          touchedReality.add(ra.id);
          changed = true;
        }
      }
      for (const en of reality.endeavorArchetypes || []) {
        const hits =
          (en.parentEndeavor && touchedReality.has(en.parentEndeavor)) ||
          (en.stewardedByOrg && touchedReality.has(en.stewardedByOrg)) ||
          (en.circulatesResources || []).some((cr) => touchedReality.has(cr)) ||
          (en.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(en.id)) {
          touchedReality.add(en.id);
          changed = true;
        }
      }
      for (const ev of reality.eventArchetypes || []) {
        const hits =
          (ev.stewardedByOrg && touchedReality.has(ev.stewardedByOrg)) ||
          (ev.spawnsExchanges || []).some((ex) => touchedReality.has(ex)) ||
          (ev.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(ev.id)) {
          touchedReality.add(ev.id);
          changed = true;
        }
      }
      for (const ex of reality.exchangeArchetypes || []) {
        const tierHit = (reality.trustPolicies || []).some(
          (tp) => tp.sensitivityTier === ex.sensitivityTier && touchedReality.has(tp.id)
        );
        const hits =
          tierHit ||
          (ex.circulatesResources || []).some((cr) => touchedReality.has(cr)) ||
          (ex.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(ex.id)) {
          touchedReality.add(ex.id);
          changed = true;
        }
      }
      for (const tp of reality.trustPolicies || []) {
        const hits = (tp.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(tp.id)) {
          touchedReality.add(tp.id);
          changed = true;
        }
      }
      for (const ks of reality.knowledgeSystems || []) {
        const hits =
          (ks.parentKnowledgeDomain && touchedReality.has(ks.parentKnowledgeDomain)) ||
          (ks.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(ks.id)) {
          touchedReality.add(ks.id);
          changed = true;
        }
      }
      for (const sp of reality.systemParadigms || []) {
        const hits =
          (sp.opposedTo || []).some((op) => touchedReality.has(op)) ||
          (sp.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(sp.id)) {
          touchedReality.add(sp.id);
          changed = true;
        }
      }
      for (const sg of reality.systemGoals || []) {
        const hits =
          (sg.servedParadigm && touchedReality.has(sg.servedParadigm)) ||
          (sg.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(sg.id)) {
          touchedReality.add(sg.id);
          changed = true;
        }
      }
      for (const ni of reality.normativeInstruments || []) {
        const hits =
          (ni.issuingOrg && touchedReality.has(ni.issuingOrg)) ||
          (ni.effectivePattern && touchedReality.has(ni.effectivePattern)) ||
          (ni.servesGoal && touchedReality.has(ni.servesGoal)) ||
          (ni.targetRoles || []).some((r) => touchedReality.has(r)) ||
          (ni.supersedesInstruments || []).some((si) => touchedReality.has(si)) ||
          (ni.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(ni.id)) {
          touchedReality.add(ni.id);
          changed = true;
        }
      }
      for (const inf of reality.informationFlows || []) {
        const hits =
          (inf.cadencePattern && touchedReality.has(inf.cadencePattern)) ||
          (inf.viaExchange && touchedReality.has(inf.viaExchange)) ||
          (inf.governedBy || []).some((l) => touchedReality.has(l));
        if (hits && !touchedReality.has(inf.id)) {
          touchedReality.add(inf.id);
          changed = true;
        }
      }
      for (const cl of reality.causalLinks || []) {
        const hits =
          (cl.delayPattern && touchedReality.has(cl.delayPattern)) ||
          (cl.anchoredMethod && touchedReality.has(cl.anchoredMethod)) ||
          (cl.anchoredResources || []).some((r) => touchedReality.has(r)) ||
          (cl.anchoredExchanges || []).some((e) => touchedReality.has(e));
        if (hits && !touchedReality.has(cl.id)) {
          touchedReality.add(cl.id);
          changed = true;
        }
      }
    }

    // 2. Reality -> LawBindings & Software Modules
    for (const b of map.lawBindings || []) {
      if (touchedReality.has(b.realityLaw)) {
        touchedBindings.add(b.id);
        for (const mId of b.realizedByModules || []) touchedModules.add(mId);
      }
    }
    for (const mod of modules) {
      if ((mod.realizes || []).some((r) => touchedReality.has(r))) {
        touchedModules.add(mod.id);
      }
    }

    for (const mId of touchedModules) {
      const mod = modulesById.get(mId);
      if (!mod) continue;
      for (const p of mod.ownedByPackages || []) touchedPackages.add(p);
      for (const f of mod.pjcFeatures || []) touchedPjc.add(f);
      for (const b of map.lawBindings || []) {
        if ((b.realizedByModules || []).includes(mId)) touchedBindings.add(b.id);
      }
    }

    // ActorMappings -> PJC intents/features
    const matchedPjcActors = new Set();
    for (const am of map.actorMappings || []) {
      const hitSubject = am.realitySubject && touchedReality.has(am.realitySubject);
      const hitBond = (am.viaBonds || []).some((b) => touchedReality.has(b));
      if (hitSubject || hitBond) {
        for (const n of am.pjcActorNames || []) matchedPjcActors.add(n);
      }
    }
    for (const feat of pjc.features || []) {
      const hasActor = (feat.intents || []).some((i) => matchedPjcActors.has(i.actor));
      if (hasActor) touchedPjc.add(feat.id);
    }

    // 3. Expand reverse package dependencies -> transitive packages & Apps
    let pkgChanged = true;
    while (pkgChanged) {
      pkgChanged = false;
      for (const pkg of map.packages || []) {
        if ((pkg.dependsOn || []).some((d) => touchedPackages.has(d)) && !touchedPackages.has(pkg.id)) {
          touchedPackages.add(pkg.id);
          pkgChanged = true;
        }
      }
    }
    for (const app of map.apps || []) {
      if ((app.dependsOn || []).some((d) => touchedPackages.has(d))) {
        touchedApps.add(app.id);
      }
    }
  }

  // 4. Collect concrete anchors + live status + layers/gates
  const anchorResults = [];
  const layerIds = new Set();
  for (const pkgId of touchedPackages) {
    const p = pkgsById.get(pkgId);
    if (p?.layer) layerIds.add(p.layer);
  }
  for (const appId of touchedApps) {
    const a = appsById.get(appId);
    if (a?.layer) layerIds.add(a.layer);
  }
  const planes = new Set(['plane_1_domain']);
  for (const layer of map.layers || []) {
    if (layerIds.has(layer.id) && layer.plane) planes.add(layer.plane);
  }
  if (touchedPjc.size > 0) planes.add('plane_2_topology');

  const gates = (map.gates || [])
    .filter((g) => g.enabled && planes.has(g.plane))
    .map((g) => ({ id: g.id, plane: g.plane, command: g.command }));

  for (const bId of touchedBindings) {
    const binding = bindingsById.get(bId);
    if (!binding) continue;
    for (const anchor of binding.anchors || []) {
      const absPath = path.join(rootDir, anchor.path);
      const exists = fs.existsSync(absPath);
      let regexPassed = null;
      if (exists && anchor.mustMatchRegex) {
        regexPassed = new RegExp(anchor.mustMatchRegex, 'm').test(fs.readFileSync(absPath, 'utf8'));
      }
      anchorResults.push({
        bindingId: binding.id,
        realityLaw: binding.realityLaw,
        kind: anchor.kind,
        path: anchor.path,
        symbolOrPolicy: anchor.symbolOrPolicy,
        exists,
        regexPassed,
      });
    }
  }

  const baselineDiff = diffRealityBaseline(reality, baseline);
  const modifiedById = new Map(baselineDiff.modifiedNodes.map((m) => [m.id, m]));
  const upstreamChanges = [...touchedReality]
    .filter((id) => modifiedById.has(id))
    .map((id) => modifiedById.get(id));

  return {
    seed: { id: startId, kind: seedKind, direction: dir },
    upstreamChangesSinceBaseline: upstreamChanges,
    affectedReality: [...touchedReality].map((id) => ({
      id,
      kind: realityNodes.get(id)?.kind || 'unknown',
    })),
    affectedModules: [...touchedModules].map((id) => ({
      id,
      status: modulesById.get(id)?.status || 'unknown',
    })),
    affectedBindings: [...touchedBindings],
    affectedAnchors: anchorResults,
    affectedPjcFeatures: [...touchedPjc].map((id) => ({
      id,
      filePath: pjcById.get(id)?.filePath || null,
    })),
    affectedPackages: [...touchedPackages],
    affectedApps: [...touchedApps],
    affectedGates: gates,
  };
}

const SHARED_SPINE_PACKAGES = new Set([
  '@repo/core',
  '@repo/policies',
  '@repo/schema',
  '@repo/database',
  '@repo/ui',
]);

const CAPACITY_TO_REALITY_ROLE = {
  sectionHead: 'role-teacher',
  gradeHead: 'role-teacher',
  librarian: 'role-teacher',
  nurse: 'role-teacher',
  assistantPrincipal: 'role-principal',
  founder: 'role-principal',
  coFounder: 'role-principal',
  director: 'role-principal',
  parent: 'role-guardian',
  member: 'role-student',
  developer: 'role-researcher',
  systemEngineer: 'role-admin',
};

export function resolveActorId(rawActor, reality, map) {
  if (rawActor === 'person' || rawActor === 'actor-person') {
    const personObj = (reality.persons || [])[0];
    if (!personObj) return null;
    const mapping = (map.actorMappings || []).find((m) => m.realitySubject === 'person') || null;
    return {
      actorId: 'person',
      shortKey: 'person',
      capacityKey: 'person',
      isUnbondedPerson: true,
      mapping,
      requiredBonds: [],
      citizenshipTiers: [],
      bondLifecycleStates: [],
    };
  }

  const normalized = rawActor.startsWith('role-')
    ? rawActor
    : rawActor.startsWith('actor-')
      ? `role-${rawActor.slice('actor-'.length)}`
      : CAPACITY_TO_REALITY_ROLE[rawActor] || `role-${rawActor}`;

  const roleObj = (reality.roleCapacities || []).find(
    (r) => r.id === normalized || r.capacityKey === rawActor
  );
  if (!roleObj) return null;

  const capacityKey = rawActor.startsWith('role-')
    ? roleObj.capacityKey
    : rawActor.startsWith('actor-')
      ? roleObj.capacityKey
      : rawActor;

  const mapping = (map.actorMappings || []).find((m) => m.realitySubject === roleObj.id) || null;
  const conferringBonds = (reality.bondArchetypes || []).filter((b) =>
    (b.conferredRoles || []).includes(roleObj.id)
  );
  const bondIds = new Set([...conferringBonds.map((b) => b.id), ...(mapping?.viaBonds || [])]);
  const fullBonds = (reality.bondArchetypes || []).filter((b) => bondIds.has(b.id));

  return {
    actorId: roleObj.id,
    shortKey: roleObj.capacityKey,
    capacityKey,
    isUnbondedPerson: false,
    mapping,
    requiredBonds: [...bondIds].sort(),
    citizenshipTiers: [...new Set(fullBonds.map((b) => b.citizenshipClass))].sort(),
    bondLifecycleStates: [...new Set(fullBonds.flatMap((b) => b.lifecycleStates || []))],
  };
}

export function computeActorSlice(
  rawActor,
  { rootDir, reality, map, pjc, workspaceFloors, flowDags },
  options = {}
) {
  const { includeInherited = false } = options;
  const resolved = resolveActorId(rawActor, reality, map);
  if (!resolved) return null;

  const realitySubjectSet = new Set([resolved.actorId]);
  if (includeInherited && !resolved.isUnbondedPerson) {
    realitySubjectSet.add('person');
  }

  const contextsSet = new Set(resolved.mapping?.realizedInContexts || []);
  const relationsSet = new Set();
  const capacitiesSet = new Set();
  const lawsSet = new Set();
  const bondsSet = new Set(resolved.requiredBonds);

  for (const r of reality.relations || []) {
    if (realitySubjectSet.has(r.subjectHolder) || realitySubjectSet.has(r.objectTarget)) {
      relationsSet.add(r.id);
      if (r.inContext) contextsSet.add(r.inContext);
      for (const l of r.governedBy || []) lawsSet.add(l);
      for (const b of r.requiredBonds || []) bondsSet.add(b);
    }
  }
  for (const c of reality.capacities || []) {
    if (realitySubjectSet.has(c.holder)) {
      capacitiesSet.add(c.id);
      if (c.inContext) contextsSet.add(c.inContext);
      for (const l of c.governedBy || []) lawsSet.add(l);
      for (const b of c.requiredBonds || []) bondsSet.add(b);
    }
  }

  // Filter unbonded personal-only relations: a floating person with 0 bonds doesn't carry school membership bonds
  if (resolved.isUnbondedPerson && !includeInherited) {
    relationsSet.clear();
    bondsSet.clear();
  }

  // Domain & capability modules matched via role-specific relations/capacities
  const coreRealitySeeds = new Set([...relationsSet, ...capacitiesSet]);
  const allModules = [...(map.capabilities || []), ...(map.domainModules || [])];
  const modulesSet = new Set();
  const bindingsSet = new Set();
  const anchorsSet = new Set();

  for (const mod of allModules) {
    const refs = mod.realizes || [];
    if (refs.some((ref) => coreRealitySeeds.has(ref))) {
      modulesSet.add(mod.id);
    }
  }

  for (const b of map.lawBindings || []) {
    const matchesActorModule = (b.realizedByModules || []).some((m) => modulesSet.has(m));
    const matchesActorLaw = lawsSet.has(b.realityLaw);
    if (matchesActorModule || matchesActorLaw) {
      bindingsSet.add(b.id);
      if (matchesActorModule) {
        for (const m of b.realizedByModules || []) modulesSet.add(m);
      }
      for (const anchor of b.anchors || []) {
        anchorsSet.add(anchor.path);
      }
    }
  }

  // Intent-level PJC filtering
  const pjcActorNames = new Set(resolved.mapping?.pjcActorNames || [resolved.shortKey]);
  if (resolved.capacityKey !== resolved.shortKey) {
    pjcActorNames.add(resolved.capacityKey);
  }
  const pjcFeaturesSet = new Set();
  const pjcIntentsSet = new Set();
  const pjcJourneysSet = new Set();
  const pjcIntegrationFiles = new Set();
  const pjcBindingFiles = new Set();

  for (const feat of pjc.features || []) {
    for (const intent of feat.intents || []) {
      if (!pjcActorNames.has(intent.actor)) continue;
      pjcFeaturesSet.add(feat.id);
      pjcIntentsSet.add(intent.id);
      for (const j of intent.journeys || []) {
        pjcJourneysSet.add(j.id);
        for (const pt of j.integrationPoints || []) pjcIntegrationFiles.add(pt);
        for (const b of j.bindings || []) {
          if (b.reference) pjcBindingFiles.add(b.reference);
        }
      }
    }
  }

  // Plane 2 FlowDAGs & routes matching capacityKey / shortKey
  const flowDagIdsSet = new Set();
  const flowDagFilesSet = new Set();
  const mobileRoutesSet = new Set();
  const webRoutesSet = new Set();
  const flowSurfacesSet = new Set();
  const personaKeys = new Set([resolved.capacityKey, resolved.shortKey]);

  for (const fd of flowDags?.flows || []) {
    if (!fd.targetPersonas.some((p) => personaKeys.has(p))) continue;
    flowDagIdsSet.add(fd.flowId);
    flowDagFilesSet.add(fd.filePath);
    for (const mr of fd.mobileRoutes) mobileRoutesSet.add(mr);
    for (const wr of fd.webRoutes) webRoutesSet.add(wr);
    for (const sf of fd.surfaces) flowSurfacesSet.add(`surface:${sf}`);
  }

  // Workspace Floor features & web delivery routes (workspaceCatalog.ts + workspaceFeatureRegistry.ts)
  const floorFeatures = workspaceFloors?.floors?.[resolved.capacityKey] || [];
  for (const wf of floorFeatures) {
    const href = workspaceFloors?.webDelivery?.[wf];
    if (href) webRoutesSet.add(href);
  }

  // Classify concrete files into UI Screens, UI Components, FlowDAGs, Backend/Policy, plus Routes
  const uiScreensSet = new Set(flowSurfacesSet);
  const uiComponentsSet = new Set();
  const backendAndPolicyFilesSet = new Set();
  const allDirectFiles = new Set([
    ...anchorsSet,
    ...pjcIntegrationFiles,
    ...pjcBindingFiles,
    ...flowDagFilesSet,
  ]);

  for (const f of allDirectFiles) {
    const mobMatch = f.match(/^apps\/gurudevi-mobile\/app\/(.+?)\.(?:tsx|ts)$/);
    if (mobMatch) {
      const route = `/${mobMatch[1].replace(/\/index$/, '')}`;
      mobileRoutesSet.add(route);
      uiScreensSet.add(f);
      continue;
    }
    const webMatch = f.match(/^apps\/gurudevi-web\/app\/(?:\([^)]+\)\/)?(.+?)\/page\.tsx$/);
    if (webMatch) {
      webRoutesSet.add(`/${webMatch[1]}`);
      uiScreensSet.add(f);
      continue;
    }
    if (/\/screens\/|Screen(?:\.\w+)?\.tsx$|Dashboard(?:\.\w+)?\.tsx$/.test(f)) {
      uiScreensSet.add(f);
    } else if (/\/components\/|Modal\.tsx$/.test(f)) {
      uiComponentsSet.add(f);
    } else if (f.endsWith('.flow.ts')) {
      flowDagFilesSet.add(f);
    } else if (
      /^apps\/sanctuary-api\/|migrations\/|\.cedar$|^packages\/schema\/|^packages\/core\/src\/(?:adapters|api|logic|flows\/moments)\//.test(
        f
      )
    ) {
      backendAndPolicyFilesSet.add(f);
    }
  }

  // Separate direct domain packages vs shared platform spine
  const pkgByPath = new Map((map.packages || []).map((p) => [p.path, p.id]));
  const domainPackagesSet = new Set();
  const sharedSpineSet = new Set();

  const classifyPkg = (pkgId) => {
    if (SHARED_SPINE_PACKAGES.has(pkgId)) sharedSpineSet.add(pkgId);
    else domainPackagesSet.add(pkgId);
  };

  for (const mod of allModules) {
    if (!modulesSet.has(mod.id)) continue;
    for (const pkgId of mod.ownedByPackages || []) classifyPkg(pkgId);
  }
  for (const fileRef of allDirectFiles) {
    const pkgMatch = fileRef.match(/^(packages\/[^/]+)/);
    if (pkgMatch && pkgByPath.has(pkgMatch[1])) {
      classifyPkg(pkgByPath.get(pkgMatch[1]));
    }
  }

  // Apps resolved from direct app files, routes, or apps depending on domainPackages
  const appsSet = new Set();
  const appByPath = new Map((map.apps || []).map((a) => [a.path, a.id]));
  for (const fileRef of allDirectFiles) {
    const appMatch = fileRef.match(/^(apps\/[^/]+)/);
    if (appMatch && appByPath.has(appMatch[1])) appsSet.add(appByPath.get(appMatch[1]));
  }
  if (webRoutesSet.size > 0) appsSet.add('gurudevi-web');
  if (mobileRoutesSet.size > 0) appsSet.add('gurudevi-mobile');
  for (const app of map.apps || []) {
    if ((app.dependsOn || []).some((d) => domainPackagesSet.has(d))) {
      appsSet.add(app.id);
    }
  }

  return {
    actorId: resolved.actorId,
    shortKey: resolved.capacityKey,
    includeInherited,
    layers: {
      requiredBonds: [...bondsSet].sort(),
      citizenshipTiers: resolved.citizenshipTiers,
      bondLifecycleStates: resolved.bondLifecycleStates,
      realityRelations: [...relationsSet].sort(),
      realityCapacities: [...capacitiesSet].sort(),
      realityContexts: [...contextsSet].sort(),
      realityLaws: [...lawsSet].sort(),
      modules: [...modulesSet].sort(),
      lawBindings: [...bindingsSet].sort(),
      flowDagIds: [...flowDagIdsSet].sort(),
      flowDagFiles: [...flowDagFilesSet].sort(),
      pjcFeatures: [...pjcFeaturesSet].sort(),
      pjcIntents: [...pjcIntentsSet].sort(),
      pjcJourneys: [...pjcJourneysSet].sort(),
      workspaceFeatures: [...floorFeatures].sort(),
      webRoutes: [...webRoutesSet].sort(),
      mobileRoutes: [...mobileRoutesSet].sort(),
      uiScreens: [...uiScreensSet].sort(),
      uiComponents: [...uiComponentsSet].sort(),
      domainPackages: [...domainPackagesSet].sort(),
      sharedSpinePackages: [...sharedSpineSet].sort(),
      apps: [...appsSet].sort(),
      backendAndPolicyFiles: [...backendAndPolicyFilesSet].sort(),
      files: [...allDirectFiles].sort(),
    },
  };
}

const SLICE_LAYER_KEYS = [
  'requiredBonds',
  'citizenshipTiers',
  'bondLifecycleStates',
  'realityRelations',
  'realityCapacities',
  'realityContexts',
  'realityLaws',
  'modules',
  'lawBindings',
  'flowDagIds',
  'flowDagFiles',
  'pjcFeatures',
  'pjcIntents',
  'pjcJourneys',
  'workspaceFeatures',
  'webRoutes',
  'mobileRoutes',
  'uiScreens',
  'uiComponents',
  'domainPackages',
  'sharedSpinePackages',
  'apps',
  'backendAndPolicyFiles',
  'files',
];

export function combineActorSlices(slices, op = 'intersect') {
  if (!slices || slices.length === 0) return null;

  if (op === 'matrix') {
    const sharedAcrossAll = {};
    const exclusiveByActor = {};
    for (const s of slices) exclusiveByActor[s.shortKey] = {};

    for (const key of SLICE_LAYER_KEYS) {
      const sets = slices.map((s) => new Set(s.layers[key] || []));
      const allUnion = new Set(sets.flatMap((st) => [...st]));
      sharedAcrossAll[key] = [...allUnion].filter((v) => sets.every((st) => st.has(v))).sort();

      slices.forEach((s, idx) => {
        exclusiveByActor[s.shortKey][key] = [...sets[idx]]
          .filter((v) => sets.every((other, oIdx) => oIdx === idx || !other.has(v)))
          .sort();
      });
    }

    const pairwise = [];
    for (let i = 0; i < slices.length; i++) {
      for (let j = i + 1; j < slices.length; j++) {
        const a = slices[i];
        const b = slices[j];
        const sharedCounts = {};
        for (const key of SLICE_LAYER_KEYS) {
          const bSet = new Set(b.layers[key]);
          const common = a.layers[key].filter((x) => bSet.has(x));
          if (common.length > 0) sharedCounts[key] = common.length;
        }
        pairwise.push({ pair: [a.shortKey, b.shortKey], sharedCounts });
      }
    }

    return {
      op: 'matrix',
      actors: slices.map((s) => s.shortKey),
      sharedAcrossAll,
      exclusiveByActor,
      pairwise,
    };
  }

  const resultLayers = {};
  for (const key of SLICE_LAYER_KEYS) {
    const sets = slices.map((s) => new Set(s.layers[key] || []));
    const first = sets[0];
    const rest = sets.slice(1);
    const unionAll = new Set(sets.flatMap((st) => [...st]));

    if (op === 'union') {
      resultLayers[key] = [...unionAll].sort();
    } else if (op === 'intersect') {
      resultLayers[key] = [...first].filter((v) => rest.every((st) => st.has(v))).sort();
    } else if (op === 'diff') {
      resultLayers[key] = [...first].filter((v) => rest.every((st) => !st.has(v))).sort();
    } else if (op === 'symdiff') {
      // Items not shared by all sets (or odd count for 2 sets)
      resultLayers[key] = [...unionAll]
        .filter((v) => {
          const count = sets.reduce((acc, st) => acc + (st.has(v) ? 1 : 0), 0);
          return slices.length === 2 ? count === 1 : count > 0 && count < slices.length;
        })
        .sort();
    } else {
      throw new Error(`Unsupported slice op: ${op}`);
    }
  }

  return {
    op,
    actors: slices.map((s) => s.shortKey),
    layers: resultLayers,
  };
}

function readLiveExternalDepsByManifest(rootDir) {
  const byManifest = new Map(); // manifestId -> { relPath, dependencies: Map<pkg, ver>, devDependencies: Map<pkg, ver>, peerDependencies: Map<pkg, ver> }
  const allExternalPkgs = new Set();

  const scanFile = (absPath) => {
    if (!fs.existsSync(absPath)) return;
    const relPath = path.relative(rootDir, absPath).replace(/\\/g, '/');
    const json = JSON.parse(fs.readFileSync(absPath, 'utf8'));
    const id = json.name || relPath;
    const rec = {
      id,
      relPath,
      dependencies: new Map(),
      devDependencies: new Map(),
      peerDependencies: new Map(),
    };
    for (const sec of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const [dep, ver] of Object.entries(json[sec] || {})) {
        if (dep.startsWith('@repo/') || String(ver).startsWith('workspace:') || String(ver).startsWith('link:')) {
          continue;
        }
        rec[sec].set(dep, String(ver));
        allExternalPkgs.add(dep);
      }
    }
    byManifest.set(id, rec);
    byManifest.set(relPath, rec);
  };

  scanFile(path.join(rootDir, 'package.json'));
  for (const dir of ['apps', 'packages', 'tooling']) {
    const base = path.join(rootDir, dir);
    if (!fs.existsSync(base)) continue;
    for (const sub of fs.readdirSync(base, { withFileTypes: true })) {
      if (sub.isDirectory()) scanFile(path.join(base, sub.name, 'package.json'));
    }
  }

  const wsPath = path.join(rootDir, 'pnpm-workspace.yaml');
  const overrides = new Map();
  if (fs.existsSync(wsPath)) {
    const lines = fs.readFileSync(wsPath, 'utf8').split(/\r?\n/);
    let inOverrides = false;
    for (const line of lines) {
      if (/^overrides:\s*$/.test(line.trimEnd())) {
        inOverrides = true;
        continue;
      }
      if (inOverrides && /^[a-zA-Z]/.test(line)) {
        inOverrides = false;
        continue;
      }
      if (!inOverrides) continue;
      const m = line.match(/^\s*(['"]?)([^'":\s]+)\1\s*:\s*(['"]?)([^'"\s#]+)\3/);
      if (!m) continue;
      const [, , name, , ver] = m;
      if (name.includes('>') || ver === '*' || ver.startsWith('link:') || ver.startsWith('npm:')) continue;
      overrides.set(name, ver);
      allExternalPkgs.add(name);
    }
  }

  return { byManifest, overrides, allExternalPkgs };
}

export function diffDepsVsOntology(rootDir, depsModel, map) {
  const { byManifest, allExternalPkgs } = readLiveExternalDepsByManifest(rootDir);
  const depsById = new Map((depsModel.dependencies || []).map((d) => [d.id, d]));
  const cohortIds = new Set((depsModel.cohorts || []).map((c) => c.id));
  const tierIds = new Set((depsModel.codeTiers || []).map((t) => t.id));

  const unclassifiedDeps = [...allExternalPkgs].filter((d) => !depsById.has(d)).sort();
  const staleOntologyDeps = (depsModel.dependencies || [])
    .filter((d) => !allExternalPkgs.has(d.id))
    .map((d) => d.id)
    .sort();

  const brokenDepsLinks = [];
  for (const dep of depsModel.dependencies || []) {
    if (dep.cohort && !cohortIds.has(dep.cohort)) {
      brokenDepsLinks.push({ kind: 'unknownCohort', id: dep.id, target: dep.cohort });
    }
    for (const t of dep.forbiddenInTiers || []) {
      if (!tierIds.has(t)) {
        brokenDepsLinks.push({ kind: 'unknownForbiddenTier', id: dep.id, target: t });
      }
    }
  }
  for (const rule of depsModel.dialectRules || []) {
    if (rule.packageRef && !depsById.has(rule.packageRef)) {
      brokenDepsLinks.push({ kind: 'unknownDialectPackage', id: rule.id, target: rule.packageRef });
    }
  }

  // Cohort pin drift across manifests
  const cohortPinDrift = [];
  const seenManifests = new Set();
  for (const rec of byManifest.values()) {
    if (seenManifests.has(rec.relPath)) continue;
    seenManifests.add(rec.relPath);
    for (const sec of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const [pkg, ver] of rec[sec].entries()) {
        const meta = depsById.get(pkg);
        if (!meta?.cohort || !meta.pinnedVersion) continue;
        if (ver !== meta.pinnedVersion) {
          cohortPinDrift.push({
            manifest: rec.relPath,
            section: sec,
            dep: pkg,
            cohort: meta.cohort,
            declared: ver,
            pinned: meta.pinnedVersion,
          });
        }
      }
    }
  }

  // App / client runtime surface leakage across transitive workspace dependencies
  const entities = [...(map.packages || []), ...(map.apps || [])];
  const entityById = new Map(entities.map((e) => [e.id, e]));
  const runtimeSurfaceLeakage = [];

  for (const app of map.apps || []) {
    if (['retired', 'experimental'].includes(app.lifecycleStatus)) continue;
    const allowedRuntimes = new Set([...(app.targetRuntimes || []), 'shared_isomorphic']);
    if ((app.targetRuntimes || []).length === 0) continue;

    const visited = new Set();
    const queue = [app.id];
    while (queue.length > 0) {
      const curId = queue.shift();
      if (visited.has(curId)) continue;
      visited.add(curId);
      const ent = entityById.get(curId);
      if (!ent) continue;
      const rec = byManifest.get(ent.path) || byManifest.get(ent.id);
      if (rec) {
        for (const depName of rec.dependencies.keys()) {
          const depMeta = depsById.get(depName);
          if (!depMeta) continue;
          const depRuntimes = depMeta.runtimes || [];
          const compatible = depRuntimes.some((r) => allowedRuntimes.has(r));
          if (!compatible) {
            runtimeSurfaceLeakage.push({
              appId: app.id,
              appRuntimes: app.targetRuntimes,
              viaWorkspaceEntity: curId,
              leakedDep: depName,
              depRuntimes,
            });
          }
        }
      }
      for (const nextId of ent.dependsOn || []) {
        queue.push(nextId);
      }
    }
  }

  const countsByRuntime = {};
  for (const rt of depsModel.runtimes || []) countsByRuntime[rt.kind] = 0;
  for (const dep of depsModel.dependencies || []) {
    for (const rt of dep.runtimes || []) {
      countsByRuntime[rt] = (countsByRuntime[rt] || 0) + 1;
    }
  }

  return {
    totalTrackedDeps: (depsModel.dependencies || []).length,
    countsByRuntime,
    cohortsCount: (depsModel.cohorts || []).length,
    codeTiersCount: (depsModel.codeTiers || []).length,
    dialectRulesCount: (depsModel.dialectRules || []).length,
    compatibilityCombosCount: (depsModel.compatibilityCombos || []).length,
    unclassifiedDeps,
    staleOntologyDeps,
    brokenDepsLinks,
    cohortPinDrift,
    runtimeSurfaceLeakage,
  };
}

export function computeDependencyImpact(npmPkgName, { depsModel, map }) {
  const depsById = new Map((depsModel.dependencies || []).map((d) => [d.id, d]));
  const dep = depsById.get(npmPkgName);
  if (!dep) return null;

  const cohort = dep.cohort ? (depsModel.cohorts || []).find((c) => c.id === dep.cohort) || null : null;
  const cohortPeers = dep.cohort
    ? (depsModel.dependencies || []).filter((d) => d.cohort === dep.cohort && d.id !== dep.id).map((d) => d.id)
    : [];

  // Reverse transitive reach from declaredIn packages/apps up to AppSurfaces
  const allEntities = [...(map.packages || []), ...(map.apps || [])];
  const revAdj = new Map();
  for (const ent of allEntities) {
    for (const child of ent.dependsOn || []) {
      if (!revAdj.has(child)) revAdj.set(child, []);
      revAdj.get(child).push(ent.id);
    }
  }

  const declaredSet = new Set(dep.declaredIn || []);
  const affectedWorkspace = new Set();
  const queue = [...declaredSet];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (affectedWorkspace.has(cur)) continue;
    affectedWorkspace.add(cur);
    for (const parent of revAdj.get(cur) || []) {
      queue.push(parent);
    }
  }

  const appIds = new Set((map.apps || []).map((a) => a.id));
  const affectedApps = [...affectedWorkspace].filter((id) => appIds.has(id)).sort();
  const affectedPackages = [...affectedWorkspace]
    .filter((id) => !appIds.has(id) && id !== 'edlove' && id !== 'pnpm-workspace:overrides')
    .sort();

  const matchingCombos = (depsModel.compatibilityCombos || []).filter(
    (c) =>
      c.title.toLowerCase().includes(npmPkgName.toLowerCase()) ||
      c.packageA.toLowerCase() === npmPkgName.toLowerCase() ||
      (c.packageB && c.packageB.toLowerCase() === npmPkgName.toLowerCase()) ||
      (npmPkgName === 'react-native-reanimated' && /reanimated/i.test(`${c.packageA} ${c.packageB || ''}`)) ||
      (npmPkgName === 'react-native-gesture-handler' && /rngh/i.test(`${c.packageA} ${c.packageB || ''}`)) ||
      (npmPkgName === 'react-native' && /\brn\b/i.test(`${c.packageA} ${c.packageB || ''}`))
  );

  const matchingDialects = (depsModel.dialectRules || []).filter(
    (r) =>
      r.packageRef === npmPkgName ||
      r.category.toLowerCase().includes(npmPkgName.replace('react-native-', '').toLowerCase())
  );

  return {
    seed: { id: dep.id, kind: 'externalDependency' },
    role: dep.role,
    secondaryRole: dep.secondaryRole || null,
    governance: dep.governance,
    runtimes: dep.runtimes || [],
    pinnedVersion: dep.pinnedVersion || null,
    resolvedVersion: dep.resolvedVersion || null,
    declaredVersions: dep.declaredVersions || [],
    forbiddenInTiers: dep.forbiddenInTiers || [],
    cohort: cohort ? { id: cohort.id, name: cohort.name, peers: cohortPeers } : null,
    directDeclaredIn: dep.declaredIn || [],
    affectedPackages,
    affectedApps,
    matchingDialects,
    matchingCombos,
  };
}

export function extractKnowledgeOrgFacts(rootDir, catalog) {
  const zmodelPath = 'packages/schema/schema.zmodel';
  const zmodelAbs = path.join(rootDir, zmodelPath);
  const zmodelSrc = fs.existsSync(zmodelAbs) ? fs.readFileSync(zmodelAbs, 'utf8') : '';

  const hasDualAttendanceDsl =
    /^model AttendanceRecord\b/m.test(zmodelSrc) &&
    /^model DailyAttendance\b/m.test(zmodelSrc);

  const hasGuardianBondSplit =
    /^model GuardianBond\b/m.test(zmodelSrc) &&
    /^model StudentGuardianRelationship\b/m.test(zmodelSrc);

  const admittedDomainModules = (catalog?.domainModules || [])
    .filter((m) => m.status === 'admitted')
    .map((m) => m.id);

  const domainCards = [];
  const domainsDir = path.join(rootDir, 'docs', 'architecture', 'domains');
  if (fs.existsSync(domainsDir)) {
    for (const entry of fs.readdirSync(domainsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'platform') continue;
      const subDir = path.join(domainsDir, entry.name);
      for (const file of fs.readdirSync(subDir)) {
        if (!file.endsWith('.md')) continue;
        const modName = `${entry.name}.${file.replace(/\.md$/, '')}`;
        const relPath = `docs/architecture/domains/${entry.name}/${file}`;
        const content = fs.readFileSync(path.join(subDir, file), 'utf8');
        const status = content.match(/^status:\s*"?(draft|admitted|retired)"?\s*$/m)?.[1] || 'unknown';
        const hasScopeBoundaries = /^##\s+(Scope boundaries|Epistemic & laminated scope|Failure boundaries)\b/im.test(content);
        domainCards.push({ module: modName, path: relPath, status, hasScopeBoundaries });
      }
    }
  }

  return {
    paths: { zmodelPath },
    hasDualAttendanceDsl,
    hasGuardianBondSplit,
    admittedDomainModules,
    domainCards,
  };
}

export function diffKnowledgeOrgAndDslBoundaries(rootDir, knowledgeOrg, reality, catalog) {
  const facts = extractKnowledgeOrgFacts(rootDir, catalog);
  const deviations = [];
  const brokenLinks = [];

  const strataCount = (knowledgeOrg.strataMappings || []).length;
  const phenomIds = new Set((knowledgeOrg.phenomena || []).map((p) => p.id));
  const traditionIds = new Set((knowledgeOrg.epistemicTraditions || []).map((t) => t.id));

  for (const p of knowledgeOrg.phenomena || []) {
    if (p.stratumScope === 'inter_stratum_interaction' && (p.participatingStrata || []).length < 2) {
      brokenLinks.push({
        kind: 'koInterStratumNeedsParticipatingStrata',
        id: p.id,
        target: p.stratum,
      });
    }
  }

  for (const t of knowledgeOrg.epistemicTraditions || []) {
    if (t.parentTradition && !traditionIds.has(t.parentTradition)) {
      brokenLinks.push({ kind: 'koUnknownParentTradition', id: t.id, target: t.parentTradition });
    }
    for (const pid of t.aboutPhenomena || []) {
      if (!phenomIds.has(pid)) {
        brokenLinks.push({ kind: 'koUnknownPhenomenon', id: t.id, target: pid });
      }
    }
    const targetCount = (t.targetStrata || []).length;
    if (targetCount === 0 || !String(t.scopeBoundaries || '').trim()) {
      brokenLinks.push({ kind: 'koTraditionMissingScopeOrTargetStrata', id: t.id, target: 'scopeBoundaries/targetStrata' });
    }
    if (targetCount > 0 && targetCount < strataCount && ((t.blindStrata || []).length === 0 || !String(t.calibrationMechanism || '').trim())) {
      deviations.push({
        kind: 'ko_partial_tradition_missing_blind_or_calibration',
        file: 'docs/architecture/ontology/instances/knowledge-org-spine.yaml',
        detail: `${t.id} sees ${targetCount}/${strataCount} strata without both blindStrata and calibrationMechanism declared`,
      });
    }
  }

  for (const ks of reality.knowledgeSystems || []) {
    if (!String(ks.failureBoundaries || '').trim()) {
      deviations.push({
        kind: 'reality_ks_missing_failure_boundaries',
        file: 'docs/architecture/ontology/instances/reality-domain.yaml',
        detail: `${ks.id} omits failureBoundaries`,
      });
    }
  }

  for (const card of facts.domainCards) {
    if (facts.admittedDomainModules.includes(card.module) && !card.hasScopeBoundaries) {
      deviations.push({
        kind: 'admitted_domain_card_missing_scope_boundaries',
        file: card.path,
        detail: `${card.module} (${card.status}) lacks an explicit '## Scope boundaries' section declaring targetStrata, blindStrata, and Cynefin limits`,
      });
    }
  }

  if (facts.hasDualAttendanceDsl) {
    deviations.push({
      kind: 'attendance_dual_dsl_on_same_phenomenon',
      file: facts.paths.zmodelPath,
      detail: 'Legacy AttendanceRecord (Classroom) and DailyAttendance/AttendanceSession (AcademicCycle/GradeClass) coexist for the same attendance phenomenon',
    });
  }

  if (facts.hasGuardianBondSplit) {
    deviations.push({
      kind: 'family_hidden_middle_guardian_bond_split',
      file: facts.paths.zmodelPath,
      detail: 'GuardianBond (guardian_bonds) and StudentGuardianRelationship coexist outside canonical Bond/FAMILY scope',
    });
  }

  return {
    strataCount: strataCount,
    phenomenonCount: (knowledgeOrg.phenomena || []).length,
    traditionCount: (knowledgeOrg.epistemicTraditions || []).length,
    conceptCount: (knowledgeOrg.concepts || []).length,
    relationCount: (knowledgeOrg.relations || []).length,
    domainCardCount: facts.domainCards.length,
    domainCardsWithScopeBoundaries: facts.domainCards.filter((c) => c.hasScopeBoundaries).length,
    brokenLinks,
    deviations,
  };
}
