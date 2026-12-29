import type {
  LibraryEntry,
  TvEpisode,
  TvProgressSummary,
  TvSeasonDetailResponse,
  TvSeasonSummary,
} from "@oryven/shared";
import { describe, expect, it } from "vitest";
import {
  getSeasonListEpisodes,
  isTvShowActivelyWatched,
  pickDefaultSeason,
  pickSeasonSpotlightEpisode,
} from "../tvSeasonSelection.ts";

function makeSeason(overrides: Partial<TvSeasonSummary> = {}): TvSeasonSummary {
  return {
    id: `season-${overrides.seasonNumber ?? 1}`,
    seasonNumber: 1,
    name: `Season ${overrides.seasonNumber ?? 1}`,
    overview: null,
    airDate: "2021-01-01",
    posterUrl: null,
    episodeCount: 10,
    synced: true,
    watchedEpisodes: 0,
    ...overrides,
  };
}

function makeEpisode(overrides: Partial<TvEpisode> = {}): TvEpisode {
  const seasonNumber = overrides.seasonNumber ?? 1;
  const episodeNumber = overrides.episodeNumber ?? 1;
  return {
    id: `ep-s${seasonNumber}e${episodeNumber}`,
    seasonId: `season-${seasonNumber}`,
    seasonNumber,
    episodeNumber,
    name: `Episode ${episodeNumber}`,
    overview: null,
    airDate: "2021-01-01",
    runtimeMinutes: 45,
    stillUrl: null,
    watchCount: 0,
    lastWatchedAt: null,
    ...overrides,
  };
}

