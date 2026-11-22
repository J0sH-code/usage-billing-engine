/**
 * Deterministic JSON serialization: object keys sorted recursively, no
 * insignificant whitespace, integers emitted unquoted.
 *
 * Used for two contracts:
 *   - MET-010: the request hash ignores client key order and whitespace.
 *   - MET-003: a stored response is re-emitted byte-for-byte, so live and
 *     replayed bodies are serialized through the same function.
 */

function stableStringify(value) {
  if (value === null) return 'null';

  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }

  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    const entries = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${entries.join(',')}}`;
  }

  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new TypeError('Cannot serialize a non-finite number');
  }

  return JSON.stringify(value);
}

module.exports = { stableStringify };
