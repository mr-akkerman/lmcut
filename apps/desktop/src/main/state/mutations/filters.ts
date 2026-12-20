// A project's own filters (ADR 0174): create, revise and delete
// `project.filters[<id>]`, which layers use as effect kind `custom.<id>`.
// The definition is checked by the caller (`main/filters/filterDefinition.ts`)
// and its source by the compiler before a recipe runs.
import { CUSTOM_KIND_PREFIX } from '../../../shared/filters/contract'
import { eachLayer, type CustomFilter, type Project, type Uuid } from '../model'

/** Where a filter is in use: the effects on layers and the looks whose
 *  templates name it. */
export interface FilterUses { effects: Array<{ layer: Uuid; effect: Uuid }>; looks: string[] }

export function filterUses(p: Project, id: string): FilterUses {
  const kind = CUSTOM_KIND_PREFIX + id
  const effects: FilterUses['effects'] = []
  for (const { layer } of eachLayer(p)) for (const e of layer.effects) if (e.kind === kind) effects.push({ layer: layer.id, effect: e.id })
  const looks = Object.entries(p.looks).filter(([, l]) => l.effects.some((t) => t.kind === kind)).map(([lid]) => lid)
  return { effects, looks }
}

export function applyCreateFilter(d: Project, id: string, filter: Omit<CustomFilter, 'revision'>): void {
  d.filters[id] = { ...filter, revision: 1 }
}

/** A new revision: the fields given replace the stored ones. */
export function applyUpdateFilter(d: Project, id: string, patch: Partial<Omit<CustomFilter, 'revision'>>): number {
  const cur = d.filters[id]!
  const next: CustomFilter = { ...cur, ...patch, revision: cur.revision + 1 }
  d.filters[id] = next
  return next.revision
}

/** Removes the filter, and with `cascade` every effect and look template that
 *  uses it (the layers and looks stay). */
export function applyDeleteFilter(d: Project, id: string, cascade: boolean): void {
  if (cascade) {
    const kind = CUSTOM_KIND_PREFIX + id
    for (const { layer } of eachLayer(d)) layer.effects = layer.effects.filter((e) => e.kind !== kind)
    for (const look of Object.values(d.looks)) look.effects = look.effects.filter((t) => t.kind !== kind)
  }
  delete d.filters[id]
}
