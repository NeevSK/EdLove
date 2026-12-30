import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareMethods, withTs7Session } from '../ast-parity.mjs';

describe('ast-parity (TypeScript 7.1 native API, zero regex)', () => {
  it('extracts exported functions, arrow functions, class methods, and object-literal procedures', () => {
    const code = `
      function internalHelper() { return 1; }
      export async function listResources(db: unknown, limit: number): Promise<string[]> { return []; }
      export const engageResource = async (id: string) => true;
      export class LibraryStore {
        getById(id: string) { return id; }
      }
      export const libraryContract = {
        resources: {
          list: oc.input().output(),
          get: oc.input().output(),
        },
      };
    `;
    withTs7Session((session) => {
      const exported = session.extract(code, 'sample.ts');
      const names = exported.map((m) => m.name);
      assert.ok(!names.includes('internalHelper'));
      assert.ok(names.includes('listResources'));
      assert.ok(names.includes('engageResource'));
      assert.ok(names.includes('LibraryStore.getById'));
      assert.ok(names.includes('libraryContract.resources.list'));
      assert.ok(names.includes('libraryContract.resources.get'));

      const withInternal = session.extract(code, 'sample.ts', { includeInternal: true });
      assert.ok(withInternal.some((m) => m.name === 'internalHelper'));
    });
  });

  it('rejects cross-verb false renames (create != engage, create != read) and matches true renames', () => {
    const oldCode = `
      export function fetchSovereignResources(input: unknown) {}
      export function identifyResource(id: string) {}
      export function createResource(input: unknown) {}
      export function recordEngagement(input: unknown) {}
      export function createCollection(input: unknown) {}
      export function fetchSovereignCollections(input: unknown) {}
    `;
    const newCode = `
      export function listLibraryResources(db: unknown, id: string, input: unknown) {}
      export function getLibraryResource(db: unknown, id: string, input: unknown) {}
      export function engageLibraryResource(db: unknown, id: string, input: unknown) {}
      export function listLibraryCollections(db: unknown, id: string, input: unknown) {}
      export function getLibraryCollection(db: unknown, id: string, input: unknown) {}
    `;
    withTs7Session((session) => {
      const result = compareMethods(
        session.extract(oldCode, 'old.ts'),
        session.extract(newCode, 'new.ts'),
      );
      const byOld = new Map(result.rows.filter((r) => r.old).map((r) => [r.old.name, r]));

      assert.equal(byOld.get('fetchSovereignResources')?.new?.name, 'listLibraryResources');
      assert.equal(byOld.get('identifyResource')?.new?.name, 'getLibraryResource');
      assert.equal(byOld.get('fetchSovereignCollections')?.new?.name, 'listLibraryCollections');
      assert.equal(byOld.get('recordEngagement')?.new?.name, 'engageLibraryResource');
      assert.equal(byOld.get('createResource')?.status, 'MISSING');
      assert.equal(byOld.get('createCollection')?.status, 'MISSING');
      assert.equal(result.rows.find((r) => r.new?.name === 'getLibraryCollection')?.status, 'NEW');
    });
  });
});
