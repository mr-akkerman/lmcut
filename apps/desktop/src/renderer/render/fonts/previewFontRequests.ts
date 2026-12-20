// Which library families the preview still has to ask for. Every edit makes a
// project snapshot, so the families already asked for are remembered by their
// catalog name, and a family whose load failed waits before it is asked again
// (a missing build asset would otherwise be refetched on every edit). A failure
// holds back only its own families.

import { familyLeaves, libraryFamily } from "../../../shared/fontLibrary";

export class PreviewFontRequests {
  private asked = new Set<string>();
  private retryAt = new Map<string, number>();
  private shadowKey = "";

  constructor(private readonly retryMs: number, private readonly now: () => number = Date.now) {}

  /// The library families `values` (Text `font.family` chains) name that are
  /// not yet asked for, not shadowed by a project font (`pooled`, lower case)
  /// and not waiting out a failure; marks them asked. A change in which
  /// families the project's fonts shadow forgets everything, so a library face
  /// a removed project font hid is asked for again at once.
  take(values: Iterable<string>, pooled: ReadonlySet<string>): string[] {
    const key = [...pooled].sort().join("\u0000");
    if (key !== this.shadowKey) {
      this.shadowKey = key;
      this.asked.clear();
      this.retryAt.clear();
    }
    const now = this.now();
    const fresh: string[] = [];
    for (const value of values) {
      for (const leaf of familyLeaves(value)) {
        const family = libraryFamily(leaf)?.family;
        if (!family || pooled.has(family.toLowerCase()) || this.asked.has(family)) continue;
        if ((this.retryAt.get(family) ?? 0) > now) continue;
        this.asked.add(family);
        fresh.push(family);
      }
    }
    return fresh;
  }

  /// `families` failed to load: a later `take` asks for them again once the
  /// wait is over.
  failed(families: readonly string[]): void {
    const at = this.now() + this.retryMs;
    for (const family of families) {
      this.asked.delete(family);
      this.retryAt.set(family, at);
    }
  }
}
