// Files dragged in from the OS import only on the media pool (the preload's
// drop listener). Showing the pool as soon as such a drag enters the window
// puts that target on screen, so the user need not open it first.

const MODAL_DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]'

const carriesFiles = (e: DragEvent): boolean =>
  !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')

/** Call `reveal` once per OS file drag that enters `target`, unless a dialog
 *  is open. Returns the unsubscribe. Drags between the app's own elements
 *  carry no `Files` type and are ignored. */
export function watchFileDragReveal(reveal: () => void, target: Window = window): () => void {
  let revealed = false
  const onEnter = (e: DragEvent) => {
    if (revealed || !carriesFiles(e)) return
    if (target.document.querySelector(MODAL_DIALOG_SELECTOR)) return
    revealed = true
    reveal()
  }
  // The drag ends on a drop, a cancel, or when it leaves the window
  // (`relatedTarget` is null only then).
  const reset = () => { revealed = false }
  const onLeave = (e: DragEvent) => { if (e.relatedTarget === null) reset() }
  target.addEventListener('dragenter', onEnter, true)
  target.addEventListener('dragleave', onLeave, true)
  target.addEventListener('drop', reset, true)
  target.addEventListener('dragend', reset, true)
  return () => {
    target.removeEventListener('dragenter', onEnter, true)
    target.removeEventListener('dragleave', onLeave, true)
    target.removeEventListener('drop', reset, true)
    target.removeEventListener('dragend', reset, true)
  }
}
