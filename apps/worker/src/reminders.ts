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
  withSystemBypassRls,
} from "@oryven/database";
import {
  computeReminderTriggerTimestamp,
  formatEpisodeRangeCode,
  translateFromDictionaries,
} from "@oryven/shared";
import { and, eq, gte, inArray, isNotNull } from "drizzle-orm";

export { computeReminderTriggerTimestamp };

export interface ReminderEpisodeSummary {
  seasonNumber: number;
  episodeNumber: number;
  name?: string | null;
}

export interface ReminderFormatInput {
  mediaTitle: string;
  mediaType: string;
  scope: "media" | "season" | "episode";
  seasonNumber?: number | null;
  episode?: ReminderEpisodeSummary | null;
  episodes?: ReadonlyArray<ReminderEpisodeSummary> | null;
  note?: string | null;
  locale?: string | null;
}

export function resolveReminderTriggerTimestamp(params: {
  remindAt?: Date | null;
  releaseDate?: string | null;
  offsetDays: number;
  notifyTime: string;
}): Date | null {
  if (params.remindAt) {
    return params.remindAt;
  }
  return computeReminderTriggerTimestamp(params.releaseDate, params.offsetDays, params.notifyTime);
}

function normalizeEpisodeBatch(input: ReminderFormatInput): ReminderEpisodeSummary[] {
  const raw =
    input.episodes && input.episodes.length > 0
      ? input.episodes
      : input.episode
        ? [input.episode]
        : [];
  return [...raw].sort((a, b) =>
    a.seasonNumber !== b.seasonNumber
      ? a.seasonNumber - b.seasonNumber
      : a.episodeNumber - b.episodeNumber,
  );
}

export function formatReminderTargetLabel(input: ReminderFormatInput): string {
  const locale = input.locale?.trim() || "en";
  const batch = normalizeEpisodeBatch(input);
  if (batch.length > 1) {
    const code = formatEpisodeRangeCode(batch);
    const multiLabel =
      translateFromDictionaries("reminders.multiEpisodeLabel", locale, {
        code,
        count: batch.length,
      }) ?? `${code} (${batch.length} episodes)`;
    return `${input.mediaTitle} · ${multiLabel}`;
  }
  const single = batch[0];
  if (batch.length === 1 && single) {
    const s = String(single.seasonNumber).padStart(2, "0");
    const e = String(single.episodeNumber).padStart(2, "0");
    const epCode = `S${s}E${e}`;
    return single.name?.trim()
      ? `${input.mediaTitle} · ${epCode} — ${single.name.trim()}`
      : `${input.mediaTitle} · ${epCode}`;
  }
  if (input.scope === "season" && input.seasonNumber !== null && input.seasonNumber !== undefined) {
    const seasonLabel =
      translateFromDictionaries("reminders.scopeSeasonLabel", locale, {
        season: input.seasonNumber,
      }) ?? `Season ${input.seasonNumber}`;
    return `${input.mediaTitle} · ${seasonLabel}`;
  }
  return input.mediaTitle;
}

const MAX_LISTED_BATCH_EPISODES = 6;

export function formatReminderNotificationContent(input: ReminderFormatInput): {
  targetLabel: string;
  title: string;
  message: string;
} {
  const locale = input.locale?.trim() || "en";
  const batch = normalizeEpisodeBatch(input);
  const targetLabel = formatReminderTargetLabel(input);
  const title =
    translateFromDictionaries("notificationsInbox.typeMediaReminder", locale, {
      title: targetLabel,
    }) ?? `Reminder: ${targetLabel}`;

  let defaultBody: string;
  if (batch.length > 1) {
    const listed = batch.slice(0, MAX_LISTED_BATCH_EPISODES).map((ep) => {
      const s = String(ep.seasonNumber).padStart(2, "0");
      const e = String(ep.episodeNumber).padStart(2, "0");
      const epCode = `S${s}E${e}`;
      return ep.name?.trim() ? `${epCode} — ${ep.name.trim()}` : epCode;
    });
    const remaining = batch.length - listed.length;
    if (remaining > 0) {
      const moreLabel =
        translateFromDictionaries("reminders.multiEpisodeMore", locale, { count: remaining }) ??
        `+${remaining} more`;
      listed.push(moreLabel);
    }
    const episodesText = listed.join(", ");
    defaultBody =
      translateFromDictionaries("reminders.multiEpisodeBody", locale, {
        count: batch.length,
        episodes: episodesText,
      }) ?? `${batch.length} new episodes releasing: ${episodesText}`;
  } else {
    defaultBody =
      translateFromDictionaries("reminders.notificationDefaultBody", locale, {
        title: targetLabel,
      }) ?? `New release reminder for ${targetLabel}.`;
  }

  const message = input.note?.trim() ? input.note.trim() : defaultBody;
  return { targetLabel, title, message };
}

