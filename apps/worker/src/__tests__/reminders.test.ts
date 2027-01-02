import type { Logger } from "@oryven/config";
import {
  jobQueue,
  mediaItems,
  mediaReminderDeliveries,
  mediaReminders,
  notificationChannels,
  type OryvenDatabase,
  tvEpisodes,
  userNotificationPreferences,
  userNotifications,
  users,
} from "@oryven/database";
import { createMediaReminderSchema, formatEpisodeRangeCode } from "@oryven/shared";
import { describe, expect, it } from "vitest";
import {
  computeReminderTriggerTimestamp,
  dispatchDueMediaReminders,
  formatReminderNotificationContent,
  formatReminderTargetLabel,
  resolveReminderTriggerTimestamp,
} from "../reminders.ts";

describe("Media reminders formatting & scope validation", () => {
  it("formats movie, whole series, season, and single episode reminder labels in EN and IT", () => {
    expect(
      formatReminderTargetLabel({
        mediaTitle: "Dune: Part Two",
        mediaType: "movie",
        scope: "media",
        locale: "en",
      }),
    ).toBe("Dune: Part Two");

    expect(
      formatReminderTargetLabel({
        mediaTitle: "Severance",
        mediaType: "tv_show",
        scope: "season",
        seasonNumber: 2,
        locale: "en",
      }),
    ).toBe("Severance · Season 2");

    expect(
      formatReminderTargetLabel({
        mediaTitle: "Severance",
        mediaType: "tv_show",
        scope: "season",
        seasonNumber: 2,
        locale: "it",
      }),
    ).toBe("Severance · Stagione 2");

    const epContent = formatReminderNotificationContent({
      mediaTitle: "Severance",
      mediaType: "tv_show",
      scope: "episode",
      seasonNumber: 2,
      episode: { seasonNumber: 2, episodeNumber: 5, name: "Trojan's Horse" },
      note: "Watch tonight!",
      locale: "it",
    });

    expect(epContent.targetLabel).toBe("Severance · S02E05 — Trojan's Horse");
    expect(epContent.title).toBe("Promemoria: Severance · S02E05 — Trojan's Horse");
    expect(epContent.message).toBe("Watch tonight!");
  });

  it("validates createMediaReminderSchema for media, season, and episode scopes", () => {
    const mediaId = "11111111-1111-4111-8111-111111111111";
    const epId = "22222222-2222-4222-8222-222222222222";

    expect(
      createMediaReminderSchema.parse({
        mediaItemId: mediaId,
        remindAt: "2026-12-30T19:00:00.000Z",
      }).scope,
    ).toBe("media");

    expect(
      createMediaReminderSchema.parse({
        mediaItemId: mediaId,
        scope: "season",
        seasonNumber: 3,
      }),
    ).toMatchObject({ scope: "season", seasonNumber: 3 });

    expect(
      createMediaReminderSchema.parse({
        mediaItemId: mediaId,
        scope: "episode",
        tvEpisodeId: epId,
        offsetDays: -1,
        notifyTime: "20:30",
        note: "Don't miss finale",
      }),
    ).toMatchObject({ scope: "episode", tvEpisodeId: epId, offsetDays: -1, notifyTime: "20:30" });
  });

  it("computes release-driven trigger timestamps with day offsets and custom notification time", () => {
    expect(computeReminderTriggerTimestamp("2027-01-15", 0, "09:00")?.toISOString()).toBe(
      "2027-01-15T09:00:00.000Z",
    );
    expect(computeReminderTriggerTimestamp("2027-01-15", -1, "20:30")?.toISOString()).toBe(
      "2027-01-14T20:30:00.000Z",
    );
    expect(computeReminderTriggerTimestamp("2027-01-15", 1, "18:00")?.toISOString()).toBe(
      "2027-01-16T18:00:00.000Z",
    );
    expect(computeReminderTriggerTimestamp(null, 0, "09:00")).toBeNull();
  });

  it("honors explicit remindAt over releaseDate for already-released movies (D1 regression)", () => {
    const futureRemindAt = new Date("2027-06-01T18:00:00.000Z");
    const resolvedFuture = resolveReminderTriggerTimestamp({
      remindAt: futureRemindAt,
      releaseDate: "2020-07-17",
      offsetDays: 0,
      notifyTime: "09:00",
    });
    expect(resolvedFuture?.toISOString()).toBe("2027-06-01T18:00:00.000Z");

    const now = new Date("2026-12-26T12:00:00.000Z");
    expect(resolvedFuture !== null && resolvedFuture <= now).toBe(false);

    const pastRemindAt = new Date("2026-12-26T10:00:00.000Z");
    const resolvedPast = resolveReminderTriggerTimestamp({
      remindAt: pastRemindAt,
      releaseDate: "2027-01-15",
      offsetDays: 0,
      notifyTime: "09:00",
    });
    expect(resolvedPast?.toISOString()).toBe("2026-12-26T10:00:00.000Z");
    expect(resolvedPast !== null && resolvedPast <= now).toBe(true);

    // Falls back to release-date calculation when remindAt is null
    const resolvedReleaseDriven = resolveReminderTriggerTimestamp({
      remindAt: null,
      releaseDate: "2027-01-15",
      offsetDays: -1,
      notifyTime: "20:00",
    });
    expect(resolvedReleaseDriven?.toISOString()).toBe("2027-01-14T20:00:00.000Z");
  });

  it("formats compact episode range codes for single, contiguous, split, and cross-season drops", () => {
    expect(formatEpisodeRangeCode([{ seasonNumber: 2, episodeNumber: 5 }])).toBe("S02E05");

    expect(
      formatEpisodeRangeCode([
        { seasonNumber: 3, episodeNumber: 4 },
        { seasonNumber: 3, episodeNumber: 1 },
        { seasonNumber: 3, episodeNumber: 3 },
        { seasonNumber: 3, episodeNumber: 2 },
      ]),
    ).toBe("S03E01–E04");

    expect(
      formatEpisodeRangeCode([
        { seasonNumber: 2, episodeNumber: 1 },
        { seasonNumber: 2, episodeNumber: 2 },
        { seasonNumber: 2, episodeNumber: 5 },
      ]),
    ).toBe("S02E01–E02, E05");

    expect(
      formatEpisodeRangeCode([
        { seasonNumber: 1, episodeNumber: 10 },
        { seasonNumber: 2, episodeNumber: 1 },
      ]),
    ).toBe("S01E10, S02E01");

    expect(
      formatEpisodeRangeCode([
        { seasonNumber: 1, episodeNumber: 1 },
        { seasonNumber: 1, episodeNumber: 3 },
        { seasonNumber: 1, episodeNumber: 5 },
        { seasonNumber: 1, episodeNumber: 7 },
      ]),
    ).toBe("S01E01, E03 +2");
  });

  it("formats coalesced multi-episode reminder notifications in IT and EN", () => {
    const fourEpisodes = [
      { seasonNumber: 3, episodeNumber: 1, name: "Ep One" },
      { seasonNumber: 3, episodeNumber: 2, name: "Ep Two" },
      { seasonNumber: 3, episodeNumber: 3, name: "Ep Three" },
      { seasonNumber: 3, episodeNumber: 4, name: "Ep Four" },
    ];

    const itContent = formatReminderNotificationContent({
      mediaTitle: "INVINCIBLE",
      mediaType: "tv_show",
      scope: "media",
      episodes: fourEpisodes,
      locale: "it",
    });

    expect(itContent.targetLabel).toBe("INVINCIBLE · S03E01–E04 (4 episodi)");
    expect(itContent.title).toBe("Promemoria: INVINCIBLE · S03E01–E04 (4 episodi)");
    expect(itContent.message).toBe(
      "4 nuovi episodi in uscita: S03E01 — Ep One, S03E02 — Ep Two, S03E03 — Ep Three, S03E04 — Ep Four",
    );

    const enContent = formatReminderNotificationContent({
      mediaTitle: "INVINCIBLE",
      mediaType: "tv_show",
      scope: "media",
      episodes: fourEpisodes,
      locale: "en",
    });

    expect(enContent.targetLabel).toBe("INVINCIBLE · S03E01–E04 (4 episodes)");
    expect(enContent.title).toBe("Reminder: INVINCIBLE · S03E01–E04 (4 episodes)");
    expect(enContent.message).toBe(
      "4 new episodes releasing: S03E01 — Ep One, S03E02 — Ep Two, S03E03 — Ep Three, S03E04 — Ep Four",
    );

    const eightEpisodes = Array.from({ length: 8 }, (_, i) => ({
      seasonNumber: 1,
      episodeNumber: i + 1,
      name: `Part ${i + 1}`,
    }));
    const truncated = formatReminderNotificationContent({
      mediaTitle: "Stranger Things",
      mediaType: "tv_show",
      scope: "season",
      seasonNumber: 1,
      episodes: eightEpisodes,
      locale: "it",
    });
    expect(truncated.targetLabel).toBe("Stranger Things · S01E01–E08 (8 episodi)");
    expect(truncated.message).toContain("+2 altri");
  });

  it("coalesces 4 episodes airing at the same time into a single notification and deduplicates subsequent ticks", async () => {
    const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const showId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const reminderId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

    const episodes = [
      {
        id: "ep-1",
        mediaItemId: showId,
        seasonNumber: 3,
        episodeNumber: 1,
        name: "You're Not Laughing Now",
        airDate: "2027-01-05",
      },
      {
        id: "ep-2",
        mediaItemId: showId,
        seasonNumber: 3,
        episodeNumber: 2,
        name: "A Deal with the Devil",
        airDate: "2027-01-05",
      },
      {
        id: "ep-3",
        mediaItemId: showId,
        seasonNumber: 3,
        episodeNumber: 3,
        name: "You Want a Real Costume, Right?",
        airDate: "2027-01-05",
      },
      {
        id: "ep-4",
        mediaItemId: showId,
        seasonNumber: 3,
        episodeNumber: 4,
        name: "You Were My Hero",
        airDate: "2027-01-05",
      },
      {
        id: "ep-5",
        mediaItemId: showId,
        seasonNumber: 3,
        episodeNumber: 5,
        name: "This Was Supposed to Be Easy",
        airDate: "2027-01-12",
      },
    ];

    const reminderRow = {
      id: reminderId,
      userId,
      mediaItemId: showId,
      scope: "media",
      seasonNumber: null,
      tvEpisodeId: null,
      channelId: null,
      remindAt: null,
      offsetDays: 0,
      notifyTime: "18:30",
      status: "upcoming",
      note: null,
      sentAt: null,
      createdAt: new Date("2027-01-02T10:00:00.000Z"),
      updatedAt: new Date("2027-01-02T10:00:00.000Z"),
    };

    const deliveredKeys = new Set<string>();
    const insertedNotifications: Array<Record<string, unknown>> = [];
    const insertedJobs: Array<Record<string, unknown>> = [];

    const mockTx = {
      execute: async () => undefined,
      select: () => ({
        from: (table: unknown) => {
          if (table === mediaReminders) {
            return {
              innerJoin: () => ({
                where: async () => [
                  {
                    reminder: reminderRow,
                    media: {
                      id: showId,
                      title: "INVINCIBLE",
                      mediaType: "tv_show",
                      releaseDate: "2021-03-26",
                    },
                  },
                ],
              }),
            };
          }
          if (table === users) {
            return { where: async () => [{ id: userId, locale: "it" }] };
          }
          if (table === userNotificationPreferences) {
            return { where: async () => [{ userId, notifyReminders: true }] };
          }
          if (table === notificationChannels) {
            return {
              where: async () => [
                {
                  id: "ch-discord",
                  userId,
                  provider: "discord",
                  configJson: { webhookUrl: "https://example.test/discord" },
                  enabled: true,
                },
                {
                  id: "ch-telegram",
                  userId,
                  provider: "telegram",
                  configJson: { chatId: "123" },
                  enabled: true,
                },
              ],
            };
          }
          if (table === tvEpisodes) {
            return { where: async () => episodes };
          }
          throw new Error("Unexpected select table");
        },
      }),
      insert: (table: unknown) => ({
        values: (rawValues: Record<string, unknown> | Array<Record<string, unknown>>) => {
          const rows = Array.isArray(rawValues) ? rawValues : [rawValues];
          if (table === mediaReminderDeliveries) {
            return {
              onConflictDoNothing: () => ({
                returning: async () => {
                  const claimed: Array<{ deliveryKey: string }> = [];
                  for (const row of rows) {
                    const key = `${String(row.reminderId)}:${String(row.deliveryKey)}`;
                    if (!deliveredKeys.has(key)) {
                      deliveredKeys.add(key);
                      claimed.push({ deliveryKey: String(row.deliveryKey) });
                    }
                  }
                  return claimed;
                },
              }),
            };
          }
          if (table === userNotifications) {
            insertedNotifications.push(...rows);
            return Promise.resolve();
          }
          if (table === jobQueue) {
            insertedJobs.push(...rows);
            return Promise.resolve();
          }
          if (table === mediaItems) {
            return Promise.resolve();
          }
          throw new Error("Unexpected insert table");
        },
      }),
      update: () => ({
        set: () => ({
          where: async () => undefined,
        }),
      }),
    };

    const mockDb = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(mockTx),
    } as unknown as OryvenDatabase;

    const silentLogger = {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      debug: () => undefined,
    } as unknown as Logger;

    // Tick 1: all 4 episodes drop together at 18:30 -> ONE grouped notification
    const count1 = await dispatchDueMediaReminders(
      mockDb,
      silentLogger,
      new Date("2027-01-05T18:30:00.000Z"),
    );
    expect(count1).toBe(1);
    expect(deliveredKeys.size).toBe(4);
    expect(insertedNotifications).toHaveLength(1);
    expect(insertedNotifications[0]).toMatchObject({
      userId,
      type: "media_reminder",
      targetType: "media_item",
      targetId: showId,
      titleParams: { title: "INVINCIBLE · S03E01–E04 (4 episodi)" },
      linkPath: `/tv/${showId}`,
    });
    expect(String(insertedNotifications[0]?.body)).toContain("4 nuovi episodi in uscita");
    expect(insertedJobs).toHaveLength(2); // 1 per channel (discord + telegram), NOT 8!
    expect((insertedJobs[0]?.payload as { title?: string } | undefined)?.title).toBe(
      "Promemoria: INVINCIBLE · S03E01–E04 (4 episodi)",
    );

    // Tick 2: 5 minutes later -> idempotent, zero duplicate notifications
    const count2 = await dispatchDueMediaReminders(
      mockDb,
      silentLogger,
      new Date("2027-01-05T18:35:00.000Z"),
    );
    expect(count2).toBe(0);
    expect(insertedNotifications).toHaveLength(1);
    expect(insertedJobs).toHaveLength(2);

    // Tick 3: next week episode 5 drops alone -> 1 single-episode notification
    const count3 = await dispatchDueMediaReminders(
      mockDb,
      silentLogger,
      new Date("2027-01-12T18:30:00.000Z"),
    );
    expect(count3).toBe(1);
    expect(deliveredKeys.size).toBe(5);
    expect(insertedNotifications).toHaveLength(2);
    expect(insertedNotifications[1]).toMatchObject({
      targetType: "tv_episode",
      targetId: "ep-5",
      titleParams: { title: "INVINCIBLE · S03E05 — This Was Supposed to Be Easy" },
    });
    expect(insertedJobs).toHaveLength(4);
  });
});
