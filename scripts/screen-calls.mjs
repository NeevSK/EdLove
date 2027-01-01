#!/usr/bin/env node
/**
 * Screen calls: what each route's screen really calls, for the links graph.
 *
 * AppCatalog says which capabilities a feature uses; this reads what the code behind each route
 * actually reaches, so ontology/scripts/links.py can join feature -> route -> calls and say where
 * the two disagree. It follows imports from every route file (expo-router `apps/gurudevi-mobile/app`,
 * TanStack `apps/gurudevi-web/spa/routes`). A barrel (a file that only re-exports) is followed only
 * through the names the importer takes from it, so importing one hook from `@repo/core` does not
 * reach the whole package. Data calls are read with the half-brain engine's dataSignatureOf.
 *
 * Writes ontology/links/screen-calls.json. `--check` fails when it is out of date.
 * Layout files (`_layout`, `__root`, pathless `_x.tsx`) are listed with `layout: true`: what they
 * call wraps every route below them, so links.py does not charge it to a feature.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { dataSignatureOf } from './lib/half-brain-engine.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'ontology/links/screen-calls.json');
const { parseSync } = await import('oxc-parser');

const APPS = {
  phone: { routes: 'apps/gurudevi-mobile/app', alias: 'apps/gurudevi-mobile/src' },
  web: { routes: 'apps/gurudevi-web/spa/routes', alias: 'apps/gurudevi-web' },
};
const EXTENSIONS = ['.native.tsx', '.native.ts', '.tsx', '.ts', '.jsx', '.js', '.mjs'];
const SOURCE = /\.(tsx?|jsx?|mjs)$/;
const TEST = /(^|\/)__tests__\/|\.(test|spec|stories)\.[cm]?[jt]sx?$/;
const rel = (f) => relative(ROOT, f).split('\\').join('/');

const walkDir = (dir) =>
  existsSync(dir)
    ? readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        return statSync(p).isDirectory() ? walkDir(p) : SOURCE.test(name) && !TEST.test(p) ? [p] : [];
      })
    : [];

// ---- resolving a specifier to files -------------------------------------------------------------

function filesFor(base) {
  if (existsSync(base) && statSync(base).isFile()) return [base];
  for (const ext of EXTENSIONS) if (existsSync(base + ext)) return [base + ext];
  for (const ext of EXTENSIONS) if (existsSync(join(base, 'index' + ext))) return [join(base, 'index' + ext)];
  return [];
}

const pkgExports = new Map();
function exportsOf(pkg) {
  if (!pkgExports.has(pkg)) {
    let ex = null;
    try {
      ex = JSON.parse(readFileSync(join(ROOT, 'packages', pkg, 'package.json'), 'utf8')).exports ?? null;
    } catch {}
    pkgExports.set(pkg, ex);
  }
  return pkgExports.get(pkg);
}
const targetsOf = (v) =>
  typeof v === 'string'
    ? [v]
    : v && typeof v === 'object'
      ? ['react-native', 'import', 'default', 'types'].flatMap((k) => (k in v ? targetsOf(v[k]) : []))
      : [];

function resolveSpec(spec, from, alias) {
  if (spec.startsWith('.')) return filesFor(resolve(dirname(from), spec))[0];
  if (spec.startsWith('@/')) return alias ? filesFor(join(ROOT, alias, spec.slice(2)))[0] : undefined;
  const m = spec.match(/^@repo\/([^/]+)(?:\/(.+))?$/);
  if (!m) return undefined;
  const pkgRoot = join(ROOT, 'packages', m[1]);
  const key = m[2] ? `./${m[2]}` : '.';
  const ex = exportsOf(m[1]);
  if (ex && typeof ex === 'object') {
    let t = ex[key] ? targetsOf(ex[key]) : [];
    if (!t.length)
      for (const [pat, v] of Object.entries(ex)) {
        const star = pat.indexOf('*');
        if (star < 0) continue;
        const [a, b] = [pat.slice(0, star), pat.slice(star + 1)];
        if (key.startsWith(a) && key.endsWith(b)) {
          t = targetsOf(v).map((x) => x.replace('*', key.slice(a.length, key.length - b.length)));
          break;
        }
      }
    for (const x of t) {
      const f = filesFor(join(pkgRoot, x))[0] || filesFor(join(pkgRoot, x.replace(/\.(m?js|tsx?)$/, '')))[0];
      if (f) return f;
    }
  }
  const src = existsSync(join(pkgRoot, 'src')) ? join(pkgRoot, 'src') : pkgRoot;
  return filesFor(m[2] ? join(src, m[2]) : join(src, 'index'))[0];
}

// ---- one module's imports, re-exports and data calls --------------------------------------------

const modules = new Map();
function moduleOf(file, alias) {
  if (modules.has(file)) return modules.get(file);
  const mod = { imports: [], reexports: [], locals: new Set(), barrel: true, sig: { ops: [], calls: [] } };
  modules.set(file, mod);
  let parsed;
  let source;
  try {
    source = readFileSync(file, 'utf8');
    parsed = parseSync(file, source);
  } catch {
    return mod;
  }
  const to = (spec) => (spec ? resolveSpec(spec, file, alias) : undefined);
  for (const imp of parsed.module.staticImports) {
    const target = to(imp.moduleRequest.value);
    const values = imp.entries.filter((e) => !e.isType);
    if (!target || (imp.entries.length && !values.length)) continue;
    const names = values.some((e) => e.importName.kind !== 'Name') || !values.length ? '*' : values.map((e) => e.importName.name);
    mod.imports.push({ target, names });
  }
  for (const exp of parsed.module.staticExports)
    for (const e of exp.entries) {
      if (e.isType) continue;
      if (!e.moduleRequest) {
        mod.locals.add(e.exportName.name ?? 'default');
        continue;
      }
      const target = to(e.moduleRequest.value);
      if (!target) continue;
      if (e.importName.kind === 'AllButDefault') mod.reexports.push({ target, star: true });
      else
        mod.reexports.push({
          target,
          from: e.importName.kind === 'Name' ? e.importName.name : '*',
          as: e.exportName.name,
        });
    }
  for (const d of parsed.module.dynamicImports) {
    const lit = source.slice(d.moduleRequest.start, d.moduleRequest.end);
    const spec = lit?.match(/^['"`]([^'"`]+)['"`]$/)?.[1];
    const target = spec && to(spec);
    if (target) mod.imports.push({ target, names: '*' });
  }
  const code = parsed.program.body.filter(
    (s) =>
      !(s.type === 'ImportDeclaration' || s.type === 'ExportAllDeclaration') &&
      !(s.type === 'ExportNamedDeclaration' && (s.source || !s.declaration || /^TS/.test(s.declaration.type))) &&
      !/^TS(Interface|TypeAlias)Declaration$/.test(s.type),
  );
  mod.barrel = code.length === 0;
  const sig = dataSignatureOf(parsed.program);
  mod.sig = { ops: sig.ops, calls: sig.calls.filter((c) => c.includes('.')) };
  return mod;
}

/** The module and name that finally provide `name` through a barrel's re-exports. */
function provider(file, name, alias, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const mod = moduleOf(file, alias);
  if (!mod.barrel || mod.locals.has(name)) return [{ file, names: [name] }];
  const named = mod.reexports.filter((r) => !r.star && r.as === name);
  if (named.length) return named.flatMap((r) => (r.from === '*' ? [{ file: r.target, names: '*' }] : provider(r.target, r.from, alias, seen)));
  return mod.reexports.filter((r) => r.star).flatMap((r) => provider(r.target, name, alias, seen));
}

