import type { LibraryEntry, LibraryStatus } from "@oryven/shared";
import { useSyncExternalStore } from "react";

export interface MemberRelationSnapshot {
  isFollowing: boolean;
  followPending: boolean;
  isFriend: boolean;
}

export interface LibraryEntryPatch {
  status?: LibraryStatus;
  inWatchlist?: boolean;
  rating?: number | null;
  notes?: string | null;
}

interface MediaStoreState {
  version: number;
  libraryByMediaId: Map<string, LibraryEntry>;
  libraryByEntryId: Map<string, LibraryEntry>;
  deletedMediaIds: Set<string>;
  memberRelationById: Map<string, MemberRelationSnapshot>;
}

const state: MediaStoreState = {
  version: 0,
  libraryByMediaId: new Map(),
  libraryByEntryId: new Map(),
  deletedMediaIds: new Set(),
  memberRelationById: new Map(),
};

const listeners = new Set<() => void>();

function emit(): void {
  state.version += 1;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeMediaStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getMediaStoreVersion(): number {
  return state.version;
}

export function useMediaStoreVersion(): number {
  return useSyncExternalStore(subscribeMediaStore, getMediaStoreVersion, getMediaStoreVersion);
}

/**
 * Hydrates normalized library entries from server responses without clobbering
 * unrelated entries. Silently stores entries so cross-page navigation & overlays
 * see consistent state immediately.
 */
export function hydrateLibraryEntries(entries: readonly LibraryEntry[]): void {
  let changed = false;
  for (const entry of entries) {
    const prev = state.libraryByMediaId.get(entry.mediaItemId);
    if (
      !prev ||
      prev.id !== entry.id ||
      prev.status !== entry.status ||
      prev.inWatchlist !== entry.inWatchlist ||
      prev.rating !== entry.rating ||
      prev.notes !== entry.notes ||
      prev.updatedAt !== entry.updatedAt
    ) {
      state.libraryByMediaId.set(entry.mediaItemId, entry);
      state.libraryByEntryId.set(entry.id, entry);
      state.deletedMediaIds.delete(entry.mediaItemId);
      changed = true;
    }
  }
  if (changed) {
    emit();
  }
}

export function upsertLibraryEntry(entry: LibraryEntry): void {
  state.libraryByMediaId.set(entry.mediaItemId, entry);
  state.libraryByEntryId.set(entry.id, entry);
  state.deletedMediaIds.delete(entry.mediaItemId);
  emit();
}

export function getCachedLibraryEntryByMediaId(mediaItemId: string): LibraryEntry | undefined {
  return state.libraryByMediaId.get(mediaItemId);
}

export function getCachedLibraryEntryById(entryId: string): LibraryEntry | undefined {
  return state.libraryByEntryId.get(entryId);
}

export function isMediaDeletedFromLibrary(mediaItemId: string): boolean {
  return state.deletedMediaIds.has(mediaItemId);
}

/**
 * Applies an optimistic patch to a normalized library entry and broadcasts to
 * all mounted views. Returns an atomic rollback function to invoke on error.
 */
export function patchLibraryEntryOptimistic(
  entryOrId: LibraryEntry | string,
  patch: LibraryEntryPatch,
): () => void {
  const existing =
    typeof entryOrId === "string"
      ? state.libraryByEntryId.get(entryOrId)
      : (state.libraryByEntryId.get(entryOrId.id) ?? entryOrId);

  if (!existing) {
    return () => {};
  }

  const previous = { ...existing };
  const next: LibraryEntry = {
    ...existing,
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.inWatchlist !== undefined ? { inWatchlist: patch.inWatchlist } : {}),
    ...(patch.rating !== undefined ? { rating: patch.rating } : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
  };

  state.libraryByMediaId.set(next.mediaItemId, next);
  state.libraryByEntryId.set(next.id, next);
  state.deletedMediaIds.delete(next.mediaItemId);
  emit();

  return () => {
    state.libraryByMediaId.set(previous.mediaItemId, previous);
    state.libraryByEntryId.set(previous.id, previous);
    emit();
  };
}

/**
 * Optimistically removes a library entry across all subscribed views and returns
 * an atomic rollback function.
 */
export function removeLibraryEntryOptimistic(entryOrId: LibraryEntry | string): () => void {
  const existing =
    typeof entryOrId === "string"
      ? state.libraryByEntryId.get(entryOrId)
      : (state.libraryByEntryId.get(entryOrId.id) ?? entryOrId);

  if (!existing) {
    return () => {};
  }

  const previous = { ...existing };
  state.libraryByMediaId.delete(existing.mediaItemId);
  state.libraryByEntryId.delete(existing.id);
  state.deletedMediaIds.add(existing.mediaItemId);
  emit();

  return () => {
    state.deletedMediaIds.delete(previous.mediaItemId);
    state.libraryByMediaId.set(previous.mediaItemId, previous);
    state.libraryByEntryId.set(previous.id, previous);
    emit();
  };
}

/**
 * Reconciles a list of library entries against the normalized store so any
 * optimistic mutation performed in another view (e.g. CommandPalette or Detail)
 * is reflected immediately without waiting for a full refetch.
 */
export function applyStoreOverlayToEntries(entries: readonly LibraryEntry[]): LibraryEntry[] {
  const result: LibraryEntry[] = [];
  for (const entry of entries) {
    if (state.deletedMediaIds.has(entry.mediaItemId)) {
      continue;
    }
    const cached = state.libraryByMediaId.get(entry.mediaItemId);
    if (cached && cached.id === entry.id) {
      result.push({
        ...entry,
        status: cached.status,
        inWatchlist: cached.inWatchlist,
        rating: cached.rating,
        notes: cached.notes,
      });
    } else {
      result.push(entry);
    }
  }
  return result;
}

export function hydrateMemberRelations(
  members: readonly {
    id: string;
    isFollowing: boolean;
    followPending?: boolean;
    isFriend: boolean;
  }[],
): void {
  let changed = false;
  for (const m of members) {
    const prev = state.memberRelationById.get(m.id);
    const next: MemberRelationSnapshot = {
      isFollowing: m.isFollowing,
      followPending: Boolean(m.followPending),
      isFriend: m.isFriend,
    };
    if (
      !prev ||
      prev.isFollowing !== next.isFollowing ||
      prev.followPending !== next.followPending ||
      prev.isFriend !== next.isFriend
    ) {
      state.memberRelationById.set(m.id, next);
      changed = true;
    }
  }
  if (changed) {
    emit();
  }
}

export function getCachedMemberRelation(userId: string): MemberRelationSnapshot | undefined {
  return state.memberRelationById.get(userId);
}

export function patchMemberRelationOptimistic(
  userId: string,
  current: MemberRelationSnapshot,
  patch: Partial<MemberRelationSnapshot>,
): () => void {
  const prev = state.memberRelationById.get(userId) ?? { ...current };
  const next: MemberRelationSnapshot = {
    isFollowing: patch.isFollowing ?? prev.isFollowing,
    followPending: patch.followPending ?? prev.followPending,
    isFriend: patch.isFriend ?? prev.isFriend,
  };
  state.memberRelationById.set(userId, next);
  emit();

  return () => {
    state.memberRelationById.set(userId, prev);
    emit();
  };
}

/**
 * Resets all normalized user-scoped client state on logout or account switch.
 */
export function resetMediaStore(): void {
  state.libraryByMediaId.clear();
  state.libraryByEntryId.clear();
  state.deletedMediaIds.clear();
  state.memberRelationById.clear();
  emit();
}
