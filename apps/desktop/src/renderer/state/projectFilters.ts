// The open project's filters (`ProjectSummary.filters`) for code that must not
// import a store: the keyframe channels read a `custom.<id>` effect's params
// from here. `projectStore.apply` keeps it current.
import type { FilterView } from "../../shared/filters/contract";

let current: Readonly<Record<string, FilterView>> | undefined;

export function setProjectFilters(filters: Readonly<Record<string, FilterView>> | undefined): void {
  current = filters;
}

export function projectFilters(): Readonly<Record<string, FilterView>> | undefined {
  return current;
}
