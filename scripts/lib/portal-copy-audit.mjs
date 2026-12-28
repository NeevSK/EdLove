/**
 * scripts/lib/portal-copy-audit.mjs
 *
 * Reusable copy-hygiene & anti-clutter auditor for Sovereign Portal UI views.
 * Detects:
 *   - Decorative eyeball icons (`👁`, `👁️`) — banned everywhere
 *   - Uppercase eyebrow / kicker labels (`text-transform: uppercase`)
 *   - Duplicated visible phrases inside a view or across views (ignoring JS code)
 *   - Repeated 3-word n-grams (catches near-duplicate phrasing across labels/banners)
 *   - Inline noise metrics (tiny fonts, 1px boxes, tag pills, emojis, hero banners)
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Extract only real HTML text inside JS template literals / markup (never JS code). */
export function extractVisiblePhrases(source) {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const phrases = [];
  // Only inspect text inside backtick template strings that actually contain HTML tags
  for (const tpl of withoutComments.matchAll(/`([^`]*<[a-z][^`]*>)[^`]*`/gi)) {
    const raw = tpl[0].slice(1, -1);
    // Replace `${...}` interpolation blocks with a separator so JS code never leaks in
    const stripped = raw
      .replace(/\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, ' | ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' | ');

    for (const chunk of stripped.split('|')) {
      const cleaned = chunk
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&middot;|&nbsp;|·|•|↗|→|➜|‹|›/g, ' ')
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
        .replace(/[{};()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned || cleaned.length < 4) continue;
      if (/^[0-9\s.,:+\-*/=[\]%'"?]+$/.test(cleaned)) continue;
      if (/\b(const|let|var|return|await|fetch|classList|addEventListener|document\.|window\.)\b/.test(cleaned)) continue;
      if (/[=<>]{2,}|=>/.test(cleaned)) continue;
      phrases.push(cleaned);
    }
  }
  return phrases;
}

/** Find exact duplicated phrases AND repeated 3-word n-grams across all Portal views. */
export function findDuplicatedPhrases(viewContents, { minWords = 2, minLength = 8 } = {}) {
  const globalExact = new Map();
  const perViewDuplicates = [];
  const ngramMap = new Map();

  for (const { file, content } of viewContents) {
    const phrases = extractVisiblePhrases(content);
    const localCount = new Map();

    for (const p of phrases) {
      const norm = p.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
      const words = norm ? norm.split(' ').filter((w) => w.length > 1) : [];
      if (words.length < minWords || norm.length < minLength) continue;

      localCount.set(norm, (localCount.get(norm) || 0) + 1);
      if (!globalExact.has(norm)) globalExact.set(norm, { display: p, files: new Set(), total: 0 });
      const entry = globalExact.get(norm);
      entry.files.add(file);
      entry.total += 1;

      // 3-word sliding window to catch near-duplicate phrasing across views
      if (words.length >= 3) {
        for (let i = 0; i <= words.length - 3; i++) {
          const ng = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
          if (!ngramMap.has(ng)) ngramMap.set(ng, { ngram: ng, files: new Set(), total: 0 });
          const ne = ngramMap.get(ng);
          ne.files.add(file);
          ne.total += 1;
        }
      }
    }

    for (const [norm, count] of localCount.entries()) {
      if (count >= 2) {
        perViewDuplicates.push({ file, phrase: globalExact.get(norm).display, count });
      }
    }
  }

  const crossViewDuplicates = [...globalExact.values()]
    .filter((e) => e.files.size >= 2)
    .map((e) => ({ phrase: e.display, fileCount: e.files.size, total: e.total, files: [...e.files].sort() }))
    .sort((a, b) => b.fileCount - a.fileCount || b.total - a.total);

  const repeatedNgrams = [...ngramMap.values()]
    .filter((e) => e.total >= 3 || e.files.size >= 2)
    .map((e) => ({ ngram: e.ngram, fileCount: e.files.size, total: e.total, files: [...e.files].sort() }))
    .sort((a, b) => b.fileCount - a.fileCount || b.total - a.total);

  perViewDuplicates.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
  return { perViewDuplicates, crossViewDuplicates, repeatedNgrams };
}

/** Run full copy + clutter + eyeball/eyebrow audit across Portal UI views and stylesheets. */
export function auditPortalUi(rootDir = process.cwd()) {
  const viewsDir = path.join(rootDir, 'tooling', 'portal', 'ui', 'views');
  const stylesDir = path.join(rootDir, 'tooling', 'portal', 'ui', 'styles');
  const viewFiles = readdirSync(viewsDir).filter((f) => f.endsWith('.js')).sort();
  const viewContents = viewFiles.map((file) => ({
    file,
    content: readFileSync(path.join(viewsDir, file), 'utf8'),
  }));

  const cssFiles = readdirSync(stylesDir).filter((f) => f.endsWith('.css')).sort();
  const cssContents = cssFiles.map((file) => ({
    file,
    content: readFileSync(path.join(stylesDir, file), 'utf8'),
  }));

  const totals = {
    tinyFonts: 0,
    inlineBoxes: 0,
    tagPills: 0,
    emojis: 0,
    eyeballs: 0,
    eyebrows: 0,
    heroBanners: 0,
  };
  const perFile = {};

  for (const { file, content } of viewContents) {
    const stats = {
      tinyFonts: (content.match(/font-size\s*:\s*0?\.[567]\d*rem|font-size\s*:\s*(?:9|10|11)px/gi) || []).length,
      inlineBoxes: (content.match(/border\s*:\s*1px solid/gi) || []).length,
      tagPills: (content.match(/class="tag\b/gi) || []).length,
      emojis: (content.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || []).length,
      eyeballs: (content.match(/👁️?/gu) || []).length,
      eyebrows: (content.match(/text-transform\s*:\s*uppercase/gi) || []).length,
      heroBanners: (content.match(/hero-banner/gi) || []).length,
    };
    perFile[file] = stats;
    for (const k of Object.keys(totals)) totals[k] += stats[k];
  }

  let cssEyebrows = 0;
  let cssEyeballs = 0;
  for (const { content } of cssContents) {
    cssEyebrows += (content.match(/text-transform\s*:\s*uppercase/gi) || []).length;
    cssEyeballs += (content.match(/👁️?/gu) || []).length;
  }

  const indexPath = path.join(rootDir, 'tooling', 'portal', 'ui', 'index.html');
  const indexHtml = readFileSync(indexPath, 'utf8');
  const indexEyebrows = (indexHtml.match(/text-transform\s*:\s*uppercase/gi) || []).length;
  const indexEyeballs = (indexHtml.match(/👁️?/gu) || []).length;

  const { perViewDuplicates, crossViewDuplicates, repeatedNgrams } = findDuplicatedPhrases(viewContents);

  return {
    totals,
    cssEyebrows,
    cssEyeballs,
    indexEyebrows,
    indexEyeballs,
    perFile,
    perViewDuplicateCount: perViewDuplicates.length,
    crossViewDuplicateCount: crossViewDuplicates.length,
    repeatedNgramCount: repeatedNgrams.length,
    perViewDuplicates: perViewDuplicates.slice(0, 30),
    crossViewDuplicates: crossViewDuplicates.slice(0, 30),
    repeatedNgrams: repeatedNgrams.slice(0, 30),
  };
}
