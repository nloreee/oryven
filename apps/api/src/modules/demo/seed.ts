import type { Logger } from "@oryven/config";
import {
  collectionItems,
  collections,
  instanceState,
  mediaActivity,
  mediaExternalIds,
  mediaGenres,
  mediaItemGenres,
  mediaItems,
  mediaReminders,
  movieDetails,
  type OryvenDatabase,
  type OryvenTransaction,
  pollOptions,
  polls,
  reviews,
  tvEpisodes,
  tvSeasons,
  tvShowDetails,
  userFollows,
  userMedia,
  userPrivacySettings,
  userSessions,
  users,
  withSystemBypassRls,
} from "@oryven/database";
import { CURRENT_TERMS_VERSION } from "@oryven/shared";
import { and, asc, eq, inArray, like, lt } from "drizzle-orm";
import type { AuthenticatedUser } from "../../types.ts";
import { generateRandomToken, sha256Hex } from "../auth/crypto.ts";
import {
  type DemoCatalogSnapshot,
  type DemoSnapshotMovie,
  type DemoSnapshotTvShow,
  synthesizeSeasonEpisodes,
} from "./snapshot-types.ts";

export type DemoPersona = "alex" | "maya";

export const DEMO_GUEST_PREFIX = "demo_guest_";
const TEMPLATE_USERNAMES: Record<DemoPersona, string> = {
  alex: "demo_tpl_alex",
  maya: "demo_tpl_maya",
};
const PERSONA_DISPLAY_NAMES: Record<DemoPersona, string> = {
  alex: "Alex Rivera (Demo)",
  maya: "Maya Chen (Demo · Admin)",
};

interface SeedState {
  lastResetAt: string | null;
  lastResetOk: boolean;
  lastResetDurationMs: number | null;
  seededCatalogCount: number;
}

const seedState: SeedState = {
  lastResetAt: null,
  lastResetOk: false,
  lastResetDurationMs: null,
  seededCatalogCount: 0,
};

export function getDemoSeedState(): SeedState {
  return { ...seedState };
}

