/**
 * scripts/lib/structured-parsers.mjs
 *
 * Pure-JS, comment-preserving structured config parsers (zero external `yq` dependency, zero fragile regex).
 * Wraps lockfile-cached libraries:
 *   - `yaml` (YAML 1.2 Document AST)
 *   - `smol-toml` (TOML 1.0 parser)
 *   - `jsonc-parser` (JSON with comments & trailing commas)
 */

import { parse as parseJsoncRaw } from 'jsonc-parser';
import { parse as parseTomlRaw } from 'smol-toml';
import { parse as parseYamlRaw, parseDocument, stringify as stringifyYaml } from 'yaml';

/** Parse YAML text to a plain JS value (returns {} for empty/whitespace). */
export function parseYaml(text = '') {
  if (!text || !String(text).trim()) return {};
  const val = parseYamlRaw(String(text));
  return val === null || val === undefined ? {} : val;
}

/** Parse YAML text to a comment-preserving AST Document. */
export function parseYamlDocument(text = '') {
  return parseDocument(String(text || ''));
}

/** Stringify a JS value back to clean YAML. */
export function toYaml(value, options = {}) {
  return stringifyYaml(value, { lineWidth: 0, ...options });
}

/** Parse TOML text (mise.toml, pyproject.toml, Cargo.toml) to a plain JS object. */
export function parseToml(text = '') {
  if (!text || !String(text).trim()) return {};
  return parseTomlRaw(String(text)) || {};
}

/** Parse JSONC text (tsconfig.json, devcontainer.json) tolerating comments & trailing commas. */
export function parseJsonc(text = '') {
  if (!text || !String(text).trim()) return null;
  const errors = [];
  const value = parseJsoncRaw(String(text), errors, { allowTrailingComma: true });
  if (errors.length > 0 && value === undefined) return null;
  return value;
}

/**
 * Update matching package override keys and `npm:<pkgName>@...` aliases strictly inside
 * the top-level `overrides` map of pnpm-workspace.yaml using the `yaml` Document AST.
 * Comments, unrelated sections, and `allowBuilds` remain untouched.
 */
export function updateYamlOverrideEntries(wsYamlText, pkgName, target) {
  if (!wsYamlText || !pkgName || !target) return wsYamlText;
  const eol = wsYamlText.includes('\r\n') ? '\r\n' : '\n';
  const doc = parseDocument(wsYamlText);
  const overridesNode = doc.get('overrides', true);
  if (!overridesNode || !Array.isArray(overridesNode.items)) return wsYamlText;

  const aliasPrefix = `npm:${pkgName}@`;
  let changed = false;

  for (const pair of overridesNode.items) {
    const key = pair.key?.value;
    const valNode = pair.value;
    if (typeof key !== 'string' || !valNode || typeof valNode.value !== 'string') continue;

    if (key === pkgName) {
      if (valNode.value.startsWith('npm:')) {
        const atIdx = valNode.value.lastIndexOf('@');
        if (atIdx > 4) {
          const nextVal = `${valNode.value.slice(0, atIdx + 1)}${target}`;
          if (valNode.value !== nextVal) {
            valNode.value = nextVal;
            changed = true;
          }
        }
      } else if (valNode.value !== target && valNode.value !== '-') {
        valNode.value = target;
        changed = true;
      }
    } else if (valNode.value.startsWith(aliasPrefix)) {
      const nextVal = `${aliasPrefix}${target}`;
      if (valNode.value !== nextVal) {
        valNode.value = nextVal;
        changed = true;
      }
    }
  }

  if (!changed) return wsYamlText;
  const out = doc.toString({ lineWidth: 0 });
  return eol === '\r\n' ? out.replace(/\r?\n/g, '\r\n') : out;
}

/**
 * Inspect GitHub Actions workflow YAML via AST to detect `pnpm/action-setup` version mode
 * and `node-version` references (handles both single values and matrix arrays).
 */
