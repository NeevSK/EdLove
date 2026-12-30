# AST Method-by-Method Parity Report

- **Old:** `packages/core/src/api/library.ts` (20 symbols)
- **New:** `apps/sanctuary-api/src/library/library.ts` (5 symbols)
- **Exact parity:** 0% (0/20)
- **Total parity (incl. renamed):** 25%

| Status | Score | Old Symbol | New Symbol |
| :--- | ---: | :--- | :--- |
| `MISSING` | 0 | `libraryAPI.fetchLibraryCounts` (L13) | — |
| `LIKELY_RENAMED` | 1 | `libraryAPI.fetchSovereignResources` (L20) | `listLibraryResources` (L111) |
| `LIKELY_RENAMED` | 1 | `libraryAPI.identifyResource` (L65) | `getLibraryResource` (L156) |
| `MISSING` | 0 | `libraryAPI.searchLibrary` (L71) | — |
| `MISSING` | 0 | `libraryAPI.fetchBookmarkedResources` (L81) | — |
| `MISSING` | 0 | `libraryAPI.createResource` (L93) | — |
| `MISSING` | 0 | `libraryAPI.createCollection` (L111) | — |
| `MISSING` | 0 | `libraryAPI.updateResource` (L123) | — |
| `MISSING` | 0 | `libraryAPI.deleteResource` (L130) | — |
| `MISSING` | 0 | `libraryAPI.verifyResource` (L134) | — |
| `MISSING` | 0 | `libraryAPI.reportBrokenLink` (L138) | — |
| `MISSING` | 0 | `libraryAPI.addToCollection` (L152) | — |
| `MISSING` | 0 | `libraryAPI.removeFromCollection` (L159) | — |
| `MISSING` | 0 | `libraryAPI.updateCollection` (L165) | — |
| `MISSING` | 0 | `libraryAPI.deleteCollection` (L169) | — |
| `MISSING` | 0 | `libraryAPI.forkCollection` (L173) | — |
| `LIKELY_RENAMED` | 0.75 | `libraryAPI.recordEngagement` (L180) | `engageLibraryResource` (L172) |
| `LIKELY_RENAMED` | 1 | `libraryAPI.fetchSovereignCollections` (L199) | `listLibraryCollections` (L200) |
| `LIKELY_RENAMED` | 1 | `libraryAPI.identifyCollection` (L216) | `getLibraryCollection` (L233) |
| `MISSING` | 0 | `libraryAPI.fetchMapTopology` (L223) | — |
