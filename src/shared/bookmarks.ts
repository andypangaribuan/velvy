import type { BookmarkEntry, BookmarkFolderEntry, BookmarkNode } from './types';

export const MAX_BOOKMARK_FOLDER_DEPTH = 12;

export function isBookmarkFolder(node: BookmarkNode | null | undefined): node is BookmarkFolderEntry {
  return Boolean(node && node.type === 'folder' && Array.isArray((node as BookmarkFolderEntry).children));
}

export function isBookmarkLeaf(node: BookmarkNode | null | undefined): node is BookmarkEntry {
  return Boolean(node && !isBookmarkFolder(node) && typeof (node as BookmarkEntry).url === 'string');
}

export interface BookmarkNodeLocation {
  node: BookmarkNode;
  parentId: string | null;
  list: BookmarkNode[];
  index: number;
  depth: number;
}

export function findBookmarkNodeById(
  nodes: BookmarkNode[],
  id: string,
  parentId: string | null = null,
  depth = 0
): BookmarkNodeLocation | null {
  if (!id || depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return null;
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node.id === id) {
      return { node, parentId, list: nodes, index: i, depth };
    }
    if (isBookmarkFolder(node)) {
      const found = findBookmarkNodeById(node.children, id, node.id, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function findBookmarkByUrl(
  nodes: BookmarkNode[],
  url: string,
  depth = 0
): BookmarkEntry | undefined {
  if (!url || depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return undefined;
  for (const node of nodes) {
    if (isBookmarkFolder(node)) {
      const found = findBookmarkByUrl(node.children, url, depth + 1);
      if (found) return found;
    } else if (isBookmarkLeaf(node) && node.url === url) {
      return node;
    }
  }
  return undefined;
}

export function countBookmarks(nodes: BookmarkNode[], depth = 0): number {
  if (depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return 0;
  let total = 0;
  for (const node of nodes) {
    if (isBookmarkFolder(node)) {
      total += countBookmarks(node.children, depth + 1);
    } else if (isBookmarkLeaf(node)) {
      total += 1;
    }
  }
  return total;
}

export function countBookmarkNodes(nodes: BookmarkNode[], depth = 0): number {
  if (depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return 0;
  let total = 0;
  for (const node of nodes) {
    total += 1;
    if (isBookmarkFolder(node)) {
      total += countBookmarkNodes(node.children, depth + 1);
    }
  }
  return total;
}

export interface BookmarkFolderCollapseSummary {
  totalFolders: number;
  hasCollapsed: boolean;
  hasExpanded: boolean;
}

export function getBookmarkFolderCollapseSummary(
  nodes: BookmarkNode[],
  depth = 0
): BookmarkFolderCollapseSummary {
  const summary: BookmarkFolderCollapseSummary = {
    totalFolders: 0,
    hasCollapsed: false,
    hasExpanded: false
  };
  if (depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return summary;
  for (const node of nodes) {
    if (!isBookmarkFolder(node)) continue;
    summary.totalFolders += 1;
    if (node.collapsed) {
      summary.hasCollapsed = true;
    } else {
      summary.hasExpanded = true;
    }
    const child = getBookmarkFolderCollapseSummary(node.children, depth + 1);
    summary.totalFolders += child.totalFolders;
    if (child.hasCollapsed) summary.hasCollapsed = true;
    if (child.hasExpanded) summary.hasExpanded = true;
  }
  return summary;
}

export function setAllBookmarkFoldersCollapsed(
  nodes: BookmarkNode[],
  collapsed: boolean,
  depth = 0
): boolean {
  if (depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return false;
  let changed = false;
  for (const node of nodes) {
    if (!isBookmarkFolder(node)) continue;
    if (Boolean(node.collapsed) !== collapsed) {
      node.collapsed = collapsed;
      changed = true;
    }
    if (setAllBookmarkFoldersCollapsed(node.children, collapsed, depth + 1)) {
      changed = true;
    }
  }
  return changed;
}

export function collectAllBookmarkUrls(
  nodes: BookmarkNode[],
  out: Set<string> = new Set(),
  depth = 0
): Set<string> {
  if (depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return out;
  for (const node of nodes) {
    if (isBookmarkFolder(node)) {
      collectAllBookmarkUrls(node.children, out, depth + 1);
    } else if (isBookmarkLeaf(node) && node.url) {
      out.add(node.url.trim().toLowerCase());
    }
  }
  return out;
}

export interface BookmarkLeafWithPath {
  bookmark: BookmarkEntry;
  folderPath: string;
}

export function collectLeafBookmarksWithPath(
  nodes: BookmarkNode[],
  prefix = '',
  out: BookmarkLeafWithPath[] = [],
  depth = 0
): BookmarkLeafWithPath[] {
  if (depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return out;
  for (const node of nodes) {
    if (isBookmarkFolder(node)) {
      const nextPrefix = prefix ? `${prefix} / ${node.title}` : node.title;
      collectLeafBookmarksWithPath(node.children, nextPrefix, out, depth + 1);
    } else if (isBookmarkLeaf(node)) {
      out.push({ bookmark: node, folderPath: prefix });
    }
  }
  return out;
}

export interface BookmarkFolderOption {
  id: string;
  title: string;
  path: string;
  depth: number;
}

export function collectBookmarkFolders(
  nodes: BookmarkNode[],
  excludeSubtreeId?: string,
  prefix = '',
  depth = 0,
  out: BookmarkFolderOption[] = []
): BookmarkFolderOption[] {
  if (depth >= MAX_BOOKMARK_FOLDER_DEPTH) return out;
  for (const node of nodes) {
    if (!isBookmarkFolder(node)) continue;
    if (excludeSubtreeId && node.id === excludeSubtreeId) continue;
    const path = prefix ? `${prefix} / ${node.title}` : node.title;
    out.push({ id: node.id, title: node.title, path, depth });
    collectBookmarkFolders(node.children, excludeSubtreeId, path, depth + 1, out);
  }
  return out;
}

export function getSubtreeMaxDepth(node: BookmarkNode, depth = 0): number {
  if (!isBookmarkFolder(node) || depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return 0;
  let maxChild = 0;
  for (const child of node.children) {
    if (isBookmarkFolder(child)) {
      maxChild = Math.max(maxChild, 1 + getSubtreeMaxDepth(child, depth + 1));
    }
  }
  return maxChild;
}

export function isDescendantOfFolder(
  nodes: BookmarkNode[],
  ancestorFolderId: string,
  candidateId: string
): boolean {
  if (ancestorFolderId === candidateId) return true;
  const loc = findBookmarkNodeById(nodes, ancestorFolderId);
  if (!loc || !isBookmarkFolder(loc.node)) return false;
  return Boolean(findBookmarkNodeById(loc.node.children, candidateId));
}

export function removeBookmarkNodeById(
  nodes: BookmarkNode[],
  id: string,
  depth = 0
): BookmarkNode | null {
  if (!id || depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return null;
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node.id === id) {
      nodes.splice(i, 1);
      return node;
    }
    if (isBookmarkFolder(node)) {
      const removed = removeBookmarkNodeById(node.children, id, depth + 1);
      if (removed) return removed;
    }
  }
  return null;
}

/**
 * Moves a bookmark leaf or folder to `targetParentId` (`null` = top-level root),
 * optionally inserting immediately before `beforeId`.
 * Enforces cycle prevention (cannot move a folder into itself or a descendant)
 * and `MAX_BOOKMARK_FOLDER_DEPTH`.
 */
export function moveBookmarkNode(
  nodes: BookmarkNode[],
  itemId: string,
  targetParentId: string | null,
  beforeId?: string
): boolean {
  if (!itemId) return false;
  if (beforeId && beforeId === itemId) return false;

  const src = findBookmarkNodeById(nodes, itemId);
  if (!src) return false;

  // Resolve target container and validate no cycles / depth overflow
  let targetList: BookmarkNode[] = nodes;
  let targetFolder: BookmarkFolderEntry | null = null;
  let targetDepth = 0;

  if (targetParentId !== null) {
    if (targetParentId === itemId) return false;
    if (isBookmarkFolder(src.node) && isDescendantOfFolder(nodes, itemId, targetParentId)) {
      return false;
    }
    const parentLoc = findBookmarkNodeById(nodes, targetParentId);
    if (!parentLoc || !isBookmarkFolder(parentLoc.node)) return false;
    targetFolder = parentLoc.node;
    targetList = parentLoc.node.children;
    targetDepth = parentLoc.depth + 1;
  }

  if (isBookmarkFolder(src.node)) {
    const subtreeHeight = 1 + getSubtreeMaxDepth(src.node);
    if (targetDepth + subtreeHeight > MAX_BOOKMARK_FOLDER_DEPTH) {
      return false;
    }
  } else if (targetDepth > MAX_BOOKMARK_FOLDER_DEPTH) {
    return false;
  }

  // Validate beforeId if specified: must reside inside targetList
  if (beforeId && !targetList.some((n) => n.id === beforeId)) {
    return false;
  }

  // Remove from current parent
  const [moved] = src.list.splice(src.index, 1);
  if (!moved) return false;

  // Insert into targetList
  if (beforeId) {
    const insertIdx = targetList.findIndex((n) => n.id === beforeId);
    if (insertIdx >= 0) {
      targetList.splice(insertIdx, 0, moved);
    } else {
      targetList.push(moved);
    }
  } else {
    targetList.push(moved);
  }

  // Auto-expand destination folder when dropping an item inside it from elsewhere
  if (targetFolder && src.parentId !== targetParentId && targetFolder.collapsed) {
    targetFolder.collapsed = false;
  }

  return true;
}

/**
 * Reorders `fromId` immediately before `toId` anywhere in the bookmark tree.
 */
export function reorderBookmarkNodeBefore(
  nodes: BookmarkNode[],
  fromId: string,
  toId: string
): boolean {
  if (!fromId || !toId || fromId === toId) return false;
  const targetLoc = findBookmarkNodeById(nodes, toId);
  if (!targetLoc) return false;
  return moveBookmarkNode(nodes, fromId, targetLoc.parentId, toId);
}

/**
 * Recursively filters a bookmark tree by substring query.
 * Folders whose own title matches keep all children; other folders are kept
 * if any descendant matches (with `collapsed: false` in the returned view copy).
 */
export function filterBookmarkTree(
  nodes: BookmarkNode[],
  rawQuery: string,
  depth = 0
): BookmarkNode[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return nodes;
  if (depth > MAX_BOOKMARK_FOLDER_DEPTH + 2) return [];

  const result: BookmarkNode[] = [];
  for (const node of nodes) {
    if (isBookmarkFolder(node)) {
      if (node.title.toLowerCase().includes(q)) {
        result.push({ ...node, collapsed: false });
      } else {
        const filteredChildren = filterBookmarkTree(node.children, q, depth + 1);
        if (filteredChildren.length > 0) {
          result.push({ ...node, collapsed: false, children: filteredChildren });
        }
      }
    } else if (isBookmarkLeaf(node)) {
      if (node.title.toLowerCase().includes(q) || node.url.toLowerCase().includes(q)) {
        result.push(node);
      }
    }
  }
  return result;
}

/**
 * Sanitizes untrusted bookmark trees loaded from `config.json`.
 */
export function sanitizeBookmarkNodes(raw: unknown, depth = 0): BookmarkNode[] {
  if (!Array.isArray(raw) || depth > MAX_BOOKMARK_FOLDER_DEPTH) return [];
  const out: BookmarkNode[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    if (!id) continue;
    const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : '';
    const createdAt =
      typeof obj.createdAt === 'string' && obj.createdAt.trim()
        ? obj.createdAt
        : new Date().toISOString();

    if (obj.type === 'folder' && Array.isArray(obj.children)) {
      if (depth >= MAX_BOOKMARK_FOLDER_DEPTH) continue;
      out.push({
        id,
        type: 'folder',
        title: title || 'Folder',
        collapsed: Boolean(obj.collapsed),
        children: sanitizeBookmarkNodes(obj.children, depth + 1),
        createdAt
      });
    } else if (typeof obj.url === 'string' && obj.url.trim()) {
      const url = obj.url.trim();
      const customTitle =
        typeof obj.customTitle === 'string' && obj.customTitle.trim()
          ? obj.customTitle.trim()
          : undefined;
      out.push({
        id,
        title: title || url,
        ...(customTitle ? { customTitle } : {}),
        url,
        iconUrl: typeof obj.iconUrl === 'string' && obj.iconUrl.trim() ? obj.iconUrl : undefined,
        createdAt
      });
    }
  }
  return out;
}
