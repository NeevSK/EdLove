/**
 * tooling/portal/server/routes/reports.mjs
 *
 * Atomic route module:
 *   - GET /api/anatomy?target=<fileOrDir>     (JS/TS via host oxc-parser + Python via host `ast`)
 *   - GET /api/dag?mode=workspace|files       (live DAG + optional tier-audit.json overlay)
 *   - GET /api/starters                       (real repo entry points, symbols, use-case defaults)
 *   - GET /api/portal/data?kind=docs|sdlc     (repo-owned declarative JSON files)
 *   - GET /api/reports-meta?name=<report>
 *   - GET /api/reports/<report>
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildCodeAnatomy } from '../../../../scripts/lib/intel-anatomy.mjs';
import { buildFileDag, buildWorkspaceDag, pickRepoStarters } from '../../../../scripts/lib/intel-dag.mjs';
import { browseGitNexusCatalog } from '../../../../scripts/lib/intel-pilot.mjs';
import { sendJson } from './http.mjs';

export async function handleReportsRoutes({ req, res, pathname, parsedUrl, rootDir, reportsDir, portalConfig }) {
  if (pathname === '/api/portal/data' && req.method === 'GET') {
    const kind = parsedUrl.searchParams.get('kind') || '';
    const allowed = new Set(['architecture', 'docs', 'sdlc', 'driftRules']);
    if (!allowed.has(kind)) {
      sendJson(res, 400, { error: `Invalid kind: ${kind}` });
      return true;
    }
    const rel = portalConfig?.data?.[kind];
    if (!rel) {
      sendJson(res, 404, { configured: false, kind });
      return true;
    }
    const abs = path.resolve(rootDir, rel);
    if (!abs.startsWith(path.resolve(rootDir)) || !fs.existsSync(abs)) {
      sendJson(res, 404, { configured: false, kind, path: rel });
      return true;
    }
    try {
      const data = JSON.parse(fs.readFileSync(abs, 'utf8'));
      sendJson(res, 200, { configured: true, kind, path: rel, data });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/starters' && req.method === 'GET') {
    try {
      const starters = pickRepoStarters({ rootDir });
      let symbols = [];
      if (fs.existsSync(path.join(rootDir, '.gitnexus', 'lbug'))) {
        try {
          const flows = await browseGitNexusCatalog({ rootDir, kind: 'flows' });
          const flowRows = Array.isArray(flows?.items) ? flows.items : Array.isArray(flows?.rows) ? flows.rows : [];
          const seen = new Set();
          for (const r of flowRows) {
            const rawLabel = String(r.entry_point || r.label || r.name || '').trim();
            const entry = rawLabel.split(/\s*(?:→|->)\s*/)[0].trim();
            if (!entry || seen.has(entry)) continue;
            seen.add(entry);
            symbols.push({ name: entry, hint: r.steps ? `${r.steps}-step flow` : (r.type || 'Entry point') });
            if (symbols.length >= 4) break;
          }
        } catch {}
      }
      sendJson(res, 200, {
        ...starters,
        symbols,
        gitnexusIndexed: fs.existsSync(path.join(rootDir, '.gitnexus', 'lbug')),
        rnTerrainEnabled: Boolean(portalConfig?.enrichers?.rnTerrain?.enabled),
      });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/dag' && req.method === 'GET') {
    try {
      const mode = parsedUrl.searchParams.get('mode') === 'files' ? 'files' : 'workspace';
      const maxFiles = Math.min(350, Math.max(20, Number(parsedUrl.searchParams.get('maxFiles')) || 200));
      const dag = mode === 'files'
        ? buildFileDag({ rootDir, maxFiles })
        : buildWorkspaceDag({ rootDir });

      // Overlay optional tier-audit.json findings without losing freshness transparency
      let tierAudit = { available: false, findings: [], ageDays: null };
      const auditPath = path.join(reportsDir, 'tier-audit.json');
      if (fs.existsSync(auditPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
          const stat = fs.statSync(auditPath);
          tierAudit = {
            available: true,
            findings: Array.isArray(parsed.findings) ? parsed.findings : [],
            ageDays: Math.max(0, Math.floor((Date.now() - stat.mtimeMs) / 86_400_000)),
          };
        } catch {}
      }
      sendJson(res, 200, { ...dag, tierAudit });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/anatomy' && req.method === 'GET') {
    try {
      let target = (parsedUrl.searchParams.get('target') || '').trim();
      if (!target) {
        const starters = pickRepoStarters({ rootDir });
        target = starters.anatomy[0]?.target || '';
      }
      if (!target) {
        sendJson(res, 200, { empty: true, reason: 'No JS/TS or Python source files detected in this repository.' });
        return true;
      }
      const maxFiles = Math.min(100, Math.max(5, Number(parsedUrl.searchParams.get('maxFiles')) || 60));
      const result = buildCodeAnatomy({ rootDir, target, maxFiles });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/reports-meta' && req.method === 'GET') {
    const rawName = (parsedUrl.searchParams.get('name') || '').replace(/\.json$/i, '');
    const safeName = rawName.replace(/[^A-Za-z0-9_.-]/g, '');
    const candidatePath = path.join(reportsDir, `${safeName}.json`);
    const safeReportPath = path.resolve(candidatePath);
    if (!safeName || !safeReportPath.startsWith(reportsDir) || !fs.existsSync(safeReportPath)) {
      sendJson(res, 200, { name: safeName || rawName, exists: false, updatedAt: null, ageDays: null, isStale: true, sizeBytes: 0 });
      return true;
    }
    const stat = fs.statSync(safeReportPath);
    const ageDays = Math.max(0, Math.floor((Date.now() - stat.mtimeMs) / 86_400_000));
    sendJson(res, 200, {
      name: safeName,
      exists: true,
      updatedAt: stat.mtime.toISOString(),
      ageDays,
      isStale: ageDays > 7,
      sizeBytes: stat.size,
    });
    return true;
  }

  if (pathname.startsWith('/api/reports/')) {
    const reportName = pathname.replace('/api/reports/', '').replace('.json', '');
    const candidatePath = path.join(reportsDir, `${reportName}.json`);
    const safeReportPath = path.resolve(candidatePath);

    if (!safeReportPath.startsWith(reportsDir) || !fs.existsSync(safeReportPath)) {
      sendJson(res, 404, { error: `Report ${reportName} not found` });
      return true;
    }
    try {
      const data = fs.readFileSync(safeReportPath, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(data);
    } catch (e) {
      sendJson(res, 500, { error: `Failed to read report: ${e.message}` });
    }
    return true;
  }

  return false;
}
