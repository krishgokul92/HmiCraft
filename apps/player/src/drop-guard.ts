/**
 * Files, pictures and links that are dropped where nothing takes them. A browser opens them in
 * place of the page: the editor, or the prototype in Play, would be gone. What takes a drop calls
 * `preventDefault` before the event gets to the window; a text field takes text by itself.
 */
export function ignoreDrops(page: Window): void {
  const ignore = (e: DragEvent) => {
    if (e.defaultPrevented || e.dataTransfer === null) return;
    const field = (e.target as Element | null)?.closest?.('input, textarea, [contenteditable]');
    if (field && !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'none';
  };
  page.addEventListener('dragover', ignore);
  page.addEventListener('drop', ignore);
}