/**
 * Release-driven reminder dispatcher:
 * - Movie (`scope="media"`, `mediaType="movie"`): triggers when `releaseDate + offsetDays @ notifyTime <= now`,
 *   records delivery under key `"movie"`, and marks the reminder `sent`.
 * - Single Episode (`scope="episode"`): triggers when `episode.airDate + offsetDays @ notifyTime <= now`,
 *   records delivery under key `episode.id`, and marks the reminder `sent`.
 * - Whole Season (`scope="season"`) & Whole Series (`scope="media"`, `mediaType="tv_show"`):
 *   continuously monitors episodes airing on/after the reminder creation date; all due undelivered
 *   episodes for the same reminder are atomically claimed in `media_reminder_deliveries` and
 *   coalesced into a single notification (preventing spam when multiple episodes drop together).
 */
export async function dispatchDueMediaReminders(
  db: OryvenDatabase,
  logger: Logger,
  now = new Date(),
): Promise<number> {
  return withSystemBypassRls(db, async (tx) => {
    const activeReminders = await tx
      .select({
        reminder: mediaReminders,
        media: {
          id: mediaItems.id,
          title: mediaItems.title,
          mediaType: mediaItems.mediaType,
          releaseDate: mediaItems.releaseDate,
        },
      })
      .from(mediaReminders)
      .innerJoin(mediaItems, eq(mediaReminders.mediaItemId, mediaItems.id))
      .where(eq(mediaReminders.status, "upcoming"));

    if (activeReminders.length === 0) {
      return 0;
    }

    const userIds = Array.from(new Set(activeReminders.map((r) => r.reminder.userId)));
    const tvMediaIds = Array.from(
      new Set(
        activeReminders.filter((r) => r.media.mediaType === "tv_show").map((r) => r.media.id),
      ),
    );

    const [userRows, prefRows, channelRows, tvEpisodeRows] = await Promise.all([
      tx
        .select({ id: users.id, locale: users.locale })
        .from(users)
        .where(inArray(users.id, userIds)),
      tx
        .select({
          userId: userNotificationPreferences.userId,
          notifyReminders: userNotificationPreferences.notifyReminders,
        })
        .from(userNotificationPreferences)
        .where(inArray(userNotificationPreferences.userId, userIds)),
      tx
        .select()
        .from(notificationChannels)
        .where(
          and(
            inArray(notificationChannels.userId, userIds),
            eq(notificationChannels.enabled, true),
          ),
        ),
      tvMediaIds.length > 0
        ? tx
            .select({
              id: tvEpisodes.id,
              mediaItemId: tvEpisodes.mediaItemId,
              seasonNumber: tvEpisodes.seasonNumber,
              episodeNumber: tvEpisodes.episodeNumber,
              name: tvEpisodes.name,
              airDate: tvEpisodes.airDate,
            })
            .from(tvEpisodes)
            .where(
              and(
                inArray(tvEpisodes.mediaItemId, tvMediaIds),
                gte(tvEpisodes.seasonNumber, 1),
                isNotNull(tvEpisodes.airDate),
              ),
            )
        : Promise.resolve([]),
    ]);

    const userLocaleById = new Map(userRows.map((u) => [u.id, u.locale]));
    const notifyRemindersByUser = new Map(prefRows.map((p) => [p.userId, p.notifyReminders]));
    const channelsByUser = new Map<string, typeof channelRows>();
    for (const ch of channelRows) {
      const list = channelsByUser.get(ch.userId) ?? [];
      list.push(ch);
      channelsByUser.set(ch.userId, list);
    }

    const episodesByShow = new Map<string, typeof tvEpisodeRows>();
    for (const ep of tvEpisodeRows) {
      const list = episodesByShow.get(ep.mediaItemId) ?? [];
      list.push(ep);
      episodesByShow.set(ep.mediaItemId, list);
    }

    let deliveredCount = 0;

    type DueEpisodeRow = {
      id: string;
      seasonNumber: number;
      episodeNumber: number;
      name: string;
    };

    const deliverBatch = async (params: {
      reminder: typeof mediaReminders.$inferSelect;
      media: { id: string; title: string; mediaType: string };
      deliveries: Array<{ deliveryKey: string; tvEpisodeId: string | null }>;
      episodes: DueEpisodeRow[];
      markReminderSent: boolean;
    }): Promise<boolean> => {
      if (params.deliveries.length === 0) {
        return false;
      }

      const inserted = await tx
        .insert(mediaReminderDeliveries)
        .values(
          params.deliveries.map((d) => ({
            reminderId: params.reminder.id,
            tvEpisodeId: d.tvEpisodeId,
            deliveryKey: d.deliveryKey,
          })),
        )
        .onConflictDoNothing({
          target: [mediaReminderDeliveries.reminderId, mediaReminderDeliveries.deliveryKey],
        })
        .returning({ deliveryKey: mediaReminderDeliveries.deliveryKey });

      if (inserted.length === 0) {
        return false;
      }

      const claimedKeySet = new Set(inserted.map((row) => row.deliveryKey));
      const claimedEpisodes = params.episodes
        .filter((ep) => claimedKeySet.has(ep.id))
        .sort((a, b) =>
          a.seasonNumber !== b.seasonNumber
            ? a.seasonNumber - b.seasonNumber
            : a.episodeNumber - b.episodeNumber,
        );

      const allowReminders = notifyRemindersByUser.get(params.reminder.userId) ?? true;
      if (allowReminders) {
        const locale = userLocaleById.get(params.reminder.userId) ?? "en";
        const scope =
          params.reminder.scope === "season" || params.reminder.scope === "episode"
            ? params.reminder.scope
            : ("media" as const);
        const singleEpisode = claimedEpisodes.length === 1 ? (claimedEpisodes[0] ?? null) : null;
        const { targetLabel, title, message } = formatReminderNotificationContent({
          mediaTitle: params.media.title,
          mediaType: params.media.mediaType,
          scope,
          seasonNumber: params.reminder.seasonNumber,
          episode: singleEpisode,
          episodes: claimedEpisodes.length > 1 ? claimedEpisodes : null,
          note: params.reminder.note,
          locale,
        });

        const linkPath =
          params.media.mediaType === "tv_show"
            ? `/tv/${params.media.id}`
            : `/movies/${params.media.id}`;

        await tx.insert(userNotifications).values({
          userId: params.reminder.userId,
          actorId: null,
          type: "media_reminder",
          targetType: singleEpisode ? "tv_episode" : "media_item",
          targetId: singleEpisode?.id ?? params.media.id,
          title: "",
          titleParams: { title: targetLabel },
          body: message.slice(0, 500),
          linkPath,
        });

        const userChannels = channelsByUser.get(params.reminder.userId) ?? [];
        const targetChannels = params.reminder.channelId
          ? userChannels.filter((ch) => ch.id === params.reminder.channelId)
          : userChannels;

        for (const ch of targetChannels) {
          await tx.insert(jobQueue).values({
            type: "notification.deliver",
            status: "pending",
            payload: {
              channelId: ch.id,
              provider: ch.provider,
              config: ch.configJson,
              title,
              message,
            },
          });
        }
      }

      if (params.markReminderSent) {
        await tx
          .update(mediaReminders)
          .set({ status: "sent", sentAt: now, updatedAt: now })
          .where(eq(mediaReminders.id, params.reminder.id));
      } else {
        await tx
          .update(mediaReminders)
          .set({ sentAt: now, updatedAt: now })
          .where(eq(mediaReminders.id, params.reminder.id));
      }

      deliveredCount += 1;
      return true;
    };

    for (const { reminder, media } of activeReminders) {
      const offsetDays = reminder.offsetDays ?? 0;
      const notifyTime = reminder.notifyTime ?? "09:00";

      // 0. Explicit scheduled remindAt always takes precedence over release-date triggers
      if (reminder.remindAt) {
        if (reminder.remindAt <= now) {
          const ep =
            reminder.scope === "episode" && reminder.tvEpisodeId
              ? ((episodesByShow.get(media.id) ?? []).find((e) => e.id === reminder.tvEpisodeId) ??
                null)
              : null;
          await deliverBatch({
            reminder,
            media,
            deliveries: [
              {
                deliveryKey: ep?.id ?? (media.mediaType === "movie" ? "movie" : "scheduled"),
                tvEpisodeId: ep?.id ?? null,
              },
            ],
            episodes: ep ? [ep] : [],
            markReminderSent: true,
          });
        }
        continue;
      }

      // 1. Movie release reminder (one-shot on releaseDate + offsetDays @ notifyTime)
      if (media.mediaType === "movie") {
        const triggerAt = computeReminderTriggerTimestamp(
          media.releaseDate,
          offsetDays,
          notifyTime,
        );
        if (triggerAt && triggerAt <= now) {
          await deliverBatch({
            reminder,
            media,
            deliveries: [{ deliveryKey: "movie", tvEpisodeId: null }],
            episodes: [],
            markReminderSent: true,
          });
        }
        continue;
      }

      // 2. Single TV episode reminder (one-shot on episode.airDate + offsetDays @ notifyTime)
      const showEpisodes = episodesByShow.get(media.id) ?? [];
      if (reminder.scope === "episode" && reminder.tvEpisodeId) {
        const ep = showEpisodes.find((e) => e.id === reminder.tvEpisodeId);
        if (!ep?.airDate) continue;
        const triggerAt = computeReminderTriggerTimestamp(ep.airDate, offsetDays, notifyTime);
        if (triggerAt && triggerAt <= now) {
          await deliverBatch({
            reminder,
            media,
            deliveries: [{ deliveryKey: ep.id, tvEpisodeId: ep.id }],
            episodes: [ep],
            markReminderSent: true,
          });
        }
        continue;
      }

      // 3. Whole Season or Whole Series reminder (continuous: coalesces all due episodes into 1 notification)
      const createdDateIso = reminder.createdAt.toISOString().slice(0, 10);
      const dueEpisodes = showEpisodes
        .filter((ep) => {
          if (!ep.airDate || ep.airDate < createdDateIso) return false;
          if (
            reminder.scope === "season" &&
            reminder.seasonNumber !== null &&
            ep.seasonNumber !== reminder.seasonNumber
          ) {
            return false;
          }
          const triggerAt = computeReminderTriggerTimestamp(ep.airDate, offsetDays, notifyTime);
          return triggerAt !== null && triggerAt <= now;
        })
        .sort((a, b) =>
          a.seasonNumber !== b.seasonNumber
            ? a.seasonNumber - b.seasonNumber
            : a.episodeNumber - b.episodeNumber,
        );

      if (dueEpisodes.length > 0) {
        await deliverBatch({
          reminder,
          media,
          deliveries: dueEpisodes.map((ep) => ({ deliveryKey: ep.id, tvEpisodeId: ep.id })),
          episodes: dueEpisodes,
          markReminderSent: false,
        });
      }
    }

    if (deliveredCount > 0) {
      logger.info("worker.reminders.dispatched", { count: deliveredCount });
    }
    return deliveredCount;
  });
}
