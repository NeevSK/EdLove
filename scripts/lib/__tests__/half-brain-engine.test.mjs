import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyFileStatus,
  detectStubMarkers,
  extractFingerprint,
  extractRouteKey,
  extractFunctionUnits,
  findFunctionOverlaps,
  findHalfBrainClusters,
  findHistoryRegressions,
  propagateDataCalls,
  getStem,
  jaccard,
  tokenizeIdentifier,
} from '../half-brain-engine.mjs';

describe('half-brain-engine', () => {
  it('strips platform and css module suffixes in getStem', () => {
    assert.equal(getStem('apps/gurudevi-web/app/(sanctuary)/components/QuickAccessRail.tsx'), 'QuickAccessRail');
    assert.equal(getStem('apps/gurudevi-web/app/foo.module.css'), 'foo');
    assert.equal(getStem('packages/self/src/FooView.web.tsx'), 'FooView');
  });

  it('tokenizes camelCase, kebab-case, and drops stop words', () => {
    assert.deepEqual(tokenizeIdentifier('useCommunityFeedFloor'), ['community', 'feed']);
    assert.deepEqual(tokenizeIdentifier('workspace-route-tabs'), ['workspace', 'route', 'tabs']);
  });

  it('detects real stubs without flagging HTML placeholder props', () => {
    assert.deepEqual(detectStubMarkers('<input placeholder="Type here" />'), []);
    assert.deepEqual(
      detectStubMarkers('export default function X() { return <UnbuiltPlace title="Community is being rebuilt" />; }'),
      ['unbuilt-place', 'being-rebuilt'],
    );
  });

  it('extracts normalized route keys for mobile and web routes', () => {
    assert.equal(extractRouteKey('apps/gurudevi-mobile/app/(tabs)/community/index.tsx'), 'community');
    assert.equal(extractRouteKey('apps/gurudevi-web/spa/routes/_app/workspace/events.tsx'), 'workspace/events');
    assert.equal(extractRouteKey('packages/core/src/logic/foo.ts'), null);
  });

  it('classifies workbench, stub, live, and branch-only statuses', () => {
    assert.equal(classifyFileStatus('apps/gurudevi-web/app/components/workbench/Foo.tsx', 'export const a = 1;'), 'workbench');
    assert.equal(classifyFileStatus('apps/gurudevi-mobile/app/(tabs)/community/index.tsx', '<UnbuiltPlace />'), 'stub');
    assert.equal(classifyFileStatus('apps/gurudevi-mobile/src/CommunityRoom.tsx', 'export function CommunityRoom() {}', 'compare'), 'branch-only');
    assert.equal(classifyFileStatus('apps/gurudevi-web/app/Foo.tsx', 'export function Foo() {}'), 'live');
  });

  it('detects STUB_VS_BRANCH_IMPL with temporal comparison', () => {
    const stub = extractFingerprint(
      'apps/gurudevi-mobile/app/(tabs)/community/index.tsx',
      `import { UnbuiltPlace } from '@/components/navigation/UnbuiltPlace';
       export default function CommunityPlace() { return <UnbuiltPlace title="Community is being rebuilt" />; }`,
      'head',
    );
    stub.lastDate = '2026-11-06';

    const branchImpl = extractFingerprint(
      'apps/gurudevi-mobile/src/components/rooms/community/CommunityRoom.tsx',
      `import { communityPort } from '@repo/community/port';
       export function CommunityRoom() { return null; }`,
      'compare',
    );
    branchImpl.lastDate = '2026-11-15';

    const clusters = findHalfBrainClusters([stub], { compareFiles: [branchImpl] });
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].kind, 'STUB_VS_BRANCH_IMPL');
    assert.equal(clusters[0].severity, 'high');
    assert.equal(clusters[0].files[0].path, stub.path);
    assert.equal(clusters[0].files[1].path, branchImpl.path);
  });

  it('detects WORKBENCH_SHADOW, DUPLICATE_NAME_ACROSS_ROOTS, and CAPABILITY_OVERLAP', () => {
    const live = extractFingerprint('apps/gurudevi-web/app/(sanctuary)/components/TaskStrip.tsx', 'export function TaskStrip() {}');
    const draft = extractFingerprint('apps/gurudevi-web/app/(sanctuary)/components/workbench/TaskStrip.tsx', 'export function TaskStrip() {}');
    const mobileSelf = extractFingerprint('apps/gurudevi-mobile/src/self/SelfFloor.tsx', 'export function SelfFloor() {}');
    const webSelf = extractFingerprint('apps/gurudevi-web/app/self/SelfFloor.tsx', 'export function SelfFloor() {}');

    const adapterA = extractFingerprint(
      'packages/core/src/adapters/a/profileData.ts',
      `import { something } from '@repo/core/logic/ports/profile.port';
       export function loadA(sb) { return sb.from('whispered_moments').select('*'); }`,
    );
    const adapterB = extractFingerprint(
      'packages/core/src/adapters/b/momentsFeed.ts',
      `import { something } from '@repo/core/logic/ports/profile.port';
       export function loadB(sb) { return sb.from('whispered_moments').select('id'); }`,
    );

    const clusters = findHalfBrainClusters([live, draft, mobileSelf, webSelf, adapterA, adapterB]);
    const kinds = new Set(clusters.map((c) => c.kind));
    assert.ok(kinds.has('WORKBENCH_SHADOW'));
    assert.ok(kinds.has('DUPLICATE_NAME_ACROSS_ROOTS'));
    assert.ok(kinds.has('CAPABILITY_OVERLAP'));
  });

  it('computes Jaccard similarity correctly', () => {
    assert.equal(jaccard(['a', 'b'], ['b', 'c']), 1 / 3);
    assert.equal(jaccard([], ['a']), 0);
  });

  it('classifies deleted history entries as MISSING_FROM_HEAD, STUBBED_IN_HEAD, or MIGRATED_OR_RENAMED', () => {
    const liveNew = extractFingerprint('apps/gurudevi-web/spa/routes/_app/events.tsx', 'export function EventsRoute() {}');
    const stubNow = extractFingerprint('apps/gurudevi-mobile/app/(tabs)/community/index.tsx', '<UnbuiltPlace />');
    const deleted = [
      { path: 'apps/gurudevi-web/app/events/page.tsx', deletedDate: '2026-11-13', deletedSha: 'aaa', deletedSubject: 'migrate', firstDate: '2026-09-10' },
      { path: 'apps/gurudevi-mobile/app/(tabs)/community/old.tsx', deletedDate: '2026-11-06', deletedSha: 'bbb', deletedSubject: 'rebuild', firstDate: '2026-09-10' },
      { path: 'apps/gurudevi-web/app/community/page.tsx', deletedDate: '2026-11-06', deletedSha: 'ccc', deletedSubject: 'drop', firstDate: '2026-09-10' },
      { path: 'apps/gurudevi-web/app/forgotten/OldFeaturePanel.tsx', deletedDate: '2026-11-02', deletedSha: 'ddd', deletedSubject: 'cleanup', firstDate: '2026-09-10' },
    ];
    const { missing, migrated } = findHistoryRegressions(deleted, [liveNew, stubNow]);
    assert.equal(migrated.length, 1);
    assert.equal(migrated[0].path, 'apps/gurudevi-web/app/events/page.tsx');
    assert.ok(missing.some((m) => m.path === 'apps/gurudevi-web/app/community/page.tsx' && m.kind === 'STUBBED_IN_HEAD'));
    assert.ok(missing.some((m) => m.path === 'apps/gurudevi-web/app/forgotten/OldFeaturePanel.tsx' && m.kind === 'MISSING_FROM_HEAD'));
  });

  it('normalizes dynamic route params across Next.js and TanStack Router', () => {
    assert.equal(
      extractRouteKey('apps/gurudevi-web/app/(sanctuary)/community/chat/[groupId]/page.tsx'),
      'community/chat/:param',
    );
    assert.equal(
      extractRouteKey('apps/gurudevi-web/spa/routes/_app/community/chat/$groupId.tsx'),
      'community/chat/:param',
    );
    assert.equal(
      extractRouteKey('apps/gurudevi-web/app/(sanctuary)/library/reader/[bookId]/page.tsx'),
      extractRouteKey('apps/gurudevi-web/spa/routes/_app/library/reader/$bookId.tsx'),
    );
  });

  describe('function-level repeats', async () => {
    const { parseSync } = await import('oxc-parser');
    const parse = (file, source) => parseSync(file, source).program;
    const units = (files) =>
      propagateDataCalls(Object.entries(files).flatMap(([file, src]) => extractFunctionUnits(file, src, parse)));

    it('reads table operations, RPCs, oRPC procedures and v1 capabilities per function', () => {
      const [u] = units({
        'packages/a/src/api.ts': `export const roomsAPI = { async list(me) {
          await supabase.from('classrooms').select('id').eq('teacher_id', me);
          await supabase.rpc('claim_student_profile', { code: 'x' });
          await orpcClient.educational.getTeacherStats({});
          return v1.learning.classrooms.list.queryOptions();
        } };`,
      });
      assert.equal(u.id, 'roomsAPI.list');
      assert.deepEqual(u.ops, [
        'cap:learning.classrooms.list',
        'classrooms.select',
        'orpc:educational.getTeacherStats',
        'rpc:claim_student_profile',
      ]);
    });

    it('reports two differently named functions that do the same data job', () => {
      const found = findFunctionOverlaps(
        units({
          'packages/a/src/x.ts': `export async function getTeacherRooms(me) { return supabase.from('classrooms').select('*').eq('teacher_id', me); }`,
          'packages/b/src/y.ts': `export const lookupAPI = { async myRooms(me) { return supabase.from('classrooms').select('id').eq('teacher_id', me); } };`,
        }),
      );
      assert.equal(found.length, 1);
      assert.equal(found[0].kind, 'FUNCTION_OVERLAP');
      assert.equal(found[0].key, 'getTeacherRooms <-> lookupAPI');
    });

    it('treats a wrapper as delegation, and two API doors onto one function as an alias', () => {
      const found = findFunctionOverlaps(
        units({
          'packages/core/src/api/library.ts': `export const libraryAPI = { async fetchResources(q) { return orpcClient.library.getResources(q); } };`,
          'packages/library/src/api/library.ts': `import { libraryAPI as sanctuaryLibraryAPI } from '@repo/core/api/library';
            export const rawLibraryAPI = { async getResources(q) { return sanctuaryLibraryAPI.fetchResources(q); } };`,
          'packages/admin/src/api.ts': `import { libraryAPI } from '@repo/core/api/library';
            export const shelfService = { async resources(q) { return libraryAPI.fetchResources(q); } };`,
        }),
      );
      assert.deepEqual(found.map((f) => [f.kind, f.key]), [['FUNCTION_ALIAS', 'rawLibraryAPI <-> shelfService']]);
    });

    it('ignores operations most functions reach through a shared helper', () => {
      const files = {};
      for (let i = 0; i < 12; i++) files[`packages/p${i}/src/f.ts`] = `export async function f${i}() { return supabase.from('users').select('id'); }`;
      assert.equal(findFunctionOverlaps(units(files)).length, 0);
    });
  });
});
