/**
 * tooling/portal/server/portalServer.mjs
 *
 * Thin HTTP bootstrap for the Sovereign Dev Portal:
 *   - Parses CLI args (--root, --port, --config, --scan-roots)
 *   - Manages active project state & central cache paths
 *   - Dispatches sequentially to atomic route modules under ./routes/
 *   - Serves static UI assets from tooling/portal/ui/
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeActiveAdapters } from '../../../scripts/lib/adapters/registry.mjs';
import { getHostEnv } from '../../../scripts/lib/host-env.mjs';
import { loadPortalConfig, parsePortalArgs } from '../../../scripts/lib/portal-config.mjs';
import { getCentralLedgerPath, getProjectCacheDir, getProjectId } from '../../../scripts/lib/project-registry.mjs';
import { handleDepsRoutes } from './routes/deps.mjs';
import { handleFilesRoutes } from './routes/files.mjs';
import { handleIntelRoutes } from './routes/intel.mjs';
import { handleNotesRoutes } from './routes/notes.mjs';
import { handlePlatformRoutes } from './routes/platform.mjs';
import { handleProjectRoutes } from './routes/projects.mjs';
import { handleReportsRoutes } from './routes/reports.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const portalCliArgs = parsePortalArgs(process.argv.slice(2));
const scanRootsArg = process.argv.find((a) => a.startsWith('--scan-roots='));
const scanRoots = scanRootsArg ? scanRootsArg.slice('--scan-roots='.length).split(',').filter(Boolean) : null;
const serverDir = path.dirname(fileURLToPath(import.meta.url));
const uiDir = path.resolve(serverDir, '..', 'ui');

function applyCentralLedgerDefault(cfg) {
  if (!cfg.configPath && cfg.ledgerPath === '.portal/deps-decisions.json') {
    const localPortal = path.join(cfg.rootDir, '.portal', 'deps-decisions.json');
    if (!fs.existsSync(localPortal)) {
      cfg.ledgerPath = getCentralLedgerPath(cfg.rootDir);
    }
  }
  return cfg;
}

function resolveNotesPath(cfg) {
  const localNotesDir = path.join(cfg.rootDir, 'docs', 'infra');
  return fs.existsSync(localNotesDir)
    ? path.join(localNotesDir, 'portal-notes.json')
    : path.join(getProjectCacheDir(cfg.rootDir), 'portal-notes.json');
}

const initialRoot = portalCliArgs.rootDir;
const initialConfig = applyCentralLedgerDefault(loadPortalConfig(initialRoot, { configPath: portalCliArgs.configPath }));
const activePort = portalCliArgs.port || initialConfig.port || 4242;

const state = {
  rootDir: initialRoot,
  portalConfig: initialConfig,
  reportsDir: path.join(initialRoot, 'reports'),
  notesPath: resolveNotesPath(initialConfig),
  activeProjectId: getProjectId(initialRoot),
  npmVersionCache: new Map(),
  depsScanCache: { data: null, ts: 0 },
  depsToolchainCache: { data: null, ts: 0 },
  depsApplyJobs: new Map(),
  intelJobs: new Map(),
};

function clearCaches() {
  state.depsScanCache = { data: null, ts: 0 };
  state.depsToolchainCache = { data: null, ts: 0 };
}

function getCtx() {
  return {
    rootDir: state.rootDir,
    initialRoot,
    portalConfig: state.portalConfig,
    activePort,
    activeProjectId: state.activeProjectId,
    scanRoots,
  };
}

function switchActiveProject(nextRoot, { configPath = null } = {}) {
  const resolvedRoot = path.resolve(nextRoot);
  const nextConfig = applyCentralLedgerDefault(loadPortalConfig(resolvedRoot, { configPath }));
  state.rootDir = resolvedRoot;
  state.portalConfig = nextConfig;
  state.reportsDir = path.join(resolvedRoot, 'reports');
  state.notesPath = resolveNotesPath(nextConfig);
  state.activeProjectId = getProjectId(resolvedRoot);
  clearCaches();
  return nextConfig;
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `http://localhost:${activePort}`);
  const pathname = parsedUrl.pathname;

  if (await handleProjectRoutes({ req, res, pathname, parsedUrl, getCtx, switchActiveProject, clearCaches })) return;
  if (handleFilesRoutes({ res, pathname, parsedUrl, rootDir: state.rootDir, portalConfig: state.portalConfig })) return;
  if (await handleReportsRoutes({ req, res, pathname, parsedUrl, rootDir: state.rootDir, reportsDir: state.reportsDir, portalConfig: state.portalConfig })) return;
  if (await handleNotesRoutes({ req, res, pathname, parsedUrl, rootDir: state.rootDir, notesPath: state.notesPath })) return;
  if (await handleIntelRoutes({ req, res, pathname, parsedUrl, rootDir: state.rootDir, intelJobs: state.intelJobs, githubRepo: state.portalConfig.githubRepo })) return;
  if (await handlePlatformRoutes({ res, pathname, rootDir: state.rootDir, reportsDir: state.reportsDir, portalConfig: state.portalConfig })) return;
  if (await handleDepsRoutes({ req, res, pathname, parsedUrl, state })) return;

  // Serve static UI assets from tooling/portal/ui/
  const reqPath = pathname === '/' ? '/index.html' : pathname;
  const safeFilePath = path.resolve(path.join(uiDir, reqPath));

  if (!safeFilePath.startsWith(uiDir) || !fs.existsSync(safeFilePath) || fs.statSync(safeFilePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }

  const ext = path.extname(safeFilePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'text/plain; charset=utf-8' });
  fs.createReadStream(safeFilePath).pipe(res);
});

server.listen(activePort, () => {
  const host = getHostEnv();
  const activeAdapters = describeActiveAdapters(state.portalConfig).map((a) => a.id).join(', ') || 'none';
  console.log(`[Portal] ${state.portalConfig.name} (${state.rootDir})`);
  console.log(`[Portal] Host: ${host.osLabel} ${host.arch} | Adapters: ${activeAdapters}`);
  console.log(`[Portal] Live at http://localhost:${activePort}/`);
});