function daysFromNowDateString(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function daysAgoDate(offsetDays: number): Date {
  return new Date(Date.now() - offsetDays * 86_400_000);
}

async function upsertGenre(tx: OryvenTransaction, slug: string, name: string): Promise<string> {
  const existing = await tx
    .select({ id: mediaGenres.id })
    .from(mediaGenres)
    .where(eq(mediaGenres.slug, slug))
    .limit(1);
  if (existing[0]) return existing[0].id;
  const inserted = await tx
    .insert(mediaGenres)
    .values({ slug, name })
    .onConflictDoNothing()
    .returning({ id: mediaGenres.id });
  if (inserted[0]) return inserted[0].id;
  const retry = await tx
    .select({ id: mediaGenres.id })
    .from(mediaGenres)
    .where(eq(mediaGenres.slug, slug))
    .limit(1);
  if (!retry[0]) throw new Error(`Failed to upsert genre ${slug}`);
  return retry[0].id;
}

async function upsertMovieFromSnapshot(
  tx: OryvenTransaction,
  movie: DemoSnapshotMovie,
  overrideReleaseDate?: string,
): Promise<string> {
  const existing = await tx
    .select({ mediaItemId: mediaExternalIds.mediaItemId })
    .from(mediaExternalIds)
    .where(
      and(
        eq(mediaExternalIds.provider, "tmdb"),
        eq(mediaExternalIds.namespace, "movie"),
        eq(mediaExternalIds.externalId, movie.tmdbId),
      ),
    )
    .limit(1);

  const releaseDate = overrideReleaseDate ?? movie.releaseDate;

  let mediaItemId: string;
  if (existing[0]) {
    mediaItemId = existing[0].mediaItemId;
    await tx
      .update(mediaItems)
      .set({
        title: movie.title,
        originalTitle: movie.originalTitle,
        overview: movie.overview,
        releaseDate,
        posterUrl: movie.posterUrl,
        backdropUrl: movie.backdropUrl,
        updatedAt: new Date(),
      })
      .where(eq(mediaItems.id, mediaItemId));
  } else {
    const [inserted] = await tx
      .insert(mediaItems)
      .values({
        mediaType: "movie",
        title: movie.title,
        originalTitle: movie.originalTitle,
        overview: movie.overview,
        releaseDate,
        posterUrl: movie.posterUrl,
        backdropUrl: movie.backdropUrl,
      })
      .returning({ id: mediaItems.id });
    if (!inserted) throw new Error("Failed to insert media item");
    mediaItemId = inserted.id;

    await tx
      .insert(mediaExternalIds)
      .values({
        mediaItemId,
        provider: "tmdb",
        namespace: "movie",
        externalId: movie.tmdbId,
      })
      .onConflictDoNothing();
  }

  await tx
    .insert(movieDetails)
    .values({
      mediaItemId,
      runtimeMinutes: movie.runtimeMinutes,
      tagline: movie.tagline,
      status: movie.status,
      imdbId: movie.imdbId,
    })
    .onConflictDoUpdate({
      target: movieDetails.mediaItemId,
      set: {
        runtimeMinutes: movie.runtimeMinutes,
        tagline: movie.tagline,
        status: movie.status,
        imdbId: movie.imdbId,
        updatedAt: new Date(),
      },
    });

  for (const genre of movie.genres) {
    const genreId = await upsertGenre(tx, genre.slug, genre.name);
    await tx.insert(mediaItemGenres).values({ mediaItemId, genreId }).onConflictDoNothing();
  }

  return mediaItemId;
}

async function upsertTvShowFromSnapshot(
  tx: OryvenTransaction,
  show: DemoSnapshotTvShow,
  options?: { upcomingSeasonNumber?: number; upcomingStartOffsetDays?: number },
): Promise<{ mediaItemId: string; episodeIdsBySeason: Map<number, string[]> }> {
  const existing = await tx
    .select({ mediaItemId: mediaExternalIds.mediaItemId })
    .from(mediaExternalIds)
    .where(
      and(
        eq(mediaExternalIds.provider, "tmdb"),
        eq(mediaExternalIds.namespace, "tv"),
        eq(mediaExternalIds.externalId, show.tmdbId),
      ),
    )
    .limit(1);

  let mediaItemId: string;
  if (existing[0]) {
    mediaItemId = existing[0].mediaItemId;
    await tx
      .update(mediaItems)
      .set({
        title: show.title,
        originalTitle: show.originalTitle,
        overview: show.overview,
        releaseDate: show.firstAirDate,
        posterUrl: show.posterUrl,
        backdropUrl: show.backdropUrl,
        updatedAt: new Date(),
      })
      .where(eq(mediaItems.id, mediaItemId));
  } else {
    const [inserted] = await tx
      .insert(mediaItems)
      .values({
        mediaType: "tv_show",
        title: show.title,
        originalTitle: show.originalTitle,
        overview: show.overview,
        releaseDate: show.firstAirDate,
        posterUrl: show.posterUrl,
        backdropUrl: show.backdropUrl,
      })
      .returning({ id: mediaItems.id });
    if (!inserted) throw new Error("Failed to insert media item");
    mediaItemId = inserted.id;

    await tx
      .insert(mediaExternalIds)
      .values({
        mediaItemId,
        provider: "tmdb",
        namespace: "tv",
        externalId: show.tmdbId,
      })
      .onConflictDoNothing();
  }

  await tx
    .insert(tvShowDetails)
    .values({
      mediaItemId,
      firstAirDate: show.firstAirDate,
      lastAirDate: show.lastAirDate,
      numberOfSeasons: show.numberOfSeasons,
      numberOfEpisodes: show.numberOfEpisodes,
      episodeRunTimeMinutes: show.episodeRunTimeMinutes,
      tagline: show.tagline,
      status: show.status,
      inProduction: show.inProduction,
    })
    .onConflictDoUpdate({
      target: tvShowDetails.mediaItemId,
      set: {
        firstAirDate: show.firstAirDate,
        lastAirDate: show.lastAirDate,
        numberOfSeasons: show.numberOfSeasons,
        numberOfEpisodes: show.numberOfEpisodes,
        episodeRunTimeMinutes: show.episodeRunTimeMinutes,
        tagline: show.tagline,
        status: show.status,
        inProduction: show.inProduction,
        updatedAt: new Date(),
      },
    });

  for (const genre of show.genres) {
    const genreId = await upsertGenre(tx, genre.slug, genre.name);
    await tx.insert(mediaItemGenres).values({ mediaItemId, genreId }).onConflictDoNothing();
  }

  const episodeIdsBySeason = new Map<number, string[]>();

  for (const season of show.seasons) {
    const isUpcomingSeason = options?.upcomingSeasonNumber === season.seasonNumber;
    const seasonAirDate = isUpcomingSeason
      ? daysFromNowDateString(options?.upcomingStartOffsetDays ?? 3)
      : season.airDate;

    const existingSeason = await tx
      .select({ id: tvSeasons.id })
      .from(tvSeasons)
      .where(
        and(
          eq(tvSeasons.mediaItemId, mediaItemId),
          eq(tvSeasons.seasonNumber, season.seasonNumber),
        ),
      )
      .limit(1);

    let seasonId: string;
    if (existingSeason[0]) {
      seasonId = existingSeason[0].id;
      await tx
        .update(tvSeasons)
        .set({
          name: season.name,
          overview: season.overview,
          airDate: seasonAirDate,
          posterUrl: season.posterUrl ?? show.posterUrl,
          episodeCount: season.episodeCount,
        })
        .where(eq(tvSeasons.id, seasonId));
    } else {
      const [insertedSeason] = await tx
        .insert(tvSeasons)
        .values({
          mediaItemId,
          seasonNumber: season.seasonNumber,
          tmdbSeasonId: season.tmdbSeasonId,
          name: season.name,
          overview: season.overview,
          airDate: seasonAirDate,
          posterUrl: season.posterUrl ?? show.posterUrl,
          episodeCount: season.episodeCount,
        })
        .returning({ id: tvSeasons.id });
      if (!insertedSeason) throw new Error(`Failed to insert season ${season.seasonNumber}`);
      seasonId = insertedSeason.id;
    }

    const rawEpisodes =
      show.seasonEpisodes?.[String(season.seasonNumber)] ??
      synthesizeSeasonEpisodes(show, { ...season, airDate: seasonAirDate });

    const epIds: string[] = [];
    for (let i = 0; i < rawEpisodes.length; i++) {
      const ep = rawEpisodes[i];
      if (!ep) continue;
      const epAirDate = isUpcomingSeason
        ? daysFromNowDateString((options?.upcomingStartOffsetDays ?? 3) + i * 7)
        : ep.airDate;

      const existingEp = await tx
        .select({ id: tvEpisodes.id })
        .from(tvEpisodes)
        .where(
          and(
            eq(tvEpisodes.mediaItemId, mediaItemId),
            eq(tvEpisodes.seasonNumber, ep.seasonNumber),
            eq(tvEpisodes.episodeNumber, ep.episodeNumber),
          ),
        )
        .limit(1);

      if (existingEp[0]) {
        epIds.push(existingEp[0].id);
        if (isUpcomingSeason) {
          await tx
            .update(tvEpisodes)
            .set({ airDate: epAirDate })
            .where(eq(tvEpisodes.id, existingEp[0].id));
        }
      } else {
        const [insertedEp] = await tx
          .insert(tvEpisodes)
          .values({
            mediaItemId,
            seasonId,
            tmdbEpisodeId: ep.tmdbEpisodeId,
            seasonNumber: ep.seasonNumber,
            episodeNumber: ep.episodeNumber,
            name: ep.name,
            overview: ep.overview,
            airDate: epAirDate,
            runtimeMinutes: ep.runtimeMinutes,
            stillUrl: ep.stillUrl,
          })
          .returning({ id: tvEpisodes.id });
        if (!insertedEp) {
          throw new Error(`Failed to insert episode S${ep.seasonNumber}E${ep.episodeNumber}`);
        }
        epIds.push(insertedEp.id);
      }
    }
    episodeIdsBySeason.set(season.seasonNumber, epIds);
  }

  return { mediaItemId, episodeIdsBySeason };
}

async function upsertAnimeFromSnapshot(
  tx: OryvenTransaction,
  anime: DemoCatalogSnapshot["anime"][number],
): Promise<{ mediaItemId: string; episodeIds: string[] }> {
  const existing = await tx
    .select({ mediaItemId: mediaExternalIds.mediaItemId })
    .from(mediaExternalIds)
    .where(
      and(
        eq(mediaExternalIds.provider, "anilist"),
        eq(mediaExternalIds.namespace, "anime"),
        eq(mediaExternalIds.externalId, anime.anilistId),
      ),
    )
    .limit(1);

  let mediaItemId: string;
  if (existing[0]) {
    mediaItemId = existing[0].mediaItemId;
    await tx
      .update(mediaItems)
      .set({
        mediaType: "tv_show",
        title: anime.title,
        originalTitle: anime.originalTitle,
        overview: anime.overview,
        releaseDate: anime.releaseDate,
        posterUrl: anime.posterUrl,
        backdropUrl: anime.backdropUrl,
        updatedAt: new Date(),
      })
      .where(eq(mediaItems.id, mediaItemId));
  } else {
    const [inserted] = await tx
      .insert(mediaItems)
      .values({
        mediaType: "tv_show",
        title: anime.title,
        originalTitle: anime.originalTitle,
        overview: anime.overview,
        releaseDate: anime.releaseDate,
        posterUrl: anime.posterUrl,
        backdropUrl: anime.backdropUrl,
      })
      .returning({ id: mediaItems.id });
    if (!inserted) throw new Error("Failed to insert media item");
    mediaItemId = inserted.id;

    await tx
      .insert(mediaExternalIds)
      .values({
        mediaItemId,
        provider: "anilist",
        namespace: "anime",
        externalId: anime.anilistId,
      })
      .onConflictDoNothing();
  }

  await tx
    .insert(tvShowDetails)
    .values({
      mediaItemId,
      firstAirDate: anime.releaseDate,
      lastAirDate: anime.releaseDate,
      numberOfSeasons: 1,
      numberOfEpisodes: anime.episodes ?? 12,
      episodeRunTimeMinutes: anime.durationMinutes ?? 24,
      status: anime.status,
      inProduction: false,
    })
    .onConflictDoNothing();

  for (const gName of anime.genres) {
    const slug = gName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!slug) continue;
    const genreId = await upsertGenre(tx, slug, gName);
    await tx.insert(mediaItemGenres).values({ mediaItemId, genreId }).onConflictDoNothing();
  }

  const existingSeason = await tx
    .select({ id: tvSeasons.id })
    .from(tvSeasons)
    .where(and(eq(tvSeasons.mediaItemId, mediaItemId), eq(tvSeasons.seasonNumber, 1)))
    .limit(1);

  let seasonId: string;
  if (existingSeason[0]) {
    seasonId = existingSeason[0].id;
  } else {
    const [insertedSeason] = await tx
      .insert(tvSeasons)
      .values({
        mediaItemId,
        seasonNumber: 1,
        name: "Season 1",
        overview: anime.overview,
        airDate: anime.releaseDate,
        posterUrl: anime.posterUrl,
        episodeCount: Math.min(anime.episodes ?? 12, 12),
      })
      .returning({ id: tvSeasons.id });
    if (!insertedSeason) throw new Error(`Failed to insert anime season for ${anime.anilistId}`);
    seasonId = insertedSeason.id;
  }

  const epIds: string[] = [];
  const epCount = Math.min(anime.episodes ?? 12, 12);
  for (let ep = 1; ep <= epCount; ep++) {
    const existingEp = await tx
      .select({ id: tvEpisodes.id })
      .from(tvEpisodes)
      .where(
        and(
          eq(tvEpisodes.mediaItemId, mediaItemId),
          eq(tvEpisodes.seasonNumber, 1),
          eq(tvEpisodes.episodeNumber, ep),
        ),
      )
      .limit(1);
    if (existingEp[0]) {
      epIds.push(existingEp[0].id);
    } else {
      const [insertedEp] = await tx
        .insert(tvEpisodes)
        .values({
          mediaItemId,
          seasonId,
          seasonNumber: 1,
          episodeNumber: ep,
          name: `Episode ${ep}`,
          overview: `Episode ${ep} of ${anime.title}.`,
          airDate: anime.releaseDate,
          runtimeMinutes: anime.durationMinutes ?? 24,
          stillUrl: anime.backdropUrl,
        })
        .returning({ id: tvEpisodes.id });
      if (!insertedEp)
        throw new Error(`Failed to insert anime episode ${ep} for ${anime.anilistId}`);
      epIds.push(insertedEp.id);
    }
  }

  return { mediaItemId, episodeIds: epIds };
}

