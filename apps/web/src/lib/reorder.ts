/**
 * Pure list-reordering helper used by drag-and-drop and keyboard reordering
 * in collections. Returns a new array with the item at `fromIndex` moved to
 * `toIndex`, or the original array reference when indices are invalid or equal.
 */
export function reorderArray<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) return [...items];
  next.splice(toIndex, 0, moved);
  return next;
}
