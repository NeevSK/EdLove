#!/usr/bin/env node
/**
 * Modular Three-Plane Control Plane CLI (scripts/plane.mjs).
 * Reads pluggable VerificationGate and entity definitions directly from
 * docs/architecture/ontology/instances/monorepo-map.yaml and docs/infra/.
 *
 * Usage:
 *   node scripts/plane.mjs ont query <section|id> [--json]
 *   node scripts/plane.mjs ont check [--json]
 *   node scripts/plane.mjs flow check [--json]
 *   node scripts/plane.mjs surface check [--json]
 *   node scripts/plane.mjs ratchet [--json]
 *   node scripts/plane.mjs check-all [--json]
 *   node scripts/plane.mjs reconcile [--json] [--with-gates]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildRealityBaseline,
  combineActorSlices,
  computeActorSlice,
  computeDependencyImpact,
  computeImpactGraph,
  diffBondAndSchemaAlignment,
  diffCatalogVsOntology,
  diffDepsVsOntology,
  diffDiskVsOntology,
  diffEventExchangeTrustAlignment,
  diffKnowledgeOrgAndDslBoundaries,
  diffKnowledgeResourceEndeavorAlignment,
  diffLawBindingsAndAnchors,
  diffLikeC4VsOntology,
  diffMethodAndGovernanceAlignment,
  diffOrgAndEntityAlignment,
  diffRealityBaseline,
  diffRealityVsSoftware,
  diffSpacetimeAlignment,
  extractDiskPackagesAndApps,
  extractFlowDags,
  extractLikeC4Facts,
  extractPjcFacts,
  extractSanctuaryCatalog,
  extractWorkspaceFloors,
} from './lib/reconcile-extractors.mjs';
import { loadDepsOntology } from './lib/ontology-deps.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAP_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'instances', 'monorepo-map.yaml');
const REALITY_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'instances', 'reality-domain.yaml');
const KNOWLEDGE_ORG_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'instances', 'knowledge-org-spine.yaml');
const BASELINE_PATH = path.join(ROOT, 'docs', 'architecture', 'ontology', 'instances', 'reality-baseline.json');
const INFRA_INDEX_PATH = path.join(ROOT, 'docs', 'infra', 'index.yaml');

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const withGates = args.includes('--with-gates');
const checkLinks = args.includes('--check-links');
const ackAll = args.includes('--all');
const includeInherited = args.includes('--include-inherited');

let opFlag = null;
let dirFlag = 'both';
const pos = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--op' && args[i + 1]) {
    opFlag = args[++i];
  } else if (a.startsWith('--op=')) {
    opFlag = a.slice('--op='.length);
  } else if (a === '--dir' && args[i + 1]) {
    dirFlag = args[++i];
  } else if (a.startsWith('--dir=')) {
    dirFlag = a.slice('--dir='.length);
  } else if (!a.startsWith('--')) {
    pos.push(a);
  }
}
const [subcommand, action, target] = pos;

function loadYaml(filePath) {
  const raw = execFileSync('yq', ['-o=json', filePath], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return JSON.parse(raw);
}

function loadInfra() {
  const infraIndex = loadYaml(INFRA_INDEX_PATH);
  const infraTools = {};
  for (const rel of infraIndex.toolFiles || []) {
    const parsed = loadYaml(path.join(ROOT, rel));
    infraTools[parsed.tool] = parsed;
  }
  return { index: infraIndex, tools: infraTools };
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) return null;
  return JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
}

function printUsage() {
  console.log(`Usage:
  node scripts/plane.mjs ont query <reality|deps|runtimes|codeTiers|cohorts|dependencies|dialectRules|compatibilityCombos|layers|packages|apps|capabilities|domainModules|channels|lawBindings|actorMappings|boundaryRules|gates|decisions|constellation|infra|all|<id>> [--json]
  node scripts/plane.mjs ont ack-reality [<id>|--all]
  node scripts/plane.mjs ont check [--json]
  node scripts/plane.mjs flow check [--json]
  node scripts/plane.mjs surface check [--json]
  node scripts/plane.mjs ratchet [--json]
  node scripts/plane.mjs check-all [--json]
  node scripts/plane.mjs impact <id|filePath> [--dir up|down|both] [--json]
  node scripts/plane.mjs slice <person|role...> [--op intersect|diff|symdiff|union|matrix] [--include-inherited] [--json]
  node scripts/plane.mjs reconcile [--json] [--with-gates] [--check-links]`);
}

if (!subcommand) {
  printUsage();
  process.exit(1);
}

const map = loadYaml(MAP_PATH);

function handleOntQuery(queryTarget) {
  const infra = loadInfra();
  const reality = loadYaml(REALITY_PATH);
  const knowledgeOrg = loadYaml(KNOWLEDGE_ORG_PATH);
  const depsModel = loadDepsOntology(ROOT);
  const key = queryTarget || 'all';
  let result;
  if (key === 'all') {
    result = { reality, deps: depsModel, ...map, infra };
  } else if (key === 'reality') {
    result = reality;
  } else if (key === 'deps') {
    result = depsModel;
  } else if (key === 'infra') {
    result = infra;
  } else if (Object.hasOwn(depsModel, key)) {
    result = depsModel[key];
  } else if (Object.hasOwn(map, key)) {
    result = map[key];
  } else if (Object.hasOwn(infra.tools, key)) {
    result = infra.tools[key];
  } else {
    const collections = [
      ...(reality.persons || []),
      ...(reality.roleCapacities || []),
      ...(reality.bondArchetypes || []),
      ...(reality.erdConstraints || []),
      ...(reality.sectorBoundaries || []),
      ...(reality.organizations || []),
      ...(reality.temporalPatterns || []),
      ...(reality.spatialLoci || []),
      ...(reality.knowledgeDomains || []),
      ...(reality.curriculumFrameworks || []),
      ...(reality.resourceArchetypes || []),
      ...(reality.endeavorArchetypes || []),
      ...(reality.eventArchetypes || []),
      ...(reality.exchangeArchetypes || []),
      ...(reality.trustPolicies || []),
      ...(reality.knowledgeSystems || []),
      ...(reality.systemParadigms || []),
      ...(reality.systemGoals || []),
      ...(reality.normativeInstruments || []),
      ...(reality.informationFlows || []),
      ...(reality.causalLinks || []),
      ...(reality.contexts || []),
      ...(reality.relations || []),
      ...(reality.capacities || []),
      ...(reality.worldLaws || []),
      ...(depsModel.runtimes || []),
      ...(depsModel.codeTiers || []),
      ...(depsModel.cohorts || []),
      ...(depsModel.globalTools || []),
      ...(depsModel.dependencies || []),
      ...(depsModel.dialectRules || []),
      ...(depsModel.compatibilityCombos || []),
      ...(map.layers || []),
      ...(map.packages || []),
      ...(map.apps || []),
      ...(map.capabilities || []),
      ...(map.domainModules || []),
      ...(map.channels || []),
      ...(map.lawBindings || []),
      ...(map.actorMappings || []),
      ...(map.boundaryRules || []),
      ...(map.gates || []),
      ...(map.decisions || []),
      ...(map.constellation || []),
    ];
    result = collections.find((item) => item.id === key) || null;
  }

  if (!result) {
    console.error(`Unknown ontology target: ${key}`);
    process.exit(1);
  }
  console.log(JSON.stringify(result, null, 2));
}

function executeGates(planes) {
  const selected = (map.gates || []).filter((g) => g.enabled && planes.includes(g.plane));
  const results = [];
  let failed = 0;

  for (const gate of selected) {
    const start = Date.now();
    let ok = true;
    let output = '';
    try {
      output = execSync(gate.command, {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    } catch (err) {
      ok = false;
      failed++;
      output = [err.stdout, err.stderr].filter(Boolean).join('\n').trim();
    }
    const elapsedMs = Date.now() - start;
    results.push({
      id: gate.id,
      plane: gate.plane,
      command: gate.command,
      ratchetFile: gate.ratchetFile || null,
      passed: ok,
      elapsedMs,
      outputPreview: output.split(/\r?\n/).slice(-12).join('\n'),
    });
  }
  return { total: results.length, passed: results.length - failed, failed, results };
}

function runGatesForPlanes(planes) {
  const summary = executeGates(planes);
  if (asJson) {
    console.log(JSON.stringify({ planes, ...summary }, null, 2));
  } else {
    for (const r of summary.results) {
      console.log(`[${r.passed ? 'PASS' : 'FAIL'}] ${r.id} (${r.plane}, ${r.elapsedMs}ms)`);
      if (!r.passed && r.outputPreview) {
        console.log(r.outputPreview.split(/\r?\n/).slice(-10).join('\n'));
      }
    }
    console.log(`\nPlane check summary: ${summary.passed}/${summary.total} passed, ${summary.failed} failed.`);
  }
  process.exit(summary.failed > 0 ? 1 : 0);
}

function handleAckReality(ackTarget) {
  const reality = loadYaml(REALITY_PATH);
  const fresh = buildRealityBaseline(reality);
  if (ackAll || !fs.existsSync(BASELINE_PATH)) {
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(fresh, null, 2)}\n`, 'utf8');
    console.log(`Recorded reviewed Reality baseline for all nodes in ${path.relative(ROOT, BASELINE_PATH)}.`);
    return;
  }
  if (!ackTarget) {
    console.error('Specify a Reality node ID or pass --all to acknowledge the full Reality snapshot.');
    process.exit(1);
  }
  const existing = loadBaseline();
  let updated = false;
  for (const [colKey, freshEntries] of Object.entries(fresh.collections)) {
    if (Object.hasOwn(freshEntries, ackTarget)) {
      existing.collections[colKey] = existing.collections[colKey] || {};
      existing.collections[colKey][ackTarget] = freshEntries[ackTarget];
      updated = true;
    }
  }
  if (!updated) {
    console.error(`Unknown Reality ID for ack-reality: ${ackTarget}`);
    process.exit(1);
  }
  existing.updatedAt = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');
  console.log(`Acknowledged reviewed Reality node '${ackTarget}' in ${path.relative(ROOT, BASELINE_PATH)}.`);
}

function handleImpact(impactTarget) {
  if (!impactTarget) {
    console.error('Specify an ID: node scripts/plane.mjs impact <id> [--json]');
    process.exit(1);
  }
  const reality = loadYaml(REALITY_PATH);
  const pjc = extractPjcFacts(ROOT);
  const flowDags = extractFlowDags(ROOT);
  const baseline = loadBaseline();
  const graph = computeImpactGraph(impactTarget, { rootDir: ROOT, reality, map, pjc, baseline, flowDags }, { dir: dirFlag });
  if (!graph) {
    const depsModel = loadDepsOntology(ROOT);
    const depImpact = computeDependencyImpact(impactTarget, { rootDir: ROOT, depsModel, map });
    if (!depImpact) {
      console.error(`Unknown impact target ID: ${impactTarget}`);
      process.exit(1);
    }
    if (asJson) {
      console.log(JSON.stringify(depImpact, null, 2));
      return;
    }
    console.log(`=== DEPENDENCY IMPACT GRAPH FOR ${depImpact.seed.id} ===`);
    console.log(`Role / Governance:   ${depImpact.role}${depImpact.secondaryRole ? ` (+${depImpact.secondaryRole})` : ''} | ${depImpact.governance}`);
    console.log(`Versions:            pinned=${depImpact.pinnedVersion || 'none'} | resolved=${depImpact.resolvedVersion || 'unknown'} | declared=[${depImpact.declaredVersions.join(', ')}]`);
    console.log(`App/Client Runtimes: [${depImpact.runtimes.join(', ')}]`);
    console.log(`Forbidden CodeTiers: [${depImpact.forbiddenInTiers.join(', ') || 'none'}]`);
    if (depImpact.cohort) {
      console.log(`Cohort:              ${depImpact.cohort.id} (${depImpact.cohort.name}) | peers=${depImpact.cohort.peers.length}`);
    }
    console.log(`Direct Manifests:    ${depImpact.directDeclaredIn.join(', ') || 'none'}`);
    console.log(`Transitive Packages: ${depImpact.affectedPackages.join(', ') || 'none'}`);
    console.log(`Transitive Apps:     ${depImpact.affectedApps.join(', ') || 'none'}`);
    if (depImpact.matchingDialects.length > 0) {
      console.log(`Dialect Rules (${depImpact.matchingDialects.length}):   ${depImpact.matchingDialects.map((r) => `${r.id}[${r.severity}]`).join(', ')}`);
    }
    if (depImpact.matchingCombos.length > 0) {
      console.log(`Compat Combos (${depImpact.matchingCombos.length}):`);
      for (const c of depImpact.matchingCombos.slice(0, 6)) {
        console.log(`  - [${c.status}] ${c.title}`);
      }
    }
    return;
  }
  if (asJson) {
    console.log(JSON.stringify(graph, null, 2));
    return;
  }
  console.log(`=== BLAST RADIUS / IMPACT GRAPH FOR ${graph.seed.id} (${graph.seed.kind}, dir=${graph.seed.direction}) ===`);
  if (graph.upstreamChangesSinceBaseline.length > 0) {
    console.log(`! Upstream Reality drift since baseline: ${graph.upstreamChangesSinceBaseline.map((x) => `${x.id} [${x.changedFields.map((f) => f.field).join(', ')}]`).join(', ')}`);
  } else {
    console.log(`Upstream baseline status: clean (matches reviewed snapshot)`);
  }
  console.log(`Reality nodes (${graph.affectedReality.length}): ${graph.affectedReality.map((x) => `${x.id}(${x.kind})`).join(', ') || 'none'}`);
  console.log(`Software modules (${graph.affectedModules.length}): ${graph.affectedModules.map((x) => `${x.id}[${x.status}]`).join(', ') || 'none'}`);
  console.log(`LawBindings (${graph.affectedBindings.length}): ${graph.affectedBindings.join(', ') || 'none'}`);
  console.log(`Code/SQL/Test anchors (${graph.affectedAnchors.length}):`);
  for (const a of graph.affectedAnchors) {
    const status = !a.exists ? 'MISSING_FILE' : a.regexPassed === false ? 'PROBE_FAIL' : a.regexPassed === true ? 'PASS' : 'EXISTS';
    console.log(`  - [${status}] (${a.kind}) ${a.path} :: ${a.symbolOrPolicy}`);
  }
  console.log(`Plane 2 PJC features (${graph.affectedPjcFeatures.length}): ${graph.affectedPjcFeatures.map((x) => x.id).join(', ') || 'none'}`);
  console.log(`Packages (${graph.affectedPackages.length}): ${graph.affectedPackages.join(', ') || 'none'}`);
  console.log(`Apps (${graph.affectedApps.length}): ${graph.affectedApps.join(', ') || 'none'}`);
  console.log(`Gates (${graph.affectedGates.length}): ${graph.affectedGates.map((g) => g.id).join(', ') || 'none'}`);
}

function handleReconcile() {
  const infra = loadInfra();
  const reality = loadYaml(REALITY_PATH);
  const knowledgeOrg = loadYaml(KNOWLEDGE_ORG_PATH);
  const depsModel = loadDepsOntology(ROOT);
  const baseline = loadBaseline();
  const pjc = extractPjcFacts(ROOT);
  const disk = extractDiskPackagesAndApps(ROOT);
  const catalog = extractSanctuaryCatalog(ROOT);
  const c4 = extractLikeC4Facts(ROOT);

  const realityDiff = diffRealityVsSoftware(reality, map, pjc);
  const baselineDiff = diffRealityBaseline(reality, baseline);
  const lawDiff = diffLawBindingsAndAnchors(ROOT, reality, map);
  const bondSchemaDiff = diffBondAndSchemaAlignment(ROOT, reality);
  const orgSchemaDiff = diffOrgAndEntityAlignment(ROOT, reality);
  const spacetimeDiff = diffSpacetimeAlignment(ROOT, reality);
  const knowledgeResourceDiff = diffKnowledgeResourceEndeavorAlignment(ROOT, reality);
  const eventExchangeTrustDiff = diffEventExchangeTrustAlignment(ROOT, reality);
  const methodGovernanceDiff = diffMethodAndGovernanceAlignment(ROOT, reality);
  const knowledgeOrgDiff = diffKnowledgeOrgAndDslBoundaries(ROOT, knowledgeOrg, reality, catalog);
  const diskDiff = diffDiskVsOntology(disk, map);
  const catalogDiff = diffCatalogVsOntology(catalog, map);
  const c4Diff = diffLikeC4VsOntology(c4, map, infra.tools);
  const depsDiff = diffDepsVsOntology(ROOT, depsModel, map);

  const gateScorecard = withGates
    ? executeGates(['plane_1_domain', 'plane_2_topology', 'plane_3_surface', 'cross_plane_ratchet'])
    : null;

  const spine = {
    constellationNodes: (map.constellation || []).length,
    apps: {
      total: (map.apps || []).length,
      admitted: (map.apps || []).filter((a) => a.lifecycleStatus === 'admitted').length,
      experimental: (map.apps || []).filter((a) => a.lifecycleStatus === 'experimental').length,
      retired: (map.apps || []).filter((a) => a.lifecycleStatus === 'retired').length,
    },
    packages: {
      total: (map.packages || []).length,
      admitted: (map.packages || []).filter((p) => p.lifecycleStatus === 'admitted').length,
      skeleton: (map.packages || []).filter((p) => p.lifecycleStatus === 'skeleton').length,
    },
    catalog: {
      platformModules: (map.capabilities || []).length,
      domainModules: (map.domainModules || []).length,
      channels: (map.channels || []).length,
    },
    infraTools: Object.keys(infra.tools).length,
    pluggableGates: (map.gates || []).length,
    externalDeps: depsDiff.totalTrackedDeps,
  };

  const report = {
    mode: 'read-only',
    spine: {
      reality: realityDiff.realityCounts,
      ...spine,
    },
    deviations: {
      realityVsSoftware: realityDiff,
      realityBaselineDrift: baselineDiff,
      lawBindingsAndAnchors: lawDiff,
      bondAndSchemaAlignment: bondSchemaDiff,
      orgAndEntityAlignment: orgSchemaDiff,
      spacetimeAlignment: spacetimeDiff,
      knowledgeResourceEndeavorAlignment: knowledgeResourceDiff,
      eventExchangeTrustAlignment: eventExchangeTrustDiff,
      methodAndGovernanceAlignment: methodGovernanceDiff,
      knowledgeOrgAndDslBoundaries: knowledgeOrgDiff,
      diskVsOntology: diskDiff,
      catalogVsOntology: catalogDiff,
      likec4VsOntologyAndInfra: c4Diff,
      depsVsOntology: depsDiff,
    },
    gateScorecard,
  };

  const brokenLinkErrors = [];
  if (realityDiff.unknownRealityRefs.length > 0) brokenLinkErrors.push(...realityDiff.unknownRealityRefs.map((x) => `unknownRealityRef: ${x.softwareId} -> ${x.realityRef}`));
  if (realityDiff.unknownModulePackages.length > 0) brokenLinkErrors.push(...realityDiff.unknownModulePackages.map((x) => `unknownModulePackage: ${x.moduleId} -> ${x.pkgRef}`));
  if (realityDiff.unknownModulePjcFeatures.length > 0) brokenLinkErrors.push(...realityDiff.unknownModulePjcFeatures.map((x) => `unknownModulePjcFeature: ${x.moduleId} -> ${x.featureRef}`));
  if (realityDiff.actorCoverage.unknownActorMappingRefs.length > 0) brokenLinkErrors.push(...realityDiff.actorCoverage.unknownActorMappingRefs.map((x) => `unknownActorMappingRef: ${x.mappingId} -> ${x.ref}`));
  if (lawDiff.unknownBindingTargets.length > 0) brokenLinkErrors.push(...lawDiff.unknownBindingTargets.map((x) => `unknownBindingTarget: ${x.bindingId} -> ${x.target}`));
  if (lawDiff.unknownBindingModules.length > 0) brokenLinkErrors.push(...lawDiff.unknownBindingModules.map((x) => `unknownBindingModule: ${x.bindingId} -> ${x.moduleId}`));
  if (lawDiff.thresholdMismatches.length > 0) brokenLinkErrors.push(...lawDiff.thresholdMismatches.map((x) => `thresholdMismatch: ${x.bindingId} (${x.lawId}: reality=${x.realityThreshold}, binding=${x.bindingExpectedThreshold})`));
  if (lawDiff.missingAnchorFiles.length > 0) brokenLinkErrors.push(...lawDiff.missingAnchorFiles.map((x) => `missingAnchorFile: ${x.bindingId} -> ${x.path}`));
  if (lawDiff.failedRegexProbes.length > 0) brokenLinkErrors.push(...lawDiff.failedRegexProbes.map((x) => `failedRegexProbe: ${x.bindingId} (${x.path} missing /${x.mustMatchRegex}/)`));
  if (depsDiff.unclassifiedDeps.length > 0) brokenLinkErrors.push(...depsDiff.unclassifiedDeps.map((x) => `unclassifiedExternalDep: ${x}`));
  if (depsDiff.brokenDepsLinks.length > 0) brokenLinkErrors.push(...depsDiff.brokenDepsLinks.map((x) => `${x.kind}: ${x.id} -> ${x.target}`));
  if (knowledgeOrgDiff.brokenLinks.length > 0) brokenLinkErrors.push(...knowledgeOrgDiff.brokenLinks.map((x) => `${x.kind}: ${x.id} -> ${x.target}`));
  if (depsDiff.runtimeSurfaceLeakage.length > 0) {
    brokenLinkErrors.push(
      ...depsDiff.runtimeSurfaceLeakage.map(
        (x) => `runtimeSurfaceLeakage: ${x.appId} via ${x.viaWorkspaceEntity} -> ${x.leakedDep} ([${x.depRuntimes.join(', ')}])`
      )
    );
  }

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    if (checkLinks && brokenLinkErrors.length > 0) process.exit(1);
    return;
  }

  console.log('=== TOP-DOWN FUNNEL SPINE (Step 1 Reality -> Step 4 Disk) ===');
  console.log(
    `Reality (Step 1): ${realityDiff.realityCounts.persons} person, ${realityDiff.realityCounts.roleCapacities} roles, ${realityDiff.realityCounts.bondArchetypes} bonds, ${realityDiff.realityCounts.erdConstraints} erdConstraints, ${realityDiff.realityCounts.sectorBoundaries} sectors, ${realityDiff.realityCounts.organizations} orgs, ${realityDiff.realityCounts.temporalPatterns} time, ${realityDiff.realityCounts.spatialLoci} space, ${realityDiff.realityCounts.knowledgeDomains} knowledge, ${realityDiff.realityCounts.curriculumFrameworks} curricula, ${realityDiff.realityCounts.resourceArchetypes} resources, ${realityDiff.realityCounts.endeavorArchetypes} endeavors, ${realityDiff.realityCounts.eventArchetypes} events, ${realityDiff.realityCounts.exchangeArchetypes} exchanges, ${realityDiff.realityCounts.trustPolicies} trust, ${realityDiff.realityCounts.knowledgeSystems} systems, ${realityDiff.realityCounts.systemParadigms} paradigms, ${realityDiff.realityCounts.systemGoals} goals, ${realityDiff.realityCounts.normativeInstruments} norms, ${realityDiff.realityCounts.informationFlows} flows, ${realityDiff.realityCounts.causalLinks} causal, ${realityDiff.realityCounts.contexts} contexts, ${realityDiff.realityCounts.relations} relations, ${realityDiff.realityCounts.capacities} capacities, ${realityDiff.realityCounts.worldLaws} worldLaws`
  );
  console.log(`Constellation:    ${spine.constellationNodes} nodes`);
  console.log(
    `Apps:          ${spine.apps.total} (${spine.apps.admitted} admitted, ${spine.apps.experimental} experimental, ${spine.apps.retired} retired)`
  );
  console.log(
    `Packages:      ${spine.packages.total} (${spine.packages.admitted} admitted, ${spine.packages.skeleton} skeleton)`
  );
  console.log(
    `Catalog:       ${spine.catalog.platformModules} platform modules, ${spine.catalog.domainModules} domain modules, ${spine.catalog.channels} channels`
  );
  console.log(`Infra Tools:   ${spine.infraTools} specs | Pluggable Gates: ${spine.pluggableGates} | LawBindings: ${lawDiff.totalBindings} (${lawDiff.totalAnchors} anchors)`);

  console.log('\n=== CROSS-TOOL DEVIATIONS & GAPS (READ-ONLY) ===');
  console.log(
    `0. Reality <-> Software (Gap 2): admitted=${realityDiff.admittedCoverage}/${realityDiff.totalTrackableRealityConcepts}, unmodeled=${realityDiff.unmodeledInSoftware.length}, skeletonOnly=${realityDiff.skeletonOnlyInSoftware.length}, ungroundedSoftware=${realityDiff.ungroundedSoftware.length}, rolesWithPjc=${realityDiff.actorCoverage.rolesWithPjcJourneys}/${realityDiff.actorCoverage.totalRoles}, unknownRefs=${realityDiff.unknownRealityRefs.length}`
  );
  if (realityDiff.unmodeledInSoftware.length > 0) {
    console.log(
      `   - Unmodeled in software: ${realityDiff.unmodeledInSoftware.map((x) => `${x.id}(${x.kind})`).join(', ')}`
    );
  }
  if (realityDiff.ungroundedSoftware.length > 0) {
    console.log(
      `   - Software without Reality link: ${realityDiff.ungroundedSoftware.map((x) => x.id).join(', ')}`
    );
  }
  if (realityDiff.actorCoverage.rolesWithoutPjcJourneys.length > 0) {
    console.log(
      `   - Bond-conferred roles without PJC journeys: ${realityDiff.actorCoverage.rolesWithoutPjcJourneys.join(', ')}`
    );
  }
  if (realityDiff.actorCoverage.unmappedPjcActors.length > 0) {
    console.log(
      `   - Unmapped PJC actor strings: ${realityDiff.actorCoverage.unmappedPjcActors.join(', ')}`
    );
  }

  console.log(
    `0b. Upstream Reality Baseline:   ${baselineDiff.hasBaseline ? `added=${baselineDiff.addedNodes.length}, modified=${baselineDiff.modifiedNodes.length}, removed=${baselineDiff.removedNodes.length} (reviewed ${baselineDiff.baselineUpdatedAt})` : 'NO BASELINE FILE (run: node scripts/plane.mjs ont ack-reality --all)'}`
  );
  for (const modNode of baselineDiff.modifiedNodes) {
    const fieldSummary = modNode.changedFields.map((f) => `${f.field}: ${JSON.stringify(f.before)} -> ${JSON.stringify(f.after)}`).join('; ');
    console.log(`   - [UPSTREAM_DRIFT] ${modNode.id} (${modNode.kind}): ${fieldSummary}`);
  }

  console.log(
    `0c. WorldLaw -> Code Anchors:    bound=${lawDiff.boundWorldLaws}/${lawDiff.totalWorldLaws}, unbound=${lawDiff.unboundLaws.length}, thresholdMismatch=${lawDiff.thresholdMismatches.length}, missingFiles=${lawDiff.missingAnchorFiles.length}, probeFail=${lawDiff.failedRegexProbes.length}`
  );
  console.log(
    `0d. Person/Bond/ERD Alignment:   deviations=${bondSchemaDiff.deviations.length} (normative lifecycle=[${bondSchemaDiff.canonicalLifecycle.join(', ')}])`
  );
  for (const dev of bondSchemaDiff.deviations) {
    console.log(`   - [${dev.kind}] ${dev.file}: ${dev.detail}`);
  }
  console.log(
    `0e. Org & Sector Alignment:      deviations=${orgSchemaDiff.deviations.length} (spheres=[${orgSchemaDiff.realitySectors.join(', ')}], orgEntities=${orgSchemaDiff.realityOrgsCount})`
  );
  for (const dev of orgSchemaDiff.deviations) {
    console.log(`   - [${dev.kind}] ${dev.file}: ${dev.detail}`);
  }
  console.log(
    `0f. Spacetime & Geo Alignment:   deviations=${spacetimeDiff.deviations.length} (timePatterns=${spacetimeDiff.temporalCount}, spatialLoci=${spacetimeDiff.spatialCount})`
  );
  for (const dev of spacetimeDiff.deviations) {
    console.log(`   - [${dev.kind}] ${dev.file}: ${dev.detail}`);
  }
  console.log(
    `0g. Knowledge/Resources/Endeavors: deviations=${knowledgeResourceDiff.deviations.length} (knowledge=${knowledgeResourceDiff.knowledgeCount}, curricula=${knowledgeResourceDiff.curriculumCount}, resources=${knowledgeResourceDiff.resourceCount}, endeavors=${knowledgeResourceDiff.endeavorCount})`
  );
  for (const dev of knowledgeResourceDiff.deviations) {
    console.log(`   - [${dev.kind}] ${dev.file}: ${dev.detail}`);
  }
  console.log(
    `0h. Events/Exchanges/Trust:      deviations=${eventExchangeTrustDiff.deviations.length} (events=${eventExchangeTrustDiff.eventCount}, exchanges=${eventExchangeTrustDiff.exchangeCount}, trustPolicies=${eventExchangeTrustDiff.trustPolicyCount})`
  );
  for (const dev of eventExchangeTrustDiff.deviations) {
    console.log(`   - [${dev.kind}] ${dev.file}: ${dev.detail}`);
  }
  console.log(
    `0i. Methodologies, Norms & VSM:  deviations=${methodGovernanceDiff.deviations.length} (knowledgeSystems=${methodGovernanceDiff.knowledgeSystemCount}, paradigms=${methodGovernanceDiff.paradigmCount}, goals=${methodGovernanceDiff.goalCount}, norms=${methodGovernanceDiff.normativeInstrumentCount}, flows=${methodGovernanceDiff.informationFlowCount}, causal=${methodGovernanceDiff.causalLinkCount})`
  );
  for (const dev of methodGovernanceDiff.deviations) {
    console.log(`   - [${dev.kind}] ${dev.file}: ${dev.detail}`);
  }
  console.log(
    `0j. Knowledge Org & Laminated Scope: deviations=${knowledgeOrgDiff.deviations.length} (strata=${knowledgeOrgDiff.strataCount}, phenomena=${knowledgeOrgDiff.phenomenonCount}, traditions=${knowledgeOrgDiff.traditionCount}, concepts=${knowledgeOrgDiff.conceptCount}, relations=${knowledgeOrgDiff.relationCount}, scopedCards=${knowledgeOrgDiff.domainCardsWithScopeBoundaries}/${knowledgeOrgDiff.domainCardCount})`
  );
  for (const dev of knowledgeOrgDiff.deviations) {
    console.log(`   - [${dev.kind}] ${dev.file}: ${dev.detail}`);
  }
  for (const err of brokenLinkErrors) {
    console.log(`   - [BROKEN_LINK] ${err}`);
  }
  console.log(
    `1. Disk <-> Ontology Packages: disk=${diskDiff.packages.diskCount}, onto=${diskDiff.packages.ontologyCount}, missingOnto=${diskDiff.packages.missingInOntology.length}, missingDisk=${diskDiff.packages.missingOnDisk.length}, depDrift=${diskDiff.packages.dependencyDrift.length}`
  );
  for (const d of diskDiff.packages.dependencyDrift) {
    console.log(`   - ${d.id}: missingInOnto=[${d.missingInOnto.join(',')}] extraInOnto=[${d.extraInOnto.join(',')}]`);
  }
  console.log(
    `2. Disk <-> Ontology Apps:     disk=${diskDiff.apps.diskCount}, onto=${diskDiff.apps.ontologyCount}, missingOnto=${diskDiff.apps.missingInOntology.length}, missingDisk=${diskDiff.apps.missingOnDisk.length}, depDrift=${diskDiff.apps.dependencyDrift.length}`
  );
  for (const d of diskDiff.apps.dependencyDrift) {
    console.log(`   - ${d.id}: missingInOnto=[${d.missingInOnto.join(',')}] extraInOnto=[${d.extraInOnto.join(',')}]`);
  }
  console.log(
    `3. Catalog <-> Ontology:       platformMissing=${catalogDiff.platformModules.missingInOntology.length}, domainMissing=${catalogDiff.domainModules.missingInOntology.length}, channelMissing=${catalogDiff.channels.missingInOntology.length}, statusMismatches=${catalogDiff.platformModules.statusMismatches.length + catalogDiff.domainModules.statusMismatches.length}`
  );
  console.log(
    `4. LikeC4 (gurudevi.c4) <-> Ontology/Infra: ${c4Diff.deviations.length} deviation(s)`
  );
  for (const dev of c4Diff.deviations) {
    console.log(`   - [${dev.kind}] ${dev.detail}`);
  }
  const rtSummary = Object.entries(depsDiff.countsByRuntime)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  console.log(
    `5. Deps <-> App/Client & Tier Ontology: tracked=${depsDiff.totalTrackedDeps} (${rtSummary}), unclassified=${depsDiff.unclassifiedDeps.length}, stale=${depsDiff.staleOntologyDeps.length}, cohortDrift=${depsDiff.cohortPinDrift.length}, runtimeLeakage=${depsDiff.runtimeSurfaceLeakage.length}`
  );
  if (depsDiff.runtimeSurfaceLeakage.length > 0) {
    const groupedByApp = new Map();
    for (const leak of depsDiff.runtimeSurfaceLeakage) {
      if (!groupedByApp.has(leak.appId)) groupedByApp.set(leak.appId, []);
      groupedByApp.get(leak.appId).push(`${leak.viaWorkspaceEntity}->${leak.leakedDep}`);
    }
    for (const [appId, items] of groupedByApp.entries()) {
      const preview = items.slice(0, 6).join(', ') + (items.length > 6 ? ` (+${items.length - 6} more)` : '');
      console.log(`   - [RUNTIME_LEAKAGE] ${appId}: ${preview}`);
    }
  }
  if (gateScorecard) {
    console.log(`\n5. Live Plane Gate Scorecard: ${gateScorecard.passed}/${gateScorecard.total} passed`);
    for (const r of gateScorecard.results) {
      console.log(`   - [${r.passed ? 'PASS' : 'FAIL'}] ${r.id} (${r.plane})`);
    }
  } else {
    console.log('\n(Pass --with-gates to also execute all Plane 1/2/3/Ratchet gates into this report.)');
  }
  if (checkLinks && brokenLinkErrors.length > 0) {
    process.exit(1);
  }
}

function handleSlice(actorArgs) {
  const rawActors = actorArgs.flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
  if (rawActors.length === 0) {
    console.error('Specify at least one actor, e.g.: node scripts/plane.mjs slice teacher');
    process.exit(1);
  }
  const reality = loadYaml(REALITY_PATH);
  const pjc = extractPjcFacts(ROOT);
  const workspaceFloors = extractWorkspaceFloors(ROOT);
  const flowDags = extractFlowDags(ROOT);

  const slices = [];
  for (const actorName of rawActors) {
    const s = computeActorSlice(actorName, { rootDir: ROOT, reality, map, pjc, workspaceFloors, flowDags }, { includeInherited });
    if (!s) {
      console.error(`Unknown actor for slice: ${actorName}`);
      process.exit(1);
    }
    slices.push(s);
  }

  const printLayers = (title, layers) => {
    console.log(`=== ${title} ===`);
    for (const [k, vals] of Object.entries(layers)) {
      if (!vals || vals.length === 0) continue;
      console.log(`${k} (${vals.length}): ${vals.join(', ')}`);
    }
  };

  if (slices.length === 1 && !opFlag) {
    const single = slices[0];
    if (asJson) {
      console.log(JSON.stringify(single, null, 2));
      return;
    }
    printLayers(`ISOLATED VERTICAL SLICE: ${single.actorId} (${single.shortKey})${includeInherited ? ' [+inherited]' : ' [role-isolated]'}`, single.layers);
    return;
  }

  const op = opFlag || 'intersect';
  const combined = combineActorSlices(slices, op);
  if (asJson) {
    console.log(JSON.stringify(combined, null, 2));
    return;
  }

  if (op === 'matrix') {
    console.log(`=== MULTI-ACTOR COMBINATORIC MATRIX (${combined.actors.join(', ')}) ===`);
    printLayers('Shared Across All', combined.sharedAcrossAll);
    for (const actorKey of combined.actors) {
      printLayers(`Exclusive To ${actorKey}`, combined.exclusiveByActor[actorKey]);
    }
    console.log('=== Pairwise Overlaps ===');
    for (const pw of combined.pairwise) {
      const summary = Object.entries(pw.sharedCounts).map(([k, v]) => `${k}=${v}`).join(', ');
      console.log(`  ${pw.pair[0]} <-> ${pw.pair[1]}: ${summary || 'no overlap'}`);
    }
    return;
  }

  const exprLabel =
    op === 'intersect' ? combined.actors.join(' INTERSECT ') :
    op === 'union' ? combined.actors.join(' UNION ') :
    op === 'diff' ? `${combined.actors[0]} MINUS (${combined.actors.slice(1).join(' | ')})` :
    combined.actors.join(' SYMDIFF ');
  printLayers(`SLICE COMBINATION [${exprLabel}]`, combined.layers);
}

if (subcommand === 'ont' && action === 'query') {
  handleOntQuery(target);
} else if (subcommand === 'ont' && action === 'ack-reality') {
  handleAckReality(target);
} else if (subcommand === 'ont' && action === 'check') {
  runGatesForPlanes(['plane_1_domain']);
} else if (subcommand === 'flow' && action === 'check') {
  runGatesForPlanes(['plane_2_topology']);
} else if (subcommand === 'surface' && action === 'check') {
  runGatesForPlanes(['plane_3_surface']);
} else if (subcommand === 'ratchet') {
  runGatesForPlanes(['cross_plane_ratchet']);
} else if (subcommand === 'check-all') {
  runGatesForPlanes(['plane_1_domain', 'plane_2_topology', 'plane_3_surface', 'cross_plane_ratchet']);
} else if (subcommand === 'impact') {
  handleImpact(action);
} else if (subcommand === 'slice') {
  handleSlice(pos.slice(1));
} else if (subcommand === 'reconcile') {
  handleReconcile();
} else {
  printUsage();
  process.exit(1);
}