async function upsertSeedUser(
  tx: OryvenTransaction,
  spec: {
    username: string;
    displayName: string;
    bio: string;
    isPublicNpc: boolean;
  },
): Promise<string> {
  const existing = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, spec.username))
    .limit(1);

  let userId: string;
  if (existing[0]) {
    userId = existing[0].id;
    await tx
      .update(users)
      .set({
        displayName: spec.displayName,
        isActive: true,
        usernameConfirmed: true,
        approvalStatus: "approved",
        termsAcceptedVersion: CURRENT_TERMS_VERSION,
        termsAcceptedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  } else {
    const [inserted] = await tx
      .insert(users)
      .values({
        username: spec.username,
        displayName: spec.displayName,
        role: "USER",
        isActive: true,
        usernameConfirmed: true,
        approvalStatus: "approved",
        termsAcceptedVersion: CURRENT_TERMS_VERSION,
        termsAcceptedAt: new Date(),
        locale: "en",
      })
      .returning({ id: users.id });
    if (!inserted) throw new Error(`Failed to insert seed user ${spec.username}`);
    userId = inserted.id;
  }

  const vis = spec.isPublicNpc ? "community" : "private";
  await tx
    .insert(userPrivacySettings)
    .values({
      userId,
      bio: spec.bio,
      profileVisibility: vis,
      libraryVisibility: vis,
      activityVisibility: vis,
      reviewsVisibility: vis,
      listsVisibility: vis,
      autoPublishActivity: spec.isPublicNpc,
      requireFollowApproval: false,
    })
    .onConflictDoUpdate({
      target: userPrivacySettings.userId,
      set: {
        bio: spec.bio,
        profileVisibility: vis,
        libraryVisibility: vis,
        activityVisibility: vis,
        reviewsVisibility: vis,
        listsVisibility: vis,
        autoPublishActivity: spec.isPublicNpc,
        updatedAt: new Date(),
      },
    });

  return userId;
}

/**
 * Idempotently seeds the demo instance:
 * - Marks instance INITIALIZED (no setup screen)
 * - Populates featured movies, TV shows (with upcoming calendar episodes), and anime from the snapshot
 * - Creates 4 fictional Community NPC users with coherent libraries, reviews, collections, polls & follows
 * - Creates 2 template personas (alex, maya) cloned into isolated ephemeral accounts per visitor
 */
export async function seedDemoData(
  db: OryvenDatabase,
  snapshot: DemoCatalogSnapshot,
  logger?: Logger,
): Promise<{ durationMs: number; catalogItems: number }> {
  const startedAt = Date.now();

  const catalogItemsCount = await withSystemBypassRls(db, async (tx) => {
    // 1. Mark instance initialized
    await tx
      .insert(instanceState)
      .values({
        id: 1,
        status: "INITIALIZED",
        registrationMode: "invite_only",
        initializedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: instanceState.id,
        set: {
          status: "INITIALIZED",
          registrationMode: "invite_only",
          setupTokenHash: null,
          updatedAt: new Date(),
        },
      });

    // 2. Upsert featured movies (top 16 from snapshot, with Dune: Messiah set to upcoming +14d for Calendar)
    const featuredMovies = snapshot.movies.slice(0, 21);
    const movieIdMap = new Map<string, string>();
    for (const movie of featuredMovies) {
      const overrideDate = movie.tmdbId === "1368166" ? daysFromNowDateString(14) : undefined;
      const id = await upsertMovieFromSnapshot(tx, movie, overrideDate);
      movieIdMap.set(movie.tmdbId, id);
    }

    // 3. Upsert featured TV shows (with Fallout S2 & Severance S2 having upcoming calendar episodes!)
    const featuredTv = snapshot.tvShows.slice(0, 10);
    const tvMap = new Map<
      string,
      { mediaItemId: string; episodeIdsBySeason: Map<number, string[]> }
    >();
    for (const show of featuredTv) {
      const upcomingOpts =
        show.tmdbId === "106379"
          ? { upcomingSeasonNumber: 2, upcomingStartOffsetDays: 3 }
          : show.tmdbId === "95396"
            ? { upcomingSeasonNumber: 2, upcomingStartOffsetDays: -14 }
            : undefined;
      const res = await upsertTvShowFromSnapshot(tx, show, upcomingOpts);
      tvMap.set(show.tmdbId, res);
    }

    // 4. Upsert featured anime
    const featuredAnime = snapshot.anime.slice(0, 8);
    const animeMap = new Map<string, { mediaItemId: string; episodeIds: string[] }>();
    for (const a of featuredAnime) {
      const res = await upsertAnimeFromSnapshot(tx, a);
      animeMap.set(a.anilistId, res);
    }

    // 5. Upsert Community NPCs (fictional users)
    const marcoId = await upsertSeedUser(tx, {
      username: "marco_cine",
      displayName: "Marco Conti",
      bio: "Sci-fi and neo-noir enthusiast. Tracking cinema since 2018.",
      isPublicNpc: true,
    });
    const elenaId = await upsertSeedUser(tx, {
      username: "elena_series",
      displayName: "Elena Moretti",
      bio: "Prestige TV, slow-burn thrillers, and Sunday night premieres.",
      isPublicNpc: true,
    });
    const kenjiId = await upsertSeedUser(tx, {
      username: "kenji_anime",
      displayName: "Kenji Sato",
      bio: "Seasonal anime, Studio Ghibli rewatches, and soundtrack nerd.",
      isPublicNpc: true,
    });
    const sofiaId = await upsertSeedUser(tx, {
      username: "sofia_scifi",
      displayName: "Sofia Lindqvist",
      bio: "Hard sci-fi, architectural cinematography, and cozy indie films.",
      isPublicNpc: true,
    });

    // Template personas (kept private so templates themselves never duplicate in Community)
    const tplAlexId = await upsertSeedUser(tx, {
      username: TEMPLATE_USERNAMES.alex,
      displayName: PERSONA_DISPLAY_NAMES.alex,
      bio: "Demo sandbox explorer — sci-fi, prestige TV, and weekend anime.",
      isPublicNpc: false,
    });
    const tplMayaId = await upsertSeedUser(tx, {
      username: TEMPLATE_USERNAMES.maya,
      displayName: PERSONA_DISPLAY_NAMES.maya,
      bio: "Demo sandbox explorer — anime classics, mystery thrillers, and cinema.",
      isPublicNpc: false,
    });

    const m = (tmdbId: string) => movieIdMap.get(tmdbId);
    const tv = (tmdbId: string) => tvMap.get(tmdbId);
    const an = (anilistId: string) => animeMap.get(anilistId);

    // Helper to reset a seed user's library, activity, collections, reminders, reviews
    const resetUserContent = async (uid: string) => {
      await tx.delete(mediaReminders).where(eq(mediaReminders.userId, uid));
      await tx.delete(collectionItems).where(eq(collectionItems.userId, uid));
      await tx.delete(collections).where(eq(collections.userId, uid));
      await tx.delete(mediaActivity).where(eq(mediaActivity.userId, uid));
      await tx.delete(reviews).where(eq(reviews.userId, uid));
      await tx.delete(userMedia).where(eq(userMedia.userId, uid));
      await tx.delete(userFollows).where(eq(userFollows.followerId, uid));
    };

    // Seed NPCs
    for (const npcId of [marcoId, elenaId, kenjiId, sofiaId, tplAlexId, tplMayaId]) {
      await resetUserContent(npcId);
    }

    // NPC follows
    const npcFollowPairs: Array<[string, string]> = [
      [marcoId, elenaId],
      [marcoId, sofiaId],
      [elenaId, marcoId],
      [elenaId, kenjiId],
      [kenjiId, sofiaId],
      [sofiaId, marcoId],
    ];
    for (const [followerId, followingId] of npcFollowPairs) {
      await tx
        .insert(userFollows)
        .values({ followerId, followingId, status: "accepted" })
        .onConflictDoNothing();
    }

    // Helper to add a library item + optional watch activity
    const addEntry = async (
      uid: string,
      mediaItemId: string | undefined,
      status: "planned" | "in_progress" | "completed" | "paused" | "dropped",
      opts?: {
        rating?: string;
        inWatchlist?: boolean;
        notes?: string;
        watchedDaysAgo?: number;
        episodeIdsToWatch?: string[];
      },
    ) => {
      if (!mediaItemId) return;
      await tx
        .insert(userMedia)
        .values({
          userId: uid,
          mediaItemId,
          status,
          inWatchlist: opts?.inWatchlist ?? status === "planned",
          rating: opts?.rating ?? null,
          notes: opts?.notes ?? null,
        })
        .onConflictDoNothing();

      if (opts?.episodeIdsToWatch && opts.episodeIdsToWatch.length > 0) {
        for (let i = 0; i < opts.episodeIdsToWatch.length; i++) {
          const tvEpisodeId = opts.episodeIdsToWatch[i];
          if (!tvEpisodeId) continue;
          await tx.insert(mediaActivity).values({
            userId: uid,
            mediaItemId,
            tvEpisodeId,
            watchedAt: daysAgoDate(Math.max(1, (opts.watchedDaysAgo ?? 10) - i)),
            watchedTimeKnown: true,
            isRewatch: false,
            source: "demo-seed",
          });
        }
      } else if (status === "completed") {
        await tx.insert(mediaActivity).values({
          userId: uid,
          mediaItemId,
          watchedAt: daysAgoDate(opts?.watchedDaysAgo ?? 5),
          watchedTimeKnown: true,
          isRewatch: false,
          source: "demo-seed",
        });
      }
    };

    // --- Seed Marco (Sci-Fi & Cinema NPC) ---
    await addEntry(marcoId, m("693134"), "completed", { rating: "9.5", watchedDaysAgo: 2 });
    await addEntry(marcoId, m("335984"), "completed", { rating: "9.0", watchedDaysAgo: 6 });
    await addEntry(marcoId, m("157336"), "completed", { rating: "9.5", watchedDaysAgo: 12 });
    await addEntry(marcoId, m("329865"), "completed", { rating: "8.5", watchedDaysAgo: 18 });
    const dune2Id = m("693134");
    if (dune2Id) {
      await tx.insert(reviews).values({
        userId: marcoId,
        mediaItemId: dune2Id,
        rating: "9.5",
        body: "Monolithic sound design and scale. Denis Villeneuve turns Arrakis into an unforgettable theatrical experience.",
        containsSpoilers: false,
        visibility: "community",
      });
    }

    // --- Seed Elena (Prestige TV NPC) ---
    const sev = tv("95396");
    const bear = tv("136315");
    const shogun = tv("126308");
    const fallout = tv("106379");
    const dark = tv("70523");
    const arcane = tv("94605");
    const andor = tv("83867");
    const tlou = tv("100088");
    const silo = tv("125988");

    await addEntry(elenaId, sev?.mediaItemId, "in_progress", {
      rating: "9.5",
      episodeIdsToWatch: sev?.episodeIdsBySeason.get(1)?.slice(0, 9),
      watchedDaysAgo: 3,
    });
    await addEntry(elenaId, shogun?.mediaItemId, "completed", {
      rating: "9.0",
      episodeIdsToWatch: shogun?.episodeIdsBySeason.get(1)?.slice(0, 10),
      watchedDaysAgo: 7,
    });
    if (sev?.mediaItemId) {
      await tx.insert(reviews).values({
        userId: elenaId,
        mediaItemId: sev.mediaItemId,
        rating: "9.5",
        body: "Every hallway shot is razor-sharp tension. One of the smartest workplace sci-fi mysteries on television.",
        containsSpoilers: false,
        visibility: "community",
      });
    }

    // --- Seed Kenji (Anime NPC) ---
    const frieren = an("154587");
    const aot = an("16498");
    const vinland = an("101348");
    const steins = an("9253");
    await addEntry(kenjiId, frieren?.mediaItemId, "completed", {
      rating: "9.5",
      episodeIdsToWatch: frieren?.episodeIds.slice(0, 12),
      watchedDaysAgo: 4,
    });
    await addEntry(kenjiId, m("129"), "completed", { rating: "10.0", watchedDaysAgo: 9 });
    if (frieren?.mediaItemId) {
      await tx.insert(reviews).values({
        userId: kenjiId,
        mediaItemId: frieren.mediaItemId,
        rating: "9.5",
        body: "Quiet, melancholic fantasy that lets moments breathe instead of rushing to the next battle.",
        containsSpoilers: false,
        visibility: "community",
      });
    }

    // --- Seed Sofia (Sci-Fi & Indie NPC) ---
    await addEntry(sofiaId, m("496243"), "completed", { rating: "9.5", watchedDaysAgo: 1 });
    await addEntry(sofiaId, m("120467"), "completed", { rating: "9.0", watchedDaysAgo: 8 });
    await addEntry(sofiaId, silo?.mediaItemId, "in_progress", {
      rating: "8.5",
      episodeIdsToWatch: silo?.episodeIdsBySeason.get(1)?.slice(0, 6),
      watchedDaysAgo: 2,
    });

    // Seed one community poll by Elena (if not already present)
    const existingPolls = await tx
      .select({ id: polls.id })
      .from(polls)
      .where(eq(polls.creatorId, elenaId))
      .limit(1);
    if (existingPolls.length === 0) {
      const [poll] = await tx
        .insert(polls)
        .values({
          creatorId: elenaId,
          question: "Best sci-fi series to binge this weekend?",
          description: "Pick your top recommendation for the community watchlist.",
          isAnonymous: false,
          allowMultiple: false,
          allowVoteChange: true,
          resultsVisibility: "always",
        })
        .returning({ id: polls.id });
      if (poll) {
        await tx.insert(pollOptions).values([
          { pollId: poll.id, label: "Severance", position: 0 },
          { pollId: poll.id, label: "Dark", position: 1 },
          { pollId: poll.id, label: "Andor", position: 2 },
          { pollId: poll.id, label: "Silo", position: 3 },
        ]);
      }
    }

    // --- Seed Template Persona: ALEX (Default visitor persona — rich, coherent library) ---
    // Completed movies (8)
    await addEntry(tplAlexId, m("693134"), "completed", {
      rating: "9.5",
      notes: "PRIVATE_DEMO_NOTE: Rewatch in IMAX format if it returns to theaters.",
      watchedDaysAgo: 2,
    });
    await addEntry(tplAlexId, m("872585"), "completed", { rating: "9.0", watchedDaysAgo: 5 });
    await addEntry(tplAlexId, m("157336"), "completed", { rating: "9.5", watchedDaysAgo: 11 });
    await addEntry(tplAlexId, m("27205"), "completed", { rating: "9.0", watchedDaysAgo: 15 });
    await addEntry(tplAlexId, m("335984"), "completed", { rating: "9.0", watchedDaysAgo: 20 });
    await addEntry(tplAlexId, m("496243"), "completed", { rating: "9.5", watchedDaysAgo: 26 });
    await addEntry(tplAlexId, m("569094"), "completed", { rating: "8.5", watchedDaysAgo: 31 });
    await addEntry(tplAlexId, m("1184918"), "completed", { rating: "8.5", watchedDaysAgo: 38 });
    // Planned / Watchlist movies (4, including upcoming Dune: Messiah)
    await addEntry(tplAlexId, m("1368166"), "planned", { inWatchlist: true });
    await addEntry(tplAlexId, m("792307"), "planned", { inWatchlist: true });
    await addEntry(tplAlexId, m("945961"), "planned", { inWatchlist: true });
    await addEntry(tplAlexId, m("244786"), "planned", { inWatchlist: true });

    // Watching TV shows with partial episode progress (so Next Up + Calendar + Stats all work!)
    await addEntry(tplAlexId, sev?.mediaItemId, "in_progress", {
      rating: "9.5",
      episodeIdsToWatch: [
        ...(sev?.episodeIdsBySeason.get(1) ?? []),
        ...(sev?.episodeIdsBySeason.get(2)?.slice(0, 3) ?? []),
      ],
      watchedDaysAgo: 1,
    });
    await addEntry(tplAlexId, bear?.mediaItemId, "in_progress", {
      rating: "8.5",
      episodeIdsToWatch: bear?.episodeIdsBySeason.get(1)?.slice(0, 5),
      watchedDaysAgo: 3,
    });
    await addEntry(tplAlexId, fallout?.mediaItemId, "in_progress", {
      rating: "8.5",
      episodeIdsToWatch: fallout?.episodeIdsBySeason.get(1)?.slice(0, 8),
      watchedDaysAgo: 4,
    });
    await addEntry(tplAlexId, arcane?.mediaItemId, "completed", {
      rating: "9.5",
      episodeIdsToWatch: arcane?.episodeIdsBySeason.get(1)?.slice(0, 9),
      watchedDaysAgo: 9,
    });
    await addEntry(tplAlexId, andor?.mediaItemId, "paused", {
      rating: "8.5",
      episodeIdsToWatch: andor?.episodeIdsBySeason.get(1)?.slice(0, 4),
      watchedDaysAgo: 14,
    });
    await addEntry(tplAlexId, tlou?.mediaItemId, "planned", { inWatchlist: true });

    // Anime in Alex's library
    await addEntry(tplAlexId, frieren?.mediaItemId, "in_progress", {
      rating: "9.0",
      episodeIdsToWatch: frieren?.episodeIds.slice(0, 6),
      watchedDaysAgo: 2,
    });

    // Alex collections (3)
    const [colSciFi] = await tx
      .insert(collections)
      .values({
        userId: tplAlexId,
        name: "Sci-Fi Essentials",
        description: "Atmospheric science fiction films and series worth rewatching.",
        visibility: "private",
      })
      .returning({ id: collections.id });
    if (colSciFi) {
      const sciFiIds = [m("693134"), m("157336"), m("335984"), sev?.mediaItemId].filter(
        (id): id is string => Boolean(id),
      );
      for (const [i, mediaItemId] of sciFiIds.entries()) {
        await tx.insert(collectionItems).values({
          collectionId: colSciFi.id,
          userId: tplAlexId,
          mediaItemId,
          position: i,
        });
      }
    }

    const [colWeekend] = await tx
      .insert(collections)
      .values({
        userId: tplAlexId,
        name: "Weekend Watchlist",
        description: "Queued up for Friday and Saturday nights.",
        visibility: "private",
      })
      .returning({ id: collections.id });
    if (colWeekend) {
      const weekendIds = [m("792307"), m("244786"), bear?.mediaItemId].filter((id): id is string =>
        Boolean(id),
      );
      for (const [i, mediaItemId] of weekendIds.entries()) {
        await tx.insert(collectionItems).values({
          collectionId: colWeekend.id,
          userId: tplAlexId,
          mediaItemId,
          position: i,
        });
      }
    }

    // Alex upcoming reminders (2)
    if (fallout?.mediaItemId) {
      await tx.insert(mediaReminders).values({
        userId: tplAlexId,
        mediaItemId: fallout.mediaItemId,
        scope: "season",
        seasonNumber: 2,
        remindAt: new Date(Date.now() + 3 * 86_400_000),
        offsetDays: 0,
        notifyTime: "19:00",
        status: "upcoming",
        note: "Season 2 premiere night",
      });
    }
    const duneMessiahId = m("1368166");
    if (duneMessiahId) {
      await tx.insert(mediaReminders).values({
        userId: tplAlexId,
        mediaItemId: duneMessiahId,
        scope: "media",
        remindAt: new Date(Date.now() + 14 * 86_400_000),
        offsetDays: 0,
        notifyTime: "10:00",
        status: "upcoming",
        note: "Book IMAX tickets",
      });
    }

    // Alex follows all 4 NPCs so Community feed is immediately vibrant
    for (const npcId of [marcoId, elenaId, kenjiId, sofiaId]) {
      await tx
        .insert(userFollows)
        .values({ followerId: tplAlexId, followingId: npcId, status: "accepted" })
        .onConflictDoNothing();
    }

    // --- Seed Template Persona: MAYA (Second demo persona — anime & thrillers) ---
    await addEntry(tplMayaId, frieren?.mediaItemId, "completed", {
      rating: "9.5",
      episodeIdsToWatch: frieren?.episodeIds.slice(0, 12),
      watchedDaysAgo: 3,
    });
    await addEntry(tplMayaId, aot?.mediaItemId, "completed", {
      rating: "9.0",
      episodeIdsToWatch: aot?.episodeIds.slice(0, 10),
      watchedDaysAgo: 8,
    });
    await addEntry(tplMayaId, vinland?.mediaItemId, "in_progress", {
      rating: "9.0",
      episodeIdsToWatch: vinland?.episodeIds.slice(0, 6),
      watchedDaysAgo: 2,
    });
    await addEntry(tplMayaId, steins?.mediaItemId, "completed", {
      rating: "9.5",
      episodeIdsToWatch: steins?.episodeIds.slice(0, 8),
      watchedDaysAgo: 14,
    });
    await addEntry(tplMayaId, dark?.mediaItemId, "in_progress", {
      rating: "9.5",
      episodeIdsToWatch: dark?.episodeIdsBySeason.get(1)?.slice(0, 7),
      watchedDaysAgo: 1,
    });
    await addEntry(tplMayaId, m("496243"), "completed", { rating: "9.5", watchedDaysAgo: 4 });
    await addEntry(tplMayaId, m("129"), "completed", { rating: "10.0", watchedDaysAgo: 12 });
    await addEntry(tplMayaId, m("372058"), "completed", { rating: "9.0", watchedDaysAgo: 19 });
    await addEntry(tplMayaId, m("244786"), "completed", { rating: "9.0", watchedDaysAgo: 24 });
    await addEntry(tplMayaId, m("545611"), "planned", { inWatchlist: true });

    const [mayaCol] = await tx
      .insert(collections)
      .values({
        userId: tplMayaId,
        name: "Anime Masterpieces",
        description: "Must-watch anime series and films.",
        visibility: "private",
      })
      .returning({ id: collections.id });
    if (mayaCol) {
      const ids = [frieren?.mediaItemId, vinland?.mediaItemId, m("129"), m("372058")].filter(
        (id): id is string => Boolean(id),
      );
      for (const [i, mediaItemId] of ids.entries()) {
        await tx.insert(collectionItems).values({
          collectionId: mayaCol.id,
          userId: tplMayaId,
          mediaItemId,
          position: i,
        });
      }
    }

    for (const npcId of [kenjiId, elenaId, sofiaId]) {
      await tx
        .insert(userFollows)
        .values({ followerId: tplMayaId, followingId: npcId, status: "accepted" })
        .onConflictDoNothing();
    }

    return movieIdMap.size + tvMap.size + animeMap.size;
  });

  const durationMs = Date.now() - startedAt;
  seedState.lastResetAt = new Date().toISOString();
  seedState.lastResetOk = true;
  seedState.lastResetDurationMs = durationMs;
  seedState.seededCatalogCount = catalogItemsCount;

  logger?.info("demo.seed_completed", {
    catalogItems: catalogItemsCount,
    durationMs,
  });

  return { durationMs, catalogItems: catalogItemsCount };
}

/**
 * Deletes expired ephemeral visitor accounts (and enforces hard max session cap).
 * PostgreSQL ON DELETE CASCADE removes all visitor-scoped library, activity,
 * collection, reminder, follow, and session rows in one transaction.
 */
export async function cleanupExpiredDemoVisitors(
  db: OryvenDatabase,
  options: { ttlMinutes: number; maxSessions: number },
  logger?: Logger,
): Promise<number> {
  const cutoff = new Date(Date.now() - options.ttlMinutes * 60_000);

  const deletedCount = await withSystemBypassRls(db, async (tx) => {
    const expired = await tx
      .delete(users)
      .where(and(like(users.username, `${DEMO_GUEST_PREFIX}%`), lt(users.createdAt, cutoff)))
      .returning({ id: users.id });

    let totalDeleted = expired.length;

    const remaining = await tx
      .select({ id: users.id })
      .from(users)
      .where(like(users.username, `${DEMO_GUEST_PREFIX}%`))
      .orderBy(asc(users.createdAt));

    if (remaining.length > options.maxSessions) {
      const overflowCount = remaining.length - options.maxSessions;
      const toEvict = remaining.slice(0, overflowCount).map((r) => r.id);
      if (toEvict.length > 0) {
        const evicted = await tx
          .delete(users)
          .where(inArray(users.id, toEvict))
          .returning({ id: users.id });
        totalDeleted += evicted.length;
      }
    }

    return totalDeleted;
  });

  if (deletedCount > 0) {
    logger?.info("demo.visitors_cleaned", { deletedCount });
  }
  return deletedCount;
}

/**
 * Full idempotent demo reset: wipes all ephemeral visitors and re-seeds NPCs,
 * template personas, and upcoming calendar dates in seconds without restarting containers.
 */
export async function resetDemoData(
  db: OryvenDatabase,
  snapshot: DemoCatalogSnapshot,
  logger?: Logger,
): Promise<{ durationMs: number; cleanedVisitors: number; catalogItems: number }> {
  const startedAt = Date.now();
  try {
    const cleanedVisitors = await withSystemBypassRls(db, async (tx) => {
      const deleted = await tx
        .delete(users)
        .where(like(users.username, `${DEMO_GUEST_PREFIX}%`))
        .returning({ id: users.id });
      return deleted.length;
    });

    const seeded = await seedDemoData(db, snapshot, logger);
    const durationMs = Date.now() - startedAt;
    seedState.lastResetAt = new Date().toISOString();
    seedState.lastResetOk = true;
    seedState.lastResetDurationMs = durationMs;

    logger?.info("demo.reset_completed", {
      cleanedVisitors,
      catalogItems: seeded.catalogItems,
      durationMs,
    });

    return {
      durationMs,
      cleanedVisitors,
      catalogItems: seeded.catalogItems,
    };
  } catch (err) {
    seedState.lastResetOk = false;
    logger?.error("demo.reset_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

/**
 * Creates a brand-new isolated ephemeral visitor account cloned from the chosen
 * demo persona (`alex` or `maya`) and returns a real Oryven session token.
 * Zero grief: each visitor has their own PostgreSQL user_id protected by RLS.
 */
export async function createEphemeralDemoVisitor(
  db: OryvenDatabase,
  options: {
    persona: DemoPersona;
    ttlMinutes: number;
    maxSessions: number;
    userAgent: string | null;
    ipAddress: string | null;
  },
): Promise<{
  rawToken: string;
  user: AuthenticatedUser;
  session: {
    id: string;
    userAgent: string | null;
    ipAddress: string | null;
    lastSeenAt: Date;
    expiresAt: Date;
    createdAt: Date;
  };
}> {
  // Prune expired/overflow sessions before creating a new one
  await cleanupExpiredDemoVisitors(db, {
    ttlMinutes: options.ttlMinutes,
    maxSessions: Math.max(1, options.maxSessions - 1),
  });

  const templateUsername = TEMPLATE_USERNAMES[options.persona];
  const guestSuffix = generateRandomToken(6)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 10);
  const guestUsername = `${DEMO_GUEST_PREFIX}${options.persona}_${guestSuffix}`;
  const rawToken = generateRandomToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + options.ttlMinutes * 60_000);

  return withSystemBypassRls(db, async (tx) => {
    const [templateUser] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, templateUsername))
      .limit(1);

    const [createdUser] = await tx
      .insert(users)
      .values({
        username: guestUsername,
        displayName: PERSONA_DISPLAY_NAMES[options.persona],
        role: options.persona === "maya" ? "ADMIN" : "USER",
        isActive: true,
        usernameConfirmed: true,
        approvalStatus: "approved",
        termsAcceptedVersion: CURRENT_TERMS_VERSION,
        termsAcceptedAt: now,
        locale: "en",
      })
      .returning();

    if (!createdUser) {
      throw new Error(`Failed to create ephemeral demo user ${guestUsername}`);
    }
    const guestId = createdUser.id;

    // Strictly private privacy settings so ephemeral visitors never appear in other visitors' feeds
    await tx.insert(userPrivacySettings).values({
      userId: guestId,
      bio: `Sandbox visitor exploring Oryven (${options.persona})`,
      profileVisibility: "private",
      libraryVisibility: "private",
      activityVisibility: "private",
      reviewsVisibility: "private",
      listsVisibility: "private",
      autoPublishActivity: false,
      requireFollowApproval: true,
    });

    if (templateUser) {
      const tplId = templateUser.id;

      // Clone user_media
      const tplMedia = await tx.select().from(userMedia).where(eq(userMedia.userId, tplId));
      if (tplMedia.length > 0) {
        await tx.insert(userMedia).values(
          tplMedia.map((row) => ({
            userId: guestId,
            mediaItemId: row.mediaItemId,
            status: row.status,
            inWatchlist: row.inWatchlist,
            rating: row.rating,
            notes: row.notes,
          })),
        );
      }

      // Clone media_activity
      const tplActivity = await tx
        .select()
        .from(mediaActivity)
        .where(eq(mediaActivity.userId, tplId));
      if (tplActivity.length > 0) {
        await tx.insert(mediaActivity).values(
          tplActivity.map((row) => ({
            userId: guestId,
            mediaItemId: row.mediaItemId,
            tvEpisodeId: row.tvEpisodeId,
            watchedAt: row.watchedAt,
            watchedTimeKnown: row.watchedTimeKnown,
            isRewatch: row.isRewatch,
            source: row.source,
            notes: row.notes,
          })),
        );
      }

      // Clone collections + items
      const tplCollections = await tx
        .select()
        .from(collections)
        .where(eq(collections.userId, tplId));
      for (const col of tplCollections) {
        const [newCol] = await tx
          .insert(collections)
          .values({
            userId: guestId,
            name: col.name,
            description: col.description,
            visibility: "private",
          })
          .returning({ id: collections.id });
        if (newCol) {
          const tplItems = await tx
            .select()
            .from(collectionItems)
            .where(eq(collectionItems.collectionId, col.id));
          if (tplItems.length > 0) {
            await tx.insert(collectionItems).values(
              tplItems.map((item) => ({
                collectionId: newCol.id,
                userId: guestId,
                mediaItemId: item.mediaItemId,
                position: item.position,
                notes: item.notes,
              })),
            );
          }
        }
      }

      // Clone reminders
      const tplReminders = await tx
        .select()
        .from(mediaReminders)
        .where(eq(mediaReminders.userId, tplId));
      if (tplReminders.length > 0) {
        await tx.insert(mediaReminders).values(
          tplReminders.map((r) => ({
            userId: guestId,
            mediaItemId: r.mediaItemId,
            scope: r.scope,
            seasonNumber: r.seasonNumber,
            tvEpisodeId: r.tvEpisodeId,
            remindAt: r.remindAt,
            offsetDays: r.offsetDays,
            notifyTime: r.notifyTime,
            status: r.status,
            note: r.note,
          })),
        );
      }

      // Clone follows (so Community feed immediately shows NPC activity)
      const tplFollows = await tx
        .select()
        .from(userFollows)
        .where(eq(userFollows.followerId, tplId));
      if (tplFollows.length > 0) {
        await tx.insert(userFollows).values(
          tplFollows.map((f) => ({
            followerId: guestId,
            followingId: f.followingId,
            status: f.status,
          })),
        );
      }
    }

    const [createdSession] = await tx
      .insert(userSessions)
      .values({
        userId: guestId,
        tokenHash,
        expiresAt,
        userAgent: options.userAgent?.slice(0, 500) ?? null,
        ipAddress: options.ipAddress?.slice(0, 64) ?? null,
        lastSeenAt: now,
      })
      .returning();

    if (!createdSession) {
      throw new Error(`Failed to create ephemeral demo session for ${guestUsername}`);
    }

    return {
      rawToken,
      user: createdUser as AuthenticatedUser,
      session: {
        id: createdSession.id,
        userAgent: createdSession.userAgent,
        ipAddress: createdSession.ipAddress,
        lastSeenAt: createdSession.lastSeenAt,
        expiresAt: createdSession.expiresAt,
        createdAt: createdSession.createdAt,
      },
    };
  });
}

export async function countActiveDemoVisitors(db: OryvenDatabase): Promise<number> {
  return withSystemBypassRls(db, async (tx) => {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .where(like(users.username, `${DEMO_GUEST_PREFIX}%`));
    return rows.length;
  });
}
