import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { auditPortalUi } from '../lib/portal-copy-audit.mjs';

const A11Y_GATE_ENTRY = process.env.A11Y_GATE_ENTRY || 'C:/projects/packages/a11y-gate/dist/index.js';
const HAS_A11Y_GATE = existsSync(A11Y_GATE_ENTRY);

function extractVars(css, selector) {
  const re = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([\\s\\S]*?)\\}`);
  const match = css.match(re);
  assert.ok(match, `Missing ${selector} block in theme.css`);
  const vars = {};
  for (const m of match[1].matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) {
    vars[m[1]] = m[2];
  }
  return vars;
}

describe('portal @intuitui-labs/a11y-gate compliance', { skip: !HAS_A11Y_GATE }, async () => {
  const gate = HAS_A11Y_GATE ? await import(pathToFileURL(A11Y_GATE_ENTRY).href) : null;
  const themeCss = readFileSync(path.join(process.cwd(), 'tooling/portal/ui/styles/theme.css'), 'utf8');

  it('passes APCA |Lc| >= 60 across all foreground tokens in dark and light themes', () => {
    for (const selector of [':root[data-theme="dark"]', ':root[data-theme="light"]']) {
      const v = extractVars(themeCss, selector);
      for (const fgKey of ['--text', '--text-secondary', '--text-muted', '--accent', '--success', '--warning', '--danger']) {
        const fg = v[fgKey];
        assert.ok(fg, `Missing ${fgKey} in ${selector}`);
        const lcBg = Math.abs(gate.calculateApca(fg, v['--bg']));
        const lcSurf = Math.abs(gate.calculateApca(fg, v['--surface']));
        assert.ok(lcBg >= 60, `${selector} ${fgKey} (${fg}) on --bg (${v['--bg']}) APCA |Lc|=${lcBg.toFixed(1)} < 60`);
        assert.ok(lcSurf >= 60, `${selector} ${fgKey} (${fg}) on --surface (${v['--surface']}) APCA |Lc|=${lcSurf.toFixed(1)} < 60`);
      }
    }
  });

  it('passes Swiss-Silk doctrine with editorial fonts, modular 1.25 scale, and hairline separation', () => {
    const result = gate.auditSwissSilkDoctrine({
      name: 'Sovereign Portal Upgrade Cockpit',
      viewportWidthPx: 1280,
      typography: {
        fontFamilies: ['Newsreader', 'Outfit'],
        monoUsage: 'code-only',
        inputFontSizesPx: [16],
        fontSizesPx: [16, 20, 25, 31],
        viewportWidthPx: 1280,
      },
      visualNoise: {
        backgroundStyles: ['solid'],
        hasCrosshairs: false,
        stackedHeadersCount: 1,
        spacingsPx: [4, 8, 12, 16, 24, 32],
      },
      surface: {
        containerBorderRadiusPx: 0,
        isElevatedSurface: false,
        borderAlpha: 0.14,
        transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
      ergonomics: {
        viewportWidthPx: 1280,
        primaryActionDock: 'top-nav',
        minTouchTargetPx: 44,
        readingMeasureCh: 62,
        isSingleColumnFlow: false,
      },
    });
    assert.equal(result.isCompliant, true, `Swiss-Silk violations: ${result.violations?.join('; ')}`);
    assert.equal(result.score, 100);
  });

  it('passes upstream optical letter-spacing (tracking) & leading checks at Gold conformance', () => {
    const specs = [
      { id: 'secondary (14px)', fontSizePx: 14, lineHeightPx: 14 * 1.62, letterSpacingEm: 0.02, role: 'caption' },
      { id: 'body (16px)', fontSizePx: 16, lineHeightPx: 16 * 1.55, letterSpacingEm: 0, role: 'body' },
      { id: 'heading (20px)', fontSizePx: 20, lineHeightPx: 20 * 1.25, letterSpacingEm: -0.01, role: 'headline' },
      { id: 'title (31.25px)', fontSizePx: 31.25, lineHeightPx: 31.25 * 1.15, letterSpacingEm: -0.02, role: 'display' },
    ];
    for (const spec of specs) {
      const res = gate.auditProportionalSpacing(spec);
      assert.equal(res.isHardBaselineFailure, false, `${spec.id} baseline failure: ${res.hardBaselineViolations.join('; ')}`);
      assert.equal(res.level, 'Gold', `${spec.id} got ${res.level} (${res.score}): ${res.advisories.join('; ')}`);
    }
  });

  it('bans eyeballs everywhere and enforces eyebrow, clutter, and duplicate-phrasing ratchets', () => {
    const report = auditPortalUi(process.cwd());

    // Hard bans: zero literal eyeball icons anywhere; zero uppercase eyebrows in shared CSS / index.html
    assert.equal(report.totals.eyeballs + report.cssEyeballs + report.indexEyeballs, 0, 'Eyeball icon detected in Portal UI (banned)');
    assert.equal(report.cssEyebrows, 0, 'Uppercase eyebrow rule found in tooling/portal/ui/styles/');
    assert.equal(report.indexEyebrows, 0, 'Uppercase eyebrow rule found in tooling/portal/ui/index.html');

    // View-level clutter ratchets (noise may only go down)
    const RATCHET = {
      tinyFonts: 0,
      inlineBoxes: 24,
      tagPills: 0,
      emojis: 45,
      eyebrows: 11,
      heroBanners: 6,
    };
    for (const [k, max] of Object.entries(RATCHET)) {
      assert.ok(report.totals[k] <= max, `Clutter regressed: ${k}=${report.totals[k]} > ratchet ${max}`);
    }

    // Duplicate-phrasing ratchets (may only go down)
    assert.ok(report.perViewDuplicateCount <= 2, `Per-view duplicate phrases regressed: ${report.perViewDuplicateCount} > 2`);
    assert.ok(report.crossViewDuplicateCount <= 1, `Cross-view duplicate phrases regressed: ${report.crossViewDuplicateCount} > 1`);
    assert.ok(report.repeatedNgramCount <= 3, `Repeated 3-word phrases regressed: ${report.repeatedNgramCount} > 3`);

    // Strict zero-noise invariant on healed editorial views
    for (const cleanView of ['upgradeCockpit.js', 'walkthroughView.js', 'driftView.js']) {
      const f = report.perFile[cleanView];
      assert.equal(f.tinyFonts, 0, `${cleanView} tinyFonts`);
      assert.equal(f.inlineBoxes, 0, `${cleanView} inlineBoxes`);
      assert.equal(f.eyeballs, 0, `${cleanView} eyeballs`);
      assert.equal(f.eyebrows, 0, `${cleanView} eyebrows`);
      assert.equal(f.heroBanners, 0, `${cleanView} heroBanners`);
      assert.equal(f.emojis, 0, `${cleanView} emojis`);
    }
  });

  it('enforces full 8-role type-system alignment (zero non-token typography declarations)', () => {
    const uiRoot = path.join(process.cwd(), 'tooling/portal/ui');
    const drift = [];
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const fp = path.join(dir, e.name);
        if (e.isDirectory()) walk(fp);
        else if (/\.(css|html|js)$/.test(e.name)) {
          const rel = path.relative(uiRoot, fp).replace(/\\/g, '/');
          // theme.css defines the tokens; typeLab.js renders controls/samples for them
          if (rel === 'styles/theme.css' || rel === 'components/typeLab.js') continue;
          const lines = readFileSync(fp, 'utf8').split(/\r?\n/);
          lines.forEach((line, idx) => {
            const matches = line.match(/(font-family|font-size|font-weight|line-height|letter-spacing|word-spacing)\s*:\s*[^;"'<>}]+/gi);
            if (!matches) return;
            for (const m of matches) {
              const val = m.slice(m.indexOf(':') + 1).trim();
              if (!val.startsWith('var(--') && val !== 'inherit' && val !== 'initial') {
                drift.push(`${rel}:${idx + 1} -> ${m.trim()}`);
              }
            }
          });
        }
      }
    };
    walk(uiRoot);
    assert.deepEqual(drift, [], `Unaligned typography declarations found:\n${drift.join('\n')}`);
  });
});
