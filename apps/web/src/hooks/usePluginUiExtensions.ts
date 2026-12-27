import type { DeclarativePluginUiDocument } from "@oryven/plugin-sdk";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRealtimeRefresh } from "../realtime/RealtimeContext.tsx";

export interface PluginUiExtensionItem {
  pluginId: string;
  pluginName: string;
  pluginVersion?: string;
  pluginDescription?: string;
  id: string;
  point:
    | "settings.page"
    | "media.detail.actions"
    | "media.detail.section"
    | "dashboard.widget"
    | "media.context.action"
    | "navigation.item";
  title: string;
  description?: string;
  route?: string;
  entryUrl?: string;
  entryPath?: string;
  declarativeUi?: DeclarativePluginUiDocument;
  uiSchemaPath?: string;
  adminOnly?: boolean;
}

interface PluginUiExtensionsState {
  items: PluginUiExtensionItem[];
  loading: boolean;
  loadedAt: number | null;
}

const CACHE_TTL_MS = 60_000;

let storeState: PluginUiExtensionsState = {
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

function getSnapshot(): PluginUiExtensionsState {
  return storeState;
}

async function fetchPluginUiExtensions(force = false): Promise<void> {
  const now = Date.now();
  if (!force && storeState.loadedAt !== null && now - storeState.loadedAt < CACHE_TTL_MS) {
    return;
  }
  if (inFlightFetch) {
    return inFlightFetch;
  }

  const gen = fetchGeneration;
  storeState = { ...storeState, loading: storeState.loadedAt === null };
  emit();

  inFlightFetch = (async () => {
    try {
      const res = await fetch("/api/v1/plugins/ui-extensions", { credentials: "include" });
      if (gen !== fetchGeneration) return;
      if (res.ok) {
        const data = (await res.json()) as { items?: PluginUiExtensionItem[] };
        if (gen !== fetchGeneration) return;
        storeState = {
          items: Array.isArray(data.items) ? data.items : [],
          loading: false,
          loadedAt: Date.now(),
        };
      } else {
        storeState = {
          items: [],
          loading: false,
          loadedAt: Date.now(),
        };
      }
      emit();
    } catch {
      if (gen !== fetchGeneration) return;
      storeState = { ...storeState, loading: false };
      emit();
    } finally {
      if (gen === fetchGeneration) {
        inFlightFetch = null;
      }
    }
  })();

  return inFlightFetch;
}

export function invalidatePluginUiExtensions(): void {
  storeState = { ...storeState, loadedAt: null };
  if (listeners.size > 0) {
    void fetchPluginUiExtensions(true);
  }
}

export function resetPluginUiExtensionsCache(): void {
  fetchGeneration += 1;
  storeState = { items: [], loading: false, loadedAt: null };
  inFlightFetch = null;
  emit();
}

export function usePluginUiExtensions(enabled = true) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!enabled) return;
    void fetchPluginUiExtensions(false);
  }, [enabled]);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    await fetchPluginUiExtensions(true);
  }, [enabled]);

  useRealtimeRefresh(["plugins"], refresh, enabled);

  return {
    extensions: enabled ? snapshot.items : [],
    loading: enabled ? snapshot.loading : false,
    refresh,
  };
}
