/**
 * Site-level configuration.
 *
 * Pyodide is pinned so a future CDN release cannot silently change behaviour.
 * For a mainland-China mirror, replace PYODIDE_INDEX_URL with another
 * Pyodide 0.28.0 distribution directory (it must end with a slash).
 */
export const CONFIG = Object.freeze({
  PYODIDE_INDEX_URL: "https://cdn.jsdelivr.net/pyodide/v0.28.0/full/",
  INIT_TIMEOUT_MS: 300_000,
  PACKAGE_TIMEOUT_MS: 300_000,
  EXEC_TIMEOUT_MS: 12_000,
  STORAGE_KEY: "mech-python-lab.v1",
  OUTPUT_LIMIT: 20_000,
});
