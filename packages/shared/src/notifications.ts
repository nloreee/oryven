import { z } from "zod";

export const notificationProviderSchema = z.enum([
  "discord",
  "telegram",
  "email_smtp",
  "gotify",
  "ntfy",
  "apprise",
  "webhook",
]);
export type NotificationProvider = z.infer<typeof notificationProviderSchema>;

export const reminderStatusSchema = z.enum(["upcoming", "needs_scheduling", "sent", "dismissed"]);
export type ReminderStatus = z.infer<typeof reminderStatusSchema>;

export const reminderScopeSchema = z.enum(["media", "season", "episode"]);
export type ReminderScope = z.infer<typeof reminderScopeSchema>;

export const createNotificationChannelSchema = z
  .object({
    name: z.string().trim().min(1).max(128),
    provider: notificationProviderSchema,
    config: z.record(z.string(), z.unknown()).default({}),
    enabled: z.boolean().default(true),
  })
  .strict();
export type CreateNotificationChannelInput = z.infer<typeof createNotificationChannelSchema>;

export const updateNotificationChannelSchema = z
  .object({
    name: z.string().trim().min(1).max(128).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();
export type UpdateNotificationChannelInput = z.infer<typeof updateNotificationChannelSchema>;

export const notificationChannelDtoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  provider: notificationProviderSchema,
  configPreview: z.record(z.string(), z.string()),
  enabled: z.boolean(),
  lastTestStatus: z.string().nullable(),
  lastTestedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type NotificationChannelDto = z.infer<typeof notificationChannelDtoSchema>;

const NOTIFY_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const createMediaReminderSchema = z
  .object({
    mediaItemId: z.string().uuid(),
    scope: reminderScopeSchema.default("media"),
    seasonNumber: z.number().int().min(0).nullable().optional(),
    tvEpisodeId: z.string().uuid().nullable().optional(),
    channelId: z.string().uuid().nullable().optional(),
    offsetDays: z.number().int().min(-30).max(30).default(0),
    notifyTime: z.string().regex(NOTIFY_TIME_RE).default("09:00"),
    remindAt: z.string().datetime().nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type CreateMediaReminderInput = z.infer<typeof createMediaReminderSchema>;

export const updateMediaReminderSchema = z
  .object({
    channelId: z.string().uuid().nullable().optional(),
    offsetDays: z.number().int().min(-30).max(30).optional(),
    notifyTime: z.string().regex(NOTIFY_TIME_RE).optional(),
    remindAt: z.string().datetime().nullable().optional(),
    status: reminderStatusSchema.optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type UpdateMediaReminderInput = z.infer<typeof updateMediaReminderSchema>;

export const mediaReminderNextReleaseSchema = z.object({
  date: z.string(),
  triggerAt: z.string().nullable(),
  episodeCount: z.number().int().min(0),
  episodeCode: z.string().nullable(),
  episodeName: z.string().nullable(),
});
export type MediaReminderNextRelease = z.infer<typeof mediaReminderNextReleaseSchema>;

export const mediaReminderDtoSchema = z.object({
  id: z.string().uuid(),
  mediaItemId: z.string().uuid(),
  scope: reminderScopeSchema,
  seasonNumber: z.number().int().nullable(),
  tvEpisodeId: z.string().uuid().nullable(),
  channelId: z.string().uuid().nullable(),
  channelName: z.string().nullable().optional(),
  offsetDays: z.number().int(),
  notifyTime: z.string(),
  remindAt: z.string().nullable(),
  status: reminderStatusSchema,
  note: z.string().nullable(),
  sentAt: z.string().nullable(),
  mediaItem: z.object({
    id: z.string().uuid(),
    title: z.string(),
    mediaType: z.string(),
    posterUrl: z.string().nullable(),
    releaseDate: z.string().nullable().optional(),
  }),
  episode: z
    .object({
      id: z.string().uuid(),
      seasonNumber: z.number().int(),
      episodeNumber: z.number().int(),
      name: z.string(),
      airDate: z.string().nullable(),
    })
    .nullable()
    .optional(),
  nextRelease: mediaReminderNextReleaseSchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MediaReminderDto = z.infer<typeof mediaReminderDtoSchema>;

export interface EpisodeNumbering {
  seasonNumber: number;
  episodeNumber: number;
}

/**
 * Computes the UTC trigger timestamp for a release date (`YYYY-MM-DD`),
 * day offset (e.g. -1 for 1 day before, 0 for release day, +1 for 1 day after),
 * and user-selected notification time (`HH:MM`).
 */
export function computeReminderTriggerTimestamp(
  releaseDate: string | null | undefined,
  offsetDays: number,
  notifyTime: string,
): Date | null {
  if (!releaseDate || !/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) {
    return null;
  }
  const [y, m, d] = releaseDate.split("-").map(Number) as [number, number, number];
  const [hh, mm] = /^([01]\d|2[0-3]):([0-5]\d)$/.test(notifyTime)
    ? (notifyTime.split(":").map(Number) as [number, number])
    : [9, 0];
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays, hh, mm, 0, 0));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/**
 * Formats one or more episodes into a compact code string (e.g. `S02E05`,
 * `S02E01–E04`, `S02E01–E02, E05`, `S01E10, S02E01`).
 */
export function formatEpisodeRangeCode(episodes: ReadonlyArray<EpisodeNumbering>): string {
  if (episodes.length === 0) return "";

  const unique = new Map<string, EpisodeNumbering>();
  for (const ep of episodes) {
    unique.set(`${ep.seasonNumber}:${ep.episodeNumber}`, ep);
  }
  const sorted = Array.from(unique.values()).sort((a, b) =>
    a.seasonNumber !== b.seasonNumber
      ? a.seasonNumber - b.seasonNumber
      : a.episodeNumber - b.episodeNumber,
  );

  const pad = (n: number) => String(n).padStart(2, "0");

  interface EpisodeRun {
    season: number;
    start: number;
    end: number;
    count: number;
  }

  const runs: EpisodeRun[] = [];
  for (const ep of sorted) {
    const prev = runs[runs.length - 1];
    if (prev && prev.season === ep.seasonNumber && ep.episodeNumber === prev.end + 1) {
      prev.end = ep.episodeNumber;
      prev.count += 1;
    } else {
      runs.push({
        season: ep.seasonNumber,
        start: ep.episodeNumber,
        end: ep.episodeNumber,
        count: 1,
      });
    }
  }

  const formatRuns = (slice: EpisodeRun[]): string => {
    let lastSeason: number | null = null;
    return slice
      .map((run) => {
        const prefix = run.season === lastSeason ? "" : `S${pad(run.season)}`;
        lastSeason = run.season;
        return run.start === run.end
          ? `${prefix}E${pad(run.start)}`
          : `${prefix}E${pad(run.start)}–E${pad(run.end)}`;
      })
      .join(", ");
  };

  if (runs.length <= 3) {
    return formatRuns(runs);
  }

  const visible = runs.slice(0, 2);
  const remaining = runs.slice(2).reduce((sum, r) => sum + r.count, 0);
  return `${formatRuns(visible)} +${remaining}`;
}
