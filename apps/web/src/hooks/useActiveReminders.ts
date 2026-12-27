import type { MediaReminderDto } from "@oryven/shared";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useRealtimeRefresh } from "../realtime/RealtimeContext.tsx";

interface ActiveRemindersState {
  items: MediaReminderDto[];
  loading: boolean;
  loadedAt: number | null;
}

const CACHE_TTL_MS = 30_000;

let state: ActiveRemindersState = {
  items: [],
  loading: false,
  loadedAt: null,
};

let inFlightFetch: Promise<void> | null = null;
let fetchGeneration = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ActiveRemindersState {
  return state;
}

function isActiveStatus(status: MediaReminderDto["status"]): boolean {
  return status === "upcoming" || status === "needs_scheduling";
}

export async function fetchActiveReminders(force = false): Promise<void> {
  const now = Date.now();
  if (!force && state.loadedAt !== null && now - state.loadedAt < CACHE_TTL_MS) {
    return;
  }
  if (inFlightFetch) {
    return inFlightFetch;
  }

  const gen = fetchGeneration;
  state = { ...state, loading: true };
  emit();

  inFlightFetch = (async () => {
    try {
      const res = await fetch("/api/v1/reminders", { credentials: "include" });
      if (gen !== fetchGeneration) return;
      if (!res.ok) {
        state = { ...state, loading: false };
        emit();
        return;
      }
      const data = (await res.json()) as { items?: MediaReminderDto[] };
      if (gen !== fetchGeneration) return;
      const active = (data.items ?? []).filter((item) => isActiveStatus(item.status));
      state = {
        items: active,
        loading: false,
        loadedAt: Date.now(),
      };
      emit();
    } catch {
      if (gen !== fetchGeneration) return;
      state = { ...state, loading: false };
      emit();
    } finally {
      if (gen === fetchGeneration) {
        inFlightFetch = null;
      }
    }
  })();

  return inFlightFetch;
}

export function invalidateActiveReminders(): void {
  state = { ...state, loadedAt: null };
  if (listeners.size > 0) {
    void fetchActiveReminders(true);
  } else {
    emit();
  }
}

export function resetActiveRemindersCache(): void {
  fetchGeneration += 1;
  state = { items: [], loading: false, loadedAt: null };
  inFlightFetch = null;
  emit();
}

export function useActiveReminders(enabled = true) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!enabled) return;
    void fetchActiveReminders(false);
  }, [enabled]);

  useRealtimeRefresh(
    ["notifications"],
    useCallback(() => {
      if (enabled) {
        void fetchActiveReminders(true);
      }
    }, [enabled]),
    enabled,
  );

  const refresh = useCallback(async () => {
    await fetchActiveReminders(true);
  }, []);

  const helpers = useMemo(() => {
    const byMedia = new Map<string, MediaReminderDto[]>();
    for (const item of snapshot.items) {
      const list = byMedia.get(item.mediaItemId);
      if (list) {
        list.push(item);
      } else {
        byMedia.set(item.mediaItemId, [item]);
      }
    }

    return {
      hasReminderForMedia: (mediaItemId: string | null | undefined): boolean => {
        if (!mediaItemId) return false;
        return (byMedia.get(mediaItemId)?.length ?? 0) > 0;
      },
      hasMediaScopeReminder: (mediaItemId: string | null | undefined): boolean => {
        if (!mediaItemId) return false;
        return (byMedia.get(mediaItemId) ?? []).some((r) => r.scope === "media");
      },
      hasSeasonReminder: (
        mediaItemId: string | null | undefined,
        seasonNumber: number | null | undefined,
      ): boolean => {
        if (!mediaItemId || seasonNumber === null || seasonNumber === undefined) return false;
        return (byMedia.get(mediaItemId) ?? []).some(
          (r) => r.scope === "season" && r.seasonNumber === seasonNumber,
        );
      },
      hasEpisodeReminder: (
        mediaItemId: string | null | undefined,
        episodeId: string | null | undefined,
      ): boolean => {
        if (!mediaItemId || !episodeId) return false;
        return (byMedia.get(mediaItemId) ?? []).some(
          (r) => r.scope === "episode" && r.tvEpisodeId === episodeId,
        );
      },
    };
  }, [snapshot.items]);

  return {
    reminders: snapshot.items,
    count: snapshot.items.length,
    loading: snapshot.loading,
    refresh,
    ...helpers,
  };
}
