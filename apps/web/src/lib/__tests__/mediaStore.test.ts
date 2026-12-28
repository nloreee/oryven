import type { LibraryEntry } from "@oryven/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyStoreOverlayToEntries,
  getCachedLibraryEntryByMediaId,
  getCachedMemberRelation,
  hydrateLibraryEntries,
  hydrateMemberRelations,
  isMediaDeletedFromLibrary,
  patchLibraryEntryOptimistic,
  patchMemberRelationOptimistic,
  removeLibraryEntryOptimistic,
  resetMediaStore,
  subscribeMediaStore,
  upsertLibraryEntry,
} from "../mediaStore.ts";

function makeEntry(overrides: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    id: "entry-1",
    userId: "user-1",
    mediaItemId: "media-1",
    status: "in_progress",
    inWatchlist: false,
    rating: 8,
    notes: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("mediaStore normalized client cache", () => {
  beforeEach(() => {
    resetMediaStore();
  });

  it("hydrates entries and propagates optimistic patches across views with atomic rollback", () => {
    const listener = vi.fn();
    const unsub = subscribeMediaStore(listener);

    const base = makeEntry();
    hydrateLibraryEntries([base]);
    expect(getCachedLibraryEntryByMediaId("media-1")?.status).toBe("in_progress");

    const rollback = patchLibraryEntryOptimistic("entry-1", {
      status: "completed",
      rating: 9,
    });
    expect(getCachedLibraryEntryByMediaId("media-1")?.status).toBe("completed");
    expect(getCachedLibraryEntryByMediaId("media-1")?.rating).toBe(9);

    // Another page holding a stale copy gets reconciled via overlay
    const overlaid = applyStoreOverlayToEntries([base]);
    expect(overlaid[0]?.status).toBe("completed");
    expect(overlaid[0]?.rating).toBe(9);

    // Atomic rollback restores exact previous state
    rollback();
    expect(getCachedLibraryEntryByMediaId("media-1")?.status).toBe("in_progress");
    expect(getCachedLibraryEntryByMediaId("media-1")?.rating).toBe(8);
    expect(listener).toHaveBeenCalled();

    unsub();
  });

  it("tracks optimistic removals across views and supports rollback", () => {
    const entry = makeEntry({ id: "entry-2", mediaItemId: "media-2" });
    upsertLibraryEntry(entry);

    const rollback = removeLibraryEntryOptimistic("entry-2");
    expect(isMediaDeletedFromLibrary("media-2")).toBe(true);
    expect(applyStoreOverlayToEntries([entry])).toEqual([]);

    rollback();
    expect(isMediaDeletedFromLibrary("media-2")).toBe(false);
    expect(applyStoreOverlayToEntries([entry])).toHaveLength(1);
  });

  it("synchronizes member follow relations and clears all state on logout reset", () => {
    hydrateMemberRelations([
      { id: "u-2", isFollowing: false, followPending: false, isFriend: false },
    ]);
    expect(getCachedMemberRelation("u-2")?.isFollowing).toBe(false);

    const rollback = patchMemberRelationOptimistic(
      "u-2",
      { isFollowing: false, followPending: false, isFriend: false },
      { isFollowing: true, isFriend: true },
    );
    expect(getCachedMemberRelation("u-2")).toEqual({
      isFollowing: true,
      followPending: false,
      isFriend: true,
    });

    rollback();
    expect(getCachedMemberRelation("u-2")?.isFollowing).toBe(false);

    upsertLibraryEntry(makeEntry());
    resetMediaStore();
    expect(getCachedLibraryEntryByMediaId("media-1")).toBeUndefined();
    expect(getCachedMemberRelation("u-2")).toBeUndefined();
  });
});