function makeEntry(status: LibraryEntry["status"]): LibraryEntry {
  return {
    id: "entry-1",
    userId: "user-1",
    mediaItemId: "media-1",
    status,
    inWatchlist: false,
    rating: null,
    notes: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function makeProgress(overrides: Partial<TvProgressSummary> = {}): TvProgressSummary {
  return {
    watchedRegularEpisodes: 0,
    totalRegularEpisodes: 20,
    completionPercentage: 0,
    nextEpisode: null,
    ...overrides,
  };
}

describe("tvSeasonSelection", () => {
  describe("isTvShowActivelyWatched", () => {
    it("returns true for in_progress or partially watched non-completed shows", () => {
      expect(
        isTvShowActivelyWatched({
          libraryEntry: makeEntry("in_progress"),
          progress: makeProgress({ watchedRegularEpisodes: 0 }),
        }),
      ).toBe(true);

      expect(
        isTvShowActivelyWatched({
          libraryEntry: makeEntry("paused"),
          progress: makeProgress({ watchedRegularEpisodes: 5 }),
        }),
      ).toBe(true);
    });

    it("returns false for completed, dropped, or unwatched planned shows", () => {
      expect(
        isTvShowActivelyWatched({
          libraryEntry: makeEntry("completed"),
          progress: makeProgress({ watchedRegularEpisodes: 20, completionPercentage: 100 }),
        }),
      ).toBe(false);

      expect(
        isTvShowActivelyWatched({
          libraryEntry: makeEntry("dropped"),
          progress: makeProgress({ watchedRegularEpisodes: 3 }),
        }),
      ).toBe(false);

      expect(
        isTvShowActivelyWatched({
          libraryEntry: makeEntry("planned"),
          progress: makeProgress({ watchedRegularEpisodes: 0 }),
        }),
      ).toBe(false);
    });
  });

  describe("pickDefaultSeason", () => {
    it("selects the season containing progress.nextEpisode when watching an incomplete show", () => {
      const seasons = [
        makeSeason({ seasonNumber: 1, episodeCount: 10, watchedEpisodes: 10 }),
        makeSeason({ seasonNumber: 2, episodeCount: 10, watchedEpisodes: 0 }),
      ];

      expect(
        pickDefaultSeason({
          seasons,
          libraryEntry: makeEntry("in_progress"),
          progress: makeProgress({
            watchedRegularEpisodes: 10,
            completionPercentage: 50,
            nextEpisode: {
              id: "ep-s2e1",
              seasonNumber: 2,
              episodeNumber: 1,
              name: "Season 2 Premiere",
              airDate: "2022-01-01",
              stillUrl: null,
            },
          }),
        }),
      ).toBe(2);
    });

    it("falls back to the next incomplete season when nextEpisode is null (unsynced season)", () => {
      const seasons = [
        makeSeason({ seasonNumber: 1, episodeCount: 10, watchedEpisodes: 10 }),
        makeSeason({ seasonNumber: 2, episodeCount: 10, watchedEpisodes: 0, synced: false }),
        makeSeason({ seasonNumber: 3, episodeCount: 10, watchedEpisodes: 0, synced: false }),
      ];

      expect(
        pickDefaultSeason({
          seasons,
          libraryEntry: makeEntry("in_progress"),
          progress: makeProgress({
            watchedRegularEpisodes: 10,
            completionPercentage: 33,
            nextEpisode: null,
          }),
        }),
      ).toBe(2);
    });

    it("keeps Season 1 for completed shows", () => {
      const seasons = [
        makeSeason({ seasonNumber: 1, episodeCount: 10, watchedEpisodes: 10 }),
        makeSeason({ seasonNumber: 2, episodeCount: 10, watchedEpisodes: 10 }),
      ];

      expect(
        pickDefaultSeason({
          seasons,
          libraryEntry: makeEntry("completed"),
          progress: makeProgress({
            watchedRegularEpisodes: 20,
            completionPercentage: 100,
            nextEpisode: {
              id: "ep-s2e10",
              seasonNumber: 2,
              episodeNumber: 10,
              name: "Finale",
              airDate: "2022-03-01",
              stillUrl: null,
            },
          }),
        }),
      ).toBe(1);
    });

    it("keeps Season 1 for unwatched shows not in progress", () => {
      const seasons = [
        makeSeason({ seasonNumber: 0, episodeCount: 2, watchedEpisodes: 0 }),
        makeSeason({ seasonNumber: 1, episodeCount: 10, watchedEpisodes: 0 }),
        makeSeason({ seasonNumber: 2, episodeCount: 10, watchedEpisodes: 0 }),
      ];

      expect(
        pickDefaultSeason({
          seasons,
          libraryEntry: makeEntry("planned"),
          progress: makeProgress({ watchedRegularEpisodes: 0 }),
        }),
      ).toBe(1);
    });
  });

  describe("pickSeasonSpotlightEpisode", () => {
    it("highlights the first episode of a new season when it is the series nextEpisode", () => {
      const s6e1 = makeEpisode({ seasonNumber: 6, episodeNumber: 1 });
      const s6e2 = makeEpisode({ seasonNumber: 6, episodeNumber: 2 });
      const activeSeason: TvSeasonDetailResponse = {
        mediaItemId: "media-1",
        season: makeSeason({ seasonNumber: 6, episodeCount: 2, watchedEpisodes: 0 }),
        episodes: [s6e1, s6e2],
        attribution: "TMDB",
      };

      const spotlight = pickSeasonSpotlightEpisode(activeSeason, {
        seasons: [
          makeSeason({ seasonNumber: 5, episodeCount: 14, watchedEpisodes: 14 }),
          activeSeason.season,
        ],
        libraryEntry: makeEntry("in_progress"),
        progress: makeProgress({
          watchedRegularEpisodes: 14,
          completionPercentage: 88,
          nextEpisode: {
            id: s6e1.id,
            seasonNumber: 6,
            episodeNumber: 1,
            name: s6e1.name,
            airDate: s6e1.airDate,
            stillUrl: null,
          },
        }),
      });

      expect(spotlight?.id).toBe(s6e1.id);
    });

    it("highlights the first episode of the next season even when progress.nextEpisode is null before sync", () => {
      const s6e1 = makeEpisode({ seasonNumber: 6, episodeNumber: 1 });
      const activeSeason: TvSeasonDetailResponse = {
        mediaItemId: "media-1",
        season: makeSeason({ seasonNumber: 6, episodeCount: 10, watchedEpisodes: 0 }),
        episodes: [s6e1],
        attribution: "TMDB",
      };

      const spotlight = pickSeasonSpotlightEpisode(activeSeason, {
        seasons: [
          makeSeason({ seasonNumber: 5, episodeCount: 14, watchedEpisodes: 14 }),
          activeSeason.season,
          makeSeason({ seasonNumber: 7, episodeCount: 10, watchedEpisodes: 0 }),
        ],
        libraryEntry: makeEntry("in_progress"),
        progress: makeProgress({
          watchedRegularEpisodes: 14,
          completionPercentage: 41,
          nextEpisode: null,
        }),
      });

      expect(spotlight?.id).toBe(s6e1.id);
    });

    it("does not highlight the first episode of a future season while an earlier season is still in progress", () => {
      const s7e1 = makeEpisode({ seasonNumber: 7, episodeNumber: 1 });
      const activeSeason: TvSeasonDetailResponse = {
        mediaItemId: "media-1",
        season: makeSeason({ seasonNumber: 7, episodeCount: 10, watchedEpisodes: 0 }),
        episodes: [s7e1],
        attribution: "TMDB",
      };

      const spotlight = pickSeasonSpotlightEpisode(activeSeason, {
        seasons: [
          makeSeason({ seasonNumber: 5, episodeCount: 14, watchedEpisodes: 13 }),
          makeSeason({ seasonNumber: 6, episodeCount: 10, watchedEpisodes: 0 }),
          activeSeason.season,
        ],
        libraryEntry: makeEntry("in_progress"),
        progress: makeProgress({
          watchedRegularEpisodes: 13,
          completionPercentage: 38,
          nextEpisode: {
            id: "ep-s5e14",
            seasonNumber: 5,
            episodeNumber: 14,
            name: "Season 5 Finale",
            airDate: "2022-01-23",
            stillUrl: null,
          },
        }),
      });

      expect(spotlight).toBeNull();
    });

    it("still highlights the next episode in a partially watched season", () => {
      const s5e13 = makeEpisode({ seasonNumber: 5, episodeNumber: 13, watchCount: 1 });
      const s5e14 = makeEpisode({ seasonNumber: 5, episodeNumber: 14, watchCount: 0 });
      const activeSeason: TvSeasonDetailResponse = {
        mediaItemId: "media-1",
        season: makeSeason({ seasonNumber: 5, episodeCount: 14, watchedEpisodes: 13 }),
        episodes: [s5e13, s5e14],
        attribution: "TMDB",
      };

      const spotlight = pickSeasonSpotlightEpisode(activeSeason, null);
      expect(spotlight?.id).toBe(s5e14.id);
    });

    it("does not highlight Season 1 Episode 1 for an unwatched planned show", () => {
      const s1e1 = makeEpisode({ seasonNumber: 1, episodeNumber: 1 });
      const activeSeason: TvSeasonDetailResponse = {
        mediaItemId: "media-1",
        season: makeSeason({ seasonNumber: 1, episodeCount: 10, watchedEpisodes: 0 }),
        episodes: [s1e1],
        attribution: "TMDB",
      };

      const spotlight = pickSeasonSpotlightEpisode(activeSeason, {
        seasons: [activeSeason.season],
        libraryEntry: makeEntry("planned"),
        progress: makeProgress({ watchedRegularEpisodes: 0 }),
      });

      expect(spotlight).toBeNull();
    });
  });

  describe("getSeasonListEpisodes", () => {
    it("deduplicates the first episode when it is already shown in the spotlight card", () => {
      const s6e1 = makeEpisode({ seasonNumber: 6, episodeNumber: 1 });
      const s6e2 = makeEpisode({ seasonNumber: 6, episodeNumber: 2 });
      const s6e3 = makeEpisode({ seasonNumber: 6, episodeNumber: 3 });

      expect(getSeasonListEpisodes([s6e1, s6e2, s6e3], s6e1)).toEqual([s6e2, s6e3]);
    });

    it("keeps all episodes when the spotlight episode is not the first episode", () => {
      const s5e1 = makeEpisode({ seasonNumber: 5, episodeNumber: 1, watchCount: 1 });
      const s5e2 = makeEpisode({ seasonNumber: 5, episodeNumber: 2, watchCount: 0 });

      expect(getSeasonListEpisodes([s5e1, s5e2], s5e2)).toEqual([s5e1, s5e2]);
    });

    it("keeps all episodes when there is no spotlight episode", () => {
      const s1e1 = makeEpisode({ seasonNumber: 1, episodeNumber: 1 });
      const s1e2 = makeEpisode({ seasonNumber: 1, episodeNumber: 2 });

      expect(getSeasonListEpisodes([s1e1, s1e2], null)).toEqual([s1e1, s1e2]);
    });
  });
});
