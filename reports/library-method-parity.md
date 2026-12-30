# AST Method-by-Method Parity Report

- **Old:** `packages/core/src/api/library.ts` (20 symbols)
- **New:** `apps/sanctuary-api/src/library/library.ts` (8 symbols)
- **Exact parity:** 0% (0/20)
- **Total parity (incl. renamed):** 40%

| Status | Score | Old Symbol | New Symbol |
| :--- | ---: | :--- | :--- |
| `LIKELY_RENAMED` | 0.83 | `libraryAPI.fetchLibraryCounts` (L13) | `getLibraryCounts` (L342) |
| `LIKELY_RENAMED` | 1 | `libraryAPI.fetchSovereignResources` (L20) | `listLibraryResources` (L115) |
| `LIKELY_RENAMED` | 1 | `libraryAPI.identifyResource` (L65) | `getLibraryResource` (L160) |
| `MISSING` | 0 | `libraryAPI.searchLibrary` (L71) | — |
| `LIKELY_RENAMED` | 1 | `libraryAPI.fetchBookmarkedResources` (L81) | `listBookmarkedResources` (L308) |
| `MISSING` | 0 | `libraryAPI.createResource` (L93) | — |
| `MISSING` | 0 | `libraryAPI.createCollection` (L111) | — |
| `MISSING` | 0 | `libraryAPI.updateResource` (L123) | — |
| `MISSING` | 0 | `libraryAPI.deleteResource` (L130) | — |
| `MISSING` | 0 | `libraryAPI.verifyResource` (L134) | — |
| `MISSING` | 0 | `libraryAPI.reportBrokenLink` (L138) | — |
| `MISSING` | 0 | `libraryAPI.addToCollection` (L152) | — |
| `MISSING` | 0 | `libraryAPI.removeFromCollection` (L159) | — |
| `LIKELY_RENAMED` | 1 | `libraryAPI.updateCollection` (L165) | `forkLibraryCollection` (L360) |
| `MISSING` | 0 | `libraryAPI.deleteCollection` (L169) | — |
| `MISSING` | 0 | `libraryAPI.forkCollection` (L173) | — |
| `LIKELY_RENAMED` | 0.75 | `libraryAPI.recordEngagement` (L180) | `engageLibraryResource` (L176) |
| `LIKELY_RENAMED` | 1 | `libraryAPI.fetchSovereignCollections` (L199) | `listLibraryCollections` (L245) |
| `LIKELY_RENAMED` | 1 | `libraryAPI.identifyCollection` (L216) | `getLibraryCollection` (L278) |
| `MISSING` | 0 | `libraryAPI.fetchMapTopology` (L223) | — |
