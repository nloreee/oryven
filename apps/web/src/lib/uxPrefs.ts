import type { LibraryStatus } from "@oryven/shared";

export type QuickAddStatusPreset = "watchlist" | "planned" | "in_progress" | "completed";

export interface ReminderDefaultsPref {
  offsetDays: number;
  notifyTime: string;
  channelId: string;
}

const QUICK_ADD_PRESET_KEY = "oryven.ux.quickAddPreset";
const REMINDER_DEFAULTS_KEY = "oryven.ux.reminderDefaults";

const VALID_PRESETS = new Set<QuickAddStatusPreset>([
  "watchlist",
  "planned",
  "in_progress",
  "completed",
]);

const VALID_OFFSETS = new Set([-7, -3, -1, 0, 1]);

function safeStorageGet(key: string): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage restrictions
  }
}

export function getQuickAddStatusPreset(): QuickAddStatusPreset {
  const raw = safeStorageGet(QUICK_ADD_PRESET_KEY);
  if (raw && VALID_PRESETS.has(raw as QuickAddStatusPreset)) {
    return raw as QuickAddStatusPreset;
  }
  return "watchlist";
}

export function setQuickAddStatusPreset(preset: QuickAddStatusPreset): void {
  safeStorageSet(QUICK_ADD_PRESET_KEY, preset);
}

export function quickAddPresetToPayload(preset: QuickAddStatusPreset): {
  status: LibraryStatus;
  inWatchlist: boolean;
} {
  switch (preset) {
    case "watchlist":
      return { status: "planned", inWatchlist: true };
    case "planned":
      return { status: "planned", inWatchlist: false };
    case "in_progress":
      return { status: "in_progress", inWatchlist: false };
    case "completed":
      return { status: "completed", inWatchlist: false };
  }
}

const DEFAULT_REMINDER_PREFS: ReminderDefaultsPref = {
  offsetDays: 0,
  notifyTime: "09:00",
  channelId: "",
};

export function getReminderDefaults(): ReminderDefaultsPref {
  const raw = safeStorageGet(REMINDER_DEFAULTS_KEY);
  if (!raw) return { ...DEFAULT_REMINDER_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<ReminderDefaultsPref>;
    const offsetDays =
      typeof parsed.offsetDays === "number" && VALID_OFFSETS.has(parsed.offsetDays)
        ? parsed.offsetDays
        : DEFAULT_REMINDER_PREFS.offsetDays;
    const notifyTime =
      typeof parsed.notifyTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(parsed.notifyTime)
        ? parsed.notifyTime
        : DEFAULT_REMINDER_PREFS.notifyTime;
    const channelId = typeof parsed.channelId === "string" ? parsed.channelId : "";
    return { offsetDays, notifyTime, channelId };
  } catch {
    return { ...DEFAULT_REMINDER_PREFS };
  }
}

export function setReminderDefaults(prefs: ReminderDefaultsPref): void {
  safeStorageSet(REMINDER_DEFAULTS_KEY, JSON.stringify(prefs));
}

/**
 * Clears user-scoped UX preferences on logout or account switch so preferences
 * (e.g. a notification channel ID belonging to User A) never leak to User B.
 */
export function clearUxPrefs(): void {
  safeStorageRemove(QUICK_ADD_PRESET_KEY);
  safeStorageRemove(REMINDER_DEFAULTS_KEY);
}
