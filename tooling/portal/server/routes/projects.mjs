/**
 * tooling/portal/server/routes/projects.mjs
 *
 * Atomic route module: host capabilities, active portal config, multi-project registry,
 * switching, rescan, and active Project Graph Snapshot.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describeActiveAdapters } from '../../../../scripts/lib/adapters/registry.mjs';
import { getHostEnv } from '../../../../scripts/lib/host-env.mjs';
import { buildWorkspaceMap } from '../../../../scripts/lib/intel-dag.mjs';
import { discoverProjects, getOrIngestProject, getProjectId } from '../../../../scripts/lib/project-registry.mjs';
import { auditAllShinyTools } from '../../../../scripts/lib/shiny-tools.mjs';
import { readBody, sendJson } from './http.mjs';

export async function handleProjectRoutes({
  req,
  res,
  pathname,
  parsedUrl,
  getCtx,
  switchActiveProject,
  clearCaches,
}) {
  const ctx = getCtx();
  const { rootDir, initialRoot, portalConfig, activePort, activeProjectId, scanRoots } = ctx;

  if (pathname === '/api/host/capabilities' && req.method === 'GET') {
    try {
      const refresh = parsedUrl.searchParams.get('refresh') === '1';
      const hostEnv = getHostEnv({ refresh });
      const tools = await auditAllShinyTools({
        autoPrompt: false,
        categories: portalConfig.toolCategories,
        hostEnv,
      });
      if (!portalConfig.enrichers.rnTerrain.enabled) delete tools['rn-eval'];
      const toolList = Object.values(tools);
      sendJson(res, 200, {
        host: hostEnv,
        tools,
        summary: {
          total: toolList.length,
          installed: toolList.filter((t) => t.status === 'installed').length,
          missing: toolList.filter((t) => t.status === 'missing').length,
          unsupported: toolList.filter((t) => t.status === 'unsupported_os').length,
        },
      });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  const listProjectsWithPinnedRoot = ({ refresh = false } = {}) => {
    const hostEnv = getHostEnv();
    const list = discoverProjects({ scanRoots, currentRoot: rootDir, refresh, hostEnv });
    // Always keep the launch repo pinned so switching away and back always works.
    if (initialRoot && !list.some((p) => path.resolve(p.rootDir).toLowerCase() === path.resolve(initialRoot).toLowerCase())) {
      try {
        const initialGraph = getOrIngestProject(initialRoot, { refresh: false, hostEnv });
        list.unshift({
          id: getProjectId(initialRoot),
          name: initialGraph.name || path.basename(initialRoot),
          rootDir: initialRoot,
          adapters: initialGraph.adapters || [],
          frameworks: initialGraph.frameworks || [],
          workspaceCount: initialGraph.workspace?.packages?.length || 0,
          workspaceSource: initialGraph.workspace?.source || null,
          pythonCount: initialGraph.python?.packages?.length || 0,
          flutterCount: initialGraph.flutter?.packages?.length || 0,
          rustCrates: initialGraph.rust?.crates?.length || 0,
          ingestedAt: initialGraph.ingestedAt || null,
          cacheHit: Boolean(initialGraph.cacheHit),
        });
      } catch {
        // ignore if initialRoot unreadable
      }
    }
    return list;
  };

  if (pathname === '/api/projects' && req.method === 'GET') {
    try {
      const refresh = parsedUrl.searchParams.get('refresh') === '1';
      const list = listProjectsWithPinnedRoot({ refresh });
      const items = list.map(({ graph, ...summary }) => ({
        ...summary,
        active: summary.id === activeProjectId || path.resolve(summary.rootDir).toLowerCase() === path.resolve(rootDir).toLowerCase(),
      }));
      sendJson(res, 200, { activeProjectId, activeRoot: rootDir, projects: items });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/projects/select' && req.method === 'POST') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      const list = listProjectsWithPinnedRoot({ refresh: false });
      const target = payload.id
        ? list.find((p) => p.id === payload.id)
        : payload.rootDir
          ? list.find((p) => path.resolve(p.rootDir).toLowerCase() === path.resolve(payload.rootDir).toLowerCase())
          : null;
      if (!target && !payload.rootDir) {
        sendJson(res, 404, { error: 'Project not found in registry' });
        return true;
      }
      const nextRoot = target ? target.rootDir : payload.rootDir;
      if (!fs.existsSync(nextRoot)) {
        sendJson(res, 404, { error: `Directory not found: ${nextRoot}` });
        return true;
      }
      const cfg = switchActiveProject(nextRoot);
      sendJson(res, 200, {
        ok: true,
        activeProjectId: getCtx().activeProjectId,
        name: cfg.name,
        rootDir: cfg.rootDir,
        tabs: cfg.tabs,
        adapters: describeActiveAdapters(cfg),
      });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/projects/rescan' && req.method === 'POST') {
    try {
      const graph = getOrIngestProject(rootDir, { refresh: true, hostEnv: getHostEnv() });
      clearCaches();
      sendJson(res, 200, { ok: true, activeProjectId, graph });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/project/graph' && req.method === 'GET') {
    try {
      const refresh = parsedUrl.searchParams.get('refresh') === '1';
      const graph = getOrIngestProject(rootDir, { refresh, hostEnv: getHostEnv() });
      sendJson(res, 200, graph);
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/portal/config' && req.method === 'GET') {
    const wsMap = buildWorkspaceMap(rootDir);
    sendJson(res, 200, {
      id: activeProjectId,
      name: portalConfig.name,
      rootDir: portalConfig.rootDir,
      configPath: portalConfig.configPath,
      port: activePort,
      githubRepo: portalConfig.githubRepo,
      ledgerPath: portalConfig.ledgerPath,
      adapters: describeActiveAdapters(portalConfig),
      apps: portalConfig.apps,
      tabs: portalConfig.tabs,
      internalScopes: wsMap.internalScopes,
      data: portalConfig.data || {},
      features: {
        pnpmWorkspace: portalConfig.signals.hasPnpmWorkspace,
        ontology: portalConfig.enrichers.ontology.enabled,
        expo: portalConfig.signals.hasExpo,
        flutter: portalConfig.signals.hasFlutter,
        python: portalConfig.signals.hasPython,
        mise: portalConfig.signals.hasMise,
        rnTerrain: portalConfig.enrichers.rnTerrain.enabled,
        architecture: Boolean(portalConfig.data?.architecture),
        docsCatalog: Boolean(portalConfig.data?.docs),
        sdlc: Boolean(portalConfig.data?.sdlc),
        driftRules: Boolean(portalConfig.data?.driftRules),
        hasGitNexus: Boolean(portalConfig.runtimeFlags?.hasGitNexus),
        hasPermissionReport: Boolean(portalConfig.runtimeFlags?.hasPermissionReport),
        hasWebStateReport: Boolean(portalConfig.runtimeFlags?.hasWebStateReport),
      },
    });
    return true;
  }

  return false;
}
