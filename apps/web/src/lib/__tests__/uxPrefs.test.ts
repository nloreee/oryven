import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearUxPrefs,
  getQuickAddStatusPreset,
  getReminderDefaults,
  quickAddPresetToPayload,
  setQuickAddStatusPreset,
  setReminderDefaults,
} from "../uxPrefs.ts";

class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

describe("uxPrefs smart defaults", () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const localStorage = new MemoryStorage();
    Object.defineProperty(globalThis, "window", {
      value: { localStorage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  it("defaults QuickAdd status preset to watchlist and persists updates", () => {
    expect(getQuickAddStatusPreset()).toBe("watchlist");
    setQuickAddStatusPreset("completed");
    expect(getQuickAddStatusPreset()).toBe("completed");
    expect(quickAddPresetToPayload("watchlist")).toEqual({
      status: "planned",
      inWatchlist: true,
    });
    expect(quickAddPresetToPayload("in_progress")).toEqual({
      status: "in_progress",
      inWatchlist: false,
    });
    expect(quickAddPresetToPayload("completed")).toEqual({
      status: "completed",
      inWatchlist: false,
    });
    expect(quickAddPresetToPayload("planned")).toEqual({
      status: "planned",
      inWatchlist: false,
    });
  });

  it("falls back safely on corrupted QuickAdd or reminder values", () => {
    window.localStorage.setItem("oryven.ux.quickAddPreset", "invalid_status");
    expect(getQuickAddStatusPreset()).toBe("watchlist");

    window.localStorage.setItem("oryven.ux.reminderDefaults", "{bad json");
    expect(getReminderDefaults()).toEqual({
      offsetDays: 0,
      notifyTime: "09:00",
      channelId: "",
    });

    window.localStorage.setItem(
      "oryven.ux.reminderDefaults",
      JSON.stringify({ offsetDays: 999, notifyTime: "99:99", channelId: "ch-1" }),
    );
    expect(getReminderDefaults()).toEqual({
      offsetDays: 0,
      notifyTime: "09:00",
      channelId: "ch-1",
    });
  });

  it("persists valid reminder defaults and clears all UX prefs on logout/switch", () => {
    setQuickAddStatusPreset("in_progress");
    setReminderDefaults({ offsetDays: -1, notifyTime: "18:30", channelId: "chan-abc" });

    expect(getQuickAddStatusPreset()).toBe("in_progress");
    expect(getReminderDefaults()).toEqual({
      offsetDays: -1,
      notifyTime: "18:30",
      channelId: "chan-abc",
    });

    clearUxPrefs();

    expect(getQuickAddStatusPreset()).toBe("watchlist");
    expect(getReminderDefaults()).toEqual({
      offsetDays: 0,
      notifyTime: "09:00",
      channelId: "",
    });
  });
});
