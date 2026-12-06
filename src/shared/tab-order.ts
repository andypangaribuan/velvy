export interface OrderedSidebarSlot {
  tabId: string | null;
  isAwake: boolean;
}

/**
 * Finds the closest opened (awake) tab in a Space's visual top-to-bottom sidebar order
 * relative to the tab being closed or put to sleep.
 *
 * - Considers opened tabs both above (top) and below (bottom) by visual slot distance.
 * - On an exact distance tie, prefers the tab on top (smaller index).
 */
export function findClosestOpenedTabId(
  slots: OrderedSidebarSlot[],
  closingTabId: string,
  excludeTabId?: string | null
): string | null {
  const closingIdx = slots.findIndex((s) => s.tabId === closingTabId);

  let bestTabId: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i];
    if (!slot.tabId || !slot.isAwake) continue;
    if (slot.tabId === closingTabId || slot.tabId === excludeTabId) continue;

    if (closingIdx === -1) {
      return slot.tabId;
    }

    const dist = Math.abs(i - closingIdx);
    // Strict `<` ensures that when top and bottom candidates have the same distance,
    // the earlier index (top) wins the tie.
    if (dist < bestDistance) {
      bestDistance = dist;
      bestTabId = slot.tabId;
    }
  }

  return bestTabId;
}
