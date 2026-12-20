export function canonical(value){if(Array.isArray(value))return '['+value.map(v=>canonical(v)??'null').join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).filter(k=>value[k]!==undefined&&typeof value[k]!=='function').sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value);}

// Stream the same UTF-8 tokens as canonical() for state documents. Only one
// record is encoded at a time, including when verifying a pre-existing V1 file.
export function updateStateDigest(hash, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return hash.update(canonical(data));
  hash.update('{');
  let first = true;
  for (const key of Object.keys(data).sort()) {
    const value = data[key];
    if (value === undefined || typeof value === 'function') continue;
    if (!first) hash.update(',');
    first = false;
    hash.update(JSON.stringify(key)).update(':');
    if (!Array.isArray(value)) {
      hash.update(String(canonical(value)));
      continue;
    }
    hash.update('[');
    for (let i = 0; i < value.length; i++) {
      if (i) hash.update(',');
      if (i in value) hash.update(canonical(value[i]) ?? 'null');
    }
    hash.update(']');
  }
  return hash.update('}');
}
