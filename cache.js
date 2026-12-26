// RTT allows about 100 requests an hour, so visitors looking at the same
// station share one answer, and simultaneous requests share one lookup.
const createCache = (maxAgeMs) => {
  const entries = new Map();

  return (key, load) => {
    const now = Date.now();
    for (const [name, { expires }] of entries) {
      if (expires <= now) entries.delete(name);
    }
    const saved = entries.get(key);
    if (saved) return saved.value;

    const value = load();
    entries.set(key, { value, expires: now + maxAgeMs });
    // Failures are not kept, so the next request tries again.
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  };
};

module.exports = { createCache };
