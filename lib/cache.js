'use strict';

// Tiny in-memory TTL cache with a size cap (oldest entries evicted first).
// Also de-duplicates concurrent requests for the same key.

class Cache {
  constructor({ ttl, max = 500 }) {
    this.ttl = ttl;
    this.max = max;
    this.map = new Map();
    this.pending = new Map();
  }

  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key, value, ttl = this.ttl) {
    this.map.delete(key);
    this.map.set(key, { value, expires: Date.now() + ttl });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }

  async wrap(key, fn, ttl) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    if (this.pending.has(key)) return this.pending.get(key);
    const p = (async () => {
      try {
        const value = await fn();
        this.set(key, value, ttl);
        return value;
      } finally {
        this.pending.delete(key);
      }
    })();
    this.pending.set(key, p);
    return p;
  }
}

module.exports = { Cache };
