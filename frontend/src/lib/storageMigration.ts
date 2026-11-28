const LEGACY_PREFIX = 'university-os:'
const CURRENT_PREFIX = 'lifeos:'

/**
 * One-time migration for localStorage keys saved before the LifeOS rename.
 * Copies each legacy key to its `lifeos:` equivalent if not already present,
 * then removes the old key. Safe to call on every startup; never throws.
 */
export function migrateLegacyStorage(): void {
  try {
    const legacyKeys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key !== null && key.startsWith(LEGACY_PREFIX)) {
        legacyKeys.push(key)
      }
    }

    for (const oldKey of legacyKeys) {
      const newKey = CURRENT_PREFIX + oldKey.slice(LEGACY_PREFIX.length)
      try {
        if (localStorage.getItem(newKey) === null) {
          const value = localStorage.getItem(oldKey)
          if (value !== null) {
            localStorage.setItem(newKey, value)
          }
        }
        localStorage.removeItem(oldKey)
      } catch {
        // Leave the old key intact if copying fails (e.g. storage quota exceeded).
      }
    }
  } catch {
    // localStorage may be unavailable or blocked (e.g. private browsing).
  }
}
