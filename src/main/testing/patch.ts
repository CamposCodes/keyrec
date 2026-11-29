// Replacing a function on an object that someone else owns (`shell.openExternal`, `fs.statfs`) and
// putting it back afterwards. Every seam that patches goes through here, so a seam that is disposed
// leaves no trace and a unit test can check that.

export class Patches {
  private readonly restorers: (() => void)[] = []

  /**
   * Sets `target[key]` to `value` and remembers how to undo it. The original is handed back, so the
   * replacement can call it (a recorder that still does the real thing).
   */
  replace<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): T[K] {
    const owned = Object.prototype.hasOwnProperty.call(target, key)
    const original = target[key]
    target[key] = value
    this.restorers.push(() => {
      if (owned) target[key] = original
      else Reflect.deleteProperty(target, key)
    })
    return original
  }

  /** Undoes every replacement, the last one first. Safe to call twice. */
  restoreAll(): void {
    while (this.restorers.length > 0) this.restorers.pop()?.()
  }

  get count(): number {
    return this.restorers.length
  }
}
