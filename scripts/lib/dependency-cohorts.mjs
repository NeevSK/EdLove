/**
 * dependency-cohorts.mjs
 *
 * Compatibility facade backed by the Plane 1 Dependency Ontology
 * (docs/architecture/ontology/instances/deps-map.yaml -> generated/deps-map.json).
 * Zero duplicate cohort or waiver tables live here.
 */

import {
  getCohortsRecord,
  getCohortLookup as getOntologyCohortLookup,
  getWaiversRecord,
  getWaiver as getOntologyWaiver,
} from './ontology-deps.mjs';

export const DEPENDENCY_COHORTS = getCohortsRecord();

/** Flattened lookup map: pkgName -> { cohortId, cohortName, governance, guidance, canonical } */
export function getCohortLookup() {
  return getOntologyCohortLookup();
}

export const DEPENDENCY_WAIVERS = getWaiversRecord();

/** Get structured waiver information for a package */
export function getWaiver(pkgName) {
  return getOntologyWaiver(pkgName);
}
