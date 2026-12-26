/** Runs `measure` when one of `elements` changes its size, and once at first. A page kept for the way back is off the document, where
 *  everything measures zero (`KeptPage.tsx`): it stays as it was measured last. Returns the end of it. */
export function watchSize(elements: readonly Element[], measure: () => void): () => void {
  const observer = new ResizeObserver(() => {
    if (elements.some((element) => element.isConnected)) measure();
  });
  for (const element of elements) observer.observe(element);
  return () => observer.disconnect();
}
