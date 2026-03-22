/**
 * Safely extract a numeric value, returning defaultVal if missing/invalid.
 */
export function safeNumber(value, defaultVal = null) {
  if (value === undefined || value === null) return defaultVal;
  const num = Number(value);
  return Number.isFinite(num) ? num : defaultVal;
}

/**
 * Safely extract a string value.
 */
export function safeString(value, defaultVal = '') {
  if (value === undefined || value === null) return defaultVal;
  return String(value);
}

/**
 * Check if any source data contains _mock flag.
 */
export function detectMock(...sources) {
  return sources.some((s) => s?._mock === true);
}

/**
 * Build a sources_status map from multiple fetched results.
 */
export function buildSourcesStatus(results) {
  const status = {};
  for (const [name, result] of Object.entries(results)) {
    status[name] = result.error ? 'error' : 'ok';
  }
  return status;
}
