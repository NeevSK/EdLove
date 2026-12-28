/**
 * tooling/portal/server/routes/files.mjs
 *
 * Atomic route module: repository file listing (/api/files) and safe content/directory
 * inspection (/api/file).
 */

import fs from 'node:fs';
import path from 'node:path';
import { sendJson } from './http.mjs';

const IGNORED_DIRS = new Set(['node_modules', '.git', '.turbo', 'dist', 'archives', 'reports', 'build', '.cache', 'coverage', '.expo', '.tmp', 'temp']);

function walkFiles(rootDir, dir, extensions) {
  let results = [];
  try {
    const list = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of list) {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (!IGNORED_DIRS.has(item.name)) {
          results = results.concat(walkFiles(rootDir, fullPath, extensions));
        }
      } else if (item.isFile()) {
        const ext = path.extname(item.name).toLowerCase();
        if (extensions.includes(ext)) {
          results.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'));
        }
      }
    }
  } catch {}
  return results;
}

function matchDocCategoryRule(n, rule) {
  switch (rule.match) {
    case 'prefix': return n.startsWith(rule.value);
    case 'prefixAndAny': return n.startsWith(rule.value) && rule.includes.some((s) => n.includes(s));
    case 'anyPrefix': return rule.values.some((p) => n.startsWith(p));
    case 'prefixAndSuffix': return n.startsWith(rule.value) && n.endsWith(rule.suffix);
    case 'prefixAndExt': return n.startsWith(rule.value) && rule.exts.some((e) => n.endsWith(e));
    case 'exact': return rule.values.includes(n);
    default: return false;
  }
}

function getConfiguredFileCategory(filePath, docsCfg) {
  const n = filePath.replace(/\\/g, '/');
  for (const rule of docsCfg.categories || []) {
    if (matchDocCategoryRule(n, rule)) {
      return { category: rule.category, order: rule.order, type: rule.type };
    }
  }
  return docsCfg.defaultCategory || { category: 'Project Documentation', order: 99, type: 'doc' };
}

function getGenericFileCategory(filePath) {
  const n = filePath.replace(/\\/g, '/');
  if (['README.md', 'AGENTS.md'].includes(n)) return { category: 'Overview & Agent Guides', order: 0, type: 'doc' };
  if (/^docs\/(decisions|adr)\//i.test(n)) return { category: 'Architecture Decision Records (ADRs)', order: 2, type: 'doc' };
  if (n.startsWith('docs/')) return { category: 'Project Documentation', order: 1, type: 'doc' };
  if (n.startsWith('.agents/skills/') && n.endsWith('SKILL.md')) return { category: 'Agent Skills & Playbooks', order: 3, type: 'skill' };
  if (/^(packages|apps)\/[^/]+\/README\.md$/i.test(n)) return { category: 'Package & App READMEs', order: 4, type: 'doc' };
  if (n.startsWith('.github/workflows/')) return { category: 'CI Workflows', order: 5, type: 'yaml' };
  return { category: 'Manifests & Toolchain Config', order: 6, type: 'config' };
}

function collectGenericPackageReadmes(rootDir) {
  const out = [];
  for (const parent of ['apps', 'packages']) {
    const abs = path.join(rootDir, parent);
    if (!fs.existsSync(abs)) continue;
    try {
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const rel = path.posix.join(parent, e.name, 'README.md');
        if (fs.existsSync(path.join(rootDir, rel))) out.push(rel);
      }
    } catch {}
  }
  return out;
}