export function inspectWorkflowYaml(yamlText) {
  let doc;
  try {
    doc = parseYaml(yamlText);
  } catch {
    return { valid: false, hardcodedPnpm: [], hasAutoPnpm: false, nodeVersions: [] };
  }
  const hardcodedPnpm = [];
  let hasAutoPnpm = false;
  const nodeVersions = [];

  const jobs = doc?.jobs && typeof doc.jobs === 'object' ? Object.values(doc.jobs) : [];
  for (const job of jobs) {
    if (!job || typeof job !== 'object') continue;
    const matrixNode = job.strategy?.matrix?.['node-version'];
    if (Array.isArray(matrixNode)) {
      for (const v of matrixNode) nodeVersions.push(String(v));
    } else if (matrixNode !== undefined && matrixNode !== null) {
      nodeVersions.push(String(matrixNode));
    }

    const steps = Array.isArray(job.steps) ? job.steps : [];
    for (const step of steps) {
      if (!step || typeof step !== 'object') continue;
      if (typeof step.uses === 'string' && step.uses.startsWith('pnpm/action-setup@')) {
        const ver = step.with?.version;
        if (ver !== undefined && ver !== null && String(ver).trim() !== '') {
          hardcodedPnpm.push(String(ver).trim());
        } else {
          hasAutoPnpm = true;
        }
      }
      const nv = step.with?.['node-version'];
      if (nv !== undefined && nv !== null && !String(nv).includes('${{')) {
        nodeVersions.push(String(nv));
      }
    }
  }

  return {
    valid: true,
    hardcodedPnpm,
    hasAutoPnpm,
    nodeVersions: [...new Set(nodeVersions)],
  };
}

function applyStepPnpmMode(stepsNode, mode, pnpmVersion) {
  if (!stepsNode || !Array.isArray(stepsNode.items)) return false;
  let changed = false;
  for (const stepNode of stepsNode.items) {
    const uses = stepNode?.get?.('uses');
    if (typeof uses !== 'string' || !uses.startsWith('pnpm/action-setup@')) continue;
    const withNode = stepNode.get('with', true);
    if (mode === 'auto') {
      if (withNode && typeof withNode.has === 'function' && withNode.has('version')) {
        withNode.delete('version');
        changed = true;
        if (Array.isArray(withNode.items) && withNode.items.length === 0) {
          stepNode.delete('with');
        }
      }
    } else if (mode === 'pin' && pnpmVersion) {
      if (withNode && typeof withNode.set === 'function') {
        if (String(withNode.get('version')) !== String(pnpmVersion)) {
          withNode.set('version', String(pnpmVersion));
          changed = true;
        }
      }
    }
  }
  return changed;
}

/**
 * Update `pnpm/action-setup` steps in GitHub Actions workflow YAML using the AST Document API.
 * Handles both full workflows (`jobs.*.steps[]`) and bare step sequence snippets.
 * - `mode === 'auto'`: deletes `with.version` (and empty `with`) so action reads `packageManager`.
 * - `mode === 'pin'`: sets `with.version = pnpmVersion`.
 */
export function updateWorkflowPnpmSetupAst(yamlText, mode = 'auto', pnpmVersion = null) {
  const eol = yamlText.includes('\r\n') ? '\r\n' : '\n';
  let doc;
  try {
    doc = parseDocument(yamlText);
  } catch {
    return yamlText;
  }
  let changed = false;
  const jobsNode = doc.get('jobs', true);
  if (jobsNode && Array.isArray(jobsNode.items)) {
    for (const jobPair of jobsNode.items) {
      const stepsNode = jobPair.value?.get?.('steps', true);
      if (applyStepPnpmMode(stepsNode, mode, pnpmVersion)) changed = true;
    }
  } else if (doc.contents && Array.isArray(doc.contents.items)) {
    // Support bare YAML step list snippets
    if (applyStepPnpmMode(doc.contents, mode, pnpmVersion)) changed = true;
  }

  if (!changed) return yamlText;
  const out = doc.toString({ lineWidth: 0 });
  return eol === '\r\n' ? out.replace(/\r?\n/g, '\r\n') : out;
}

/**
 * Update `[tools]` keys inside a TOML file (`mise.toml`) without disturbing comments or other sections.
 * Uses `smol-toml` to validate/parse keys present, then updates matching lines surgically.
 */
export function updateTomlTools(tomlText, updates = {}) {
  let parsed = {};
  try {
    parsed = parseToml(tomlText);
  } catch {
    return tomlText;
  }
  const existingTools = parsed?.tools && typeof parsed.tools === 'object' ? parsed.tools : {};
  let out = tomlText;
  let inTools = false;
  const eol = tomlText.includes('\r\n') ? '\r\n' : '\n';
  const lines = out.split(/\r?\n/);

  const nextLines = lines.map((line) => {
    const trimmed = line.trim();
    if (/^\[/.test(trimmed)) {
      inTools = /^\[tools\]$/i.test(trimmed);
      return line;
    }
    if (!inTools) return line;
    for (const [tool, ver] of Object.entries(updates)) {
      if (!ver || !Object.hasOwn(existingTools, tool)) continue;
      const clean = String(ver).replace(/^v/, '').replace(/^[\^~]/, '');
      const re = new RegExp(`^(\\s*${tool.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*["'])[^"']+(["'].*)$`);
      if (re.test(line)) {
        return line.replace(re, `$1${clean}$2`);
      }
    }
    return line;
  });

  return nextLines.join(eol);
}