/** Files a route reaches, following barrels only through the names taken from them. */
function reach(entry, alias) {
  const seen = new Set();
  const stack = [{ file: entry, names: '*' }];
  const visited = new Map(); // barrel file -> names already followed
  while (stack.length) {
    const { file, names } = stack.pop();
    if (TEST.test(file)) continue;
    const mod = moduleOf(file, alias);
    if (mod.barrel && names !== '*') {
      const done = visited.get(file) ?? new Set();
      visited.set(file, done);
      for (const n of names) {
        if (done.has(n)) continue;
        done.add(n);
        stack.push(...provider(file, n, alias));
      }
      continue;
    }
    if (seen.has(file)) continue;
    seen.add(file);
    for (const imp of mod.imports) stack.push({ file: imp.target, names: imp.names });
    for (const r of mod.reexports) stack.push({ file: r.target, names: r.star || r.from === '*' ? '*' : [r.from] });
  }
  return seen;
}

// ---- routes ------------------------------------------------------------------------------------

function routeOf(app, file) {
  const r = rel(file).slice(APPS[app].routes.length).replace(SOURCE, '').replace(/\.native$/, '');
  const segments = r.split('/').filter(Boolean);
  const last = segments.at(-1);
  // A web route file with a folder of the same name (`_app.tsx` beside `_app/`) wraps that folder.
  const layout = last === '_layout' || last === '__root' || (app === 'web' && existsSync(file.replace(SOURCE, '')));
  return { route: `/${segments.filter((s) => s !== 'index' && s !== '_layout' && s !== '__root').join('/')}`, layout };
}

function build() {
  const routes = {};
  for (const [app, { routes: dir, alias }] of Object.entries(APPS)) {
    const files = walkDir(join(ROOT, dir)).filter((f) => !/\/\+/.test(rel(f)) && !/\.gen\./.test(f));
    for (const file of files) {
      const { route, layout } = routeOf(app, file);
      const ops = new Set();
      const legacy = new Set();
      const reached = reach(file, alias);
      for (const f of reached) {
        const { sig } = moduleOf(f, alias);
        for (const o of sig.ops) ops.add(o);
        for (const c of sig.calls) if (/^[a-z][A-Za-z]*API\./.test(c)) legacy.add(c);
      }
      const pick = (re) => [...ops].filter((o) => re.test(o)).sort();
      routes[`${app} ${rel(file)}`] = {
        app,
        route,
        ...(layout ? { layout: true } : {}),
        files: reached.size,
        capabilities: pick(/^cap:/).map((o) => o.slice(4)),
        legacy: [...pick(/^orpc:/), ...[...legacy].sort()],
        tables: pick(/^[a-z_0-9]+\.[a-z]+$/),
        rpcs: pick(/^rpc:/).map((o) => o.slice(4)),
      };
    }
  }
  return { note: 'Generated by scripts/screen-calls.mjs. Do not edit; run `node scripts/screen-calls.mjs`.', routes };
}

const text = `${JSON.stringify(build(), null, 1)}\n`;
if (process.argv.includes('--check')) {
  const cur = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (cur !== text) {
    console.error('screen-calls: ontology/links/screen-calls.json is out of date; run `node scripts/screen-calls.mjs`.');
    process.exit(1);
  }
  console.log('screen-calls: up to date');
} else {
  writeFileSync(OUT, text);
  console.log(`screen-calls: wrote ${rel(OUT)}`);
}