export function handleFilesRoutes({ res, pathname, parsedUrl, rootDir, portalConfig }) {
  if (pathname === '/api/files') {
    let docsCfg = null;
    if (portalConfig.data?.docs) {
      try { docsCfg = JSON.parse(fs.readFileSync(path.resolve(rootDir, portalConfig.data.docs), 'utf8')); } catch {}
    }
    const rawFiles = docsCfg
      ? [
          ...(docsCfg.scanPaths || []).flatMap((sp) => walkFiles(rootDir, path.join(rootDir, sp.dir), sp.extensions || ['.md'])),
          ...(docsCfg.rootFiles || []).filter((f) => fs.existsSync(path.join(rootDir, f))),
        ]
      : [
          ...walkFiles(rootDir, path.join(rootDir, 'docs'), ['.md', '.mdx', '.yaml', '.yml']),
          ...walkFiles(rootDir, path.join(rootDir, '.github', 'workflows'), ['.yml', '.yaml']),
          ...walkFiles(rootDir, path.join(rootDir, '.agents', 'skills'), ['.md']),
          ...collectGenericPackageReadmes(rootDir),
          ...['README.md', 'AGENTS.md', 'package.json', 'pnpm-workspace.yaml', 'pyproject.toml', 'requirements.txt', 'pubspec.yaml', 'Cargo.toml', 'mise.toml', 'tsconfig.json'].filter((f) => fs.existsSync(path.join(rootDir, f))),
        ];

    const files = Array.from(new Set(rawFiles)).map((f) => {
      const { category, order, type } = docsCfg ? getConfiguredFileCategory(f, docsCfg) : getGenericFileCategory(f);
      let size = 0;
      try { size = fs.statSync(path.join(rootDir, f)).size; } catch {}
      return { path: f, name: path.basename(f), ext: path.extname(f).toLowerCase().replace('.', ''), category, order, type, size };
    });

    files.sort((a, b) => (a.order !== b.order ? a.order - b.order : a.path.localeCompare(b.path)));
    sendJson(res, 200, files);
    return true;
  }

  if (pathname === '/api/file') {
    try {
      const target = parsedUrl.searchParams.get('path');
      if (!target) {
        sendJson(res, 400, { error: 'Missing path' });
        return true;
      }
      const safePath = path.resolve(rootDir, target);
      if (!safePath.startsWith(rootDir)) {
        sendJson(res, 403, { error: 'Access denied' });
        return true;
      }

      let resolvedPath = safePath;
      if (!fs.existsSync(resolvedPath)) {
        const deduplicatedTarget = target.replace(/\/([^/]+)\/\1\//g, '/$1/');
        const candidates = [
          resolvedPath.endsWith('.ts') ? resolvedPath.slice(0, -3) + '.tsx' : null,
          resolvedPath.endsWith('.tsx') ? resolvedPath.slice(0, -4) + '.ts' : null,
          resolvedPath.endsWith('.yaml') ? resolvedPath.slice(0, -5) + '.json' : null,
          resolvedPath.endsWith('.json') ? resolvedPath.slice(0, -5) + '.yaml' : null,
          path.resolve(rootDir, deduplicatedTarget),
          deduplicatedTarget.endsWith('.ts') ? path.resolve(rootDir, deduplicatedTarget.slice(0, -3) + '.tsx') : null,
          path.join(safePath, 'package.json'),
          path.join(safePath, 'README.md'),
          path.join(safePath, 'index.ts'),
          path.join(safePath, 'index.tsx'),
        ].filter(Boolean);
        for (const cand of candidates) {
          if (cand.startsWith(rootDir) && fs.existsSync(cand)) {
            resolvedPath = cand;
            break;
          }
        }
      }

      if (!fs.existsSync(resolvedPath)) {
        sendJson(res, 404, { error: `Path not found: ${target}` });
        return true;
      }

      const stats = fs.statSync(resolvedPath);
      if (stats.isDirectory()) {
        const entries = fs.readdirSync(resolvedPath, { withFileTypes: true }).filter((e) => !IGNORED_DIRS.has(e.name));
        const normalizedTarget = path.relative(rootDir, resolvedPath).replace(/\\/g, '/');
        let pkgInfo = null;
        const pkgPath = path.join(resolvedPath, 'package.json');
        if (fs.existsSync(pkgPath)) {
          try { pkgInfo = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch {}
        }
        let readmeContent = '';
        const readmePath = path.join(resolvedPath, 'README.md');
        if (fs.existsSync(readmePath)) {
          try { readmeContent = fs.readFileSync(readmePath, 'utf8'); } catch {}
        }
        const folders = entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
        const files = entries.filter((e) => e.isFile()).sort((a, b) => a.name.localeCompare(b.name));
        let content = `# Directory: ${normalizedTarget}\n\n`;
        if (pkgInfo) {
          content += `### Package Manifest: \`${pkgInfo.name || path.basename(resolvedPath)}\`\n`;
          if (pkgInfo.version) content += `**Version**: \`v${pkgInfo.version}\`\n\n`;
          if (pkgInfo.description) content += `> ${pkgInfo.description}\n\n`;
          const scriptKeys = Object.keys(pkgInfo.scripts || {});
          if (scriptKeys.length > 0) {
            content += `**Available Scripts** (${scriptKeys.length}): \`${scriptKeys.slice(0, 8).join('`, `')}${scriptKeys.length > 8 ? '`...' : '`'}\n\n`;
          }
          const depCount = Object.keys(pkgInfo.dependencies || {}).length;
          const devDepCount = Object.keys(pkgInfo.devDependencies || {}).length;
          content += `**Dependencies**: ${depCount} production, ${devDepCount} devDependencies • [View package.json](${normalizedTarget}/package.json)\n\n---\n\n`;
        }
        if (readmeContent) {
          content += `### README.md\n\n${readmeContent.slice(0, 3000)}${readmeContent.length > 3000 ? `\n\n*...[Read full README.md](${normalizedTarget}/README.md)*` : ''}\n\n---\n\n`;
        }
        content += `### Directory Contents (${entries.length} items)\n\n`;
        folders.forEach((f) => { content += `- [${f.name}/](${normalizedTarget}/${f.name})\n`; });
        files.forEach((f) => { content += `- [${f.name}](${normalizedTarget}/${f.name})\n`; });

        sendJson(res, 200, { path: normalizedTarget, name: path.basename(resolvedPath), ext: 'md', kind: pkgInfo ? 'package' : 'dir', size: stats.size, lines: entries.length, content });
        return true;
      }

      const content = fs.readFileSync(resolvedPath, 'utf8');
      sendJson(res, 200, {
        path: path.relative(rootDir, resolvedPath).replace(/\\/g, '/'),
        name: path.basename(resolvedPath),
        ext: path.extname(resolvedPath).toLowerCase().replace('.', ''),
        size: stats.size,
        lines: content.split('\n').length,
        content,
      });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return true;
  }

  return false;
}
