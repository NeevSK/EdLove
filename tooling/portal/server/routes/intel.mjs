/**
 * tooling/portal/server/routes/intel.mjs
 *
 * Atomic route module: all /api/intel/* endpoints (Unified Search, Real-Tool Use Cases,
 * GitNexus AST Playground, and official DeepWiki MCP proxy).
 */

import {
  browseGitNexusCatalog,
  callDeepWikiMcp,
  exploreGitNexusSymbol,
  getIntelPilotOverview,
  runGitNexusAnalyze,
  runGitNexusQuery,
  searchGitNexusSymbols,
} from '../../../../scripts/lib/intel-pilot.mjs';
import { USE_CASE_CATALOG, runUseCase } from '../../../../scripts/lib/intel-usecases.mjs';
import { runUnifiedSearch } from '../../../../scripts/lib/intel-unified-search.mjs';
import { readBody, sendJson } from './http.mjs';

export async function handleIntelRoutes({ req, res, pathname, parsedUrl, rootDir, intelJobs, githubRepo }) {
  if (!pathname.startsWith('/api/intel/')) return false;

  if (pathname === '/api/intel/search-all' && req.method === 'GET') {
    try {
      const q = parsedUrl.searchParams.get('q') || '';
      sendJson(res, 200, await runUnifiedSearch({ rootDir, query: q }));
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/intel/usecases' && req.method === 'GET') {
    sendJson(res, 200, { useCases: USE_CASE_CATALOG });
    return true;
  }

  if (pathname === '/api/intel/usecase' && req.method === 'POST') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      sendJson(res, 200, await runUseCase({ rootDir, useCase: payload.useCase, params: payload.params || {} }));
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/intel/overview' && req.method === 'GET') {
    try {
      sendJson(res, 200, getIntelPilotOverview(rootDir));
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/intel/gitnexus/analyze' && req.method === 'POST') {
    const jobId = `intel_${Date.now()}`;
    const job = { id: jobId, status: 'running', currentStep: 'Queued', logs: [], ok: null };
    intelJobs.set(jobId, job);

    runGitNexusAnalyze({
      rootDir,
      onProgress: (ev) => {
        if (ev.step) job.currentStep = `${ev.step} (${ev.status})`;
        if (ev.log) job.logs.push(ev.log);
      },
    })
      .then((result) => { job.status = result.ok ? 'passed' : 'failed'; job.ok = result.ok; })
      .catch((err) => { job.status = 'failed'; job.ok = false; job.logs.push(err.message); });

    sendJson(res, 202, { jobId });
    return true;
  }

  if (pathname === '/api/intel/job' && req.method === 'GET') {
    const jobId = parsedUrl.searchParams.get('id');
    const job = intelJobs.get(jobId);
    if (!job) {
      sendJson(res, 404, { error: 'Job not found' });
      return true;
    }
    sendJson(res, 200, { ...job, logs: job.logs.slice(-160).join('') });
    return true;
  }

  if (pathname === '/api/intel/gitnexus/search' && req.method === 'GET') {
    try {
      const q = parsedUrl.searchParams.get('q') || '';
      sendJson(res, 200, await searchGitNexusSymbols({ rootDir, query: q }));
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/intel/gitnexus/explore' && req.method === 'GET') {
    try {
      const symbol = parsedUrl.searchParams.get('symbol') || '';
      const file = parsedUrl.searchParams.get('file') || '';
      const uid = parsedUrl.searchParams.get('uid') || '';
      sendJson(res, 200, await exploreGitNexusSymbol({ rootDir, symbol, file, uid }));
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/intel/gitnexus/browse' && req.method === 'GET') {
    try {
      const kind = parsedUrl.searchParams.get('kind') || 'clusters';
      const id = parsedUrl.searchParams.get('id') || '';
      sendJson(res, 200, await browseGitNexusCatalog({ rootDir, kind, id }));
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/intel/gitnexus/query' && req.method === 'POST') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      sendJson(res, 200, await runGitNexusQuery({ rootDir, mode: payload.mode, query: payload.query }));
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if ((pathname === '/api/intel/deepwiki/structure' || pathname === '/api/intel/deepwiki/contents') && req.method === 'GET') {
    try {
      const repoName = (parsedUrl.searchParams.get('repo') || githubRepo || '').trim();
      if (!repoName) {
        sendJson(res, 400, { error: 'No GitHub repository configured for DeepWiki. Pass ?repo=owner/repo or set githubRepo in portal.config.json.' });
        return true;
      }
      const tool = pathname.endsWith('/structure') ? 'read_wiki_structure' : 'read_wiki_contents';
      sendJson(res, 200, await callDeepWikiMcp({ tool, args: { repoName } }));
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  if (pathname === '/api/intel/deepwiki/ask' && req.method === 'POST') {
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
      const question = String(payload.question || '').trim();
      if (!question) throw new Error('question is required');
      const repoName = String(payload.repoName || githubRepo || '').trim();
      if (!repoName) throw new Error('No GitHub repository configured for DeepWiki. Pass repoName or set githubRepo in portal.config.json.');
      sendJson(res, 200, await callDeepWikiMcp({
        tool: 'ask_wiki_question',
        args: { repoName, question },
      }));
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return true;
  }

  return false;
}
