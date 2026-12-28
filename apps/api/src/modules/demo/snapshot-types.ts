import type { AniListAnimeSummary } from "../anime/anilist.ts";
import type {
  TmdbMovieData,
  TmdbTvEpisodeData,
  TmdbTvSeasonSummaryData,
  TmdbTvShowData,
} from "../movies/tmdb.ts";

export interface DemoSnapshotMovie extends TmdbMovieData {
  voteAverage: number | null;
  popularity?: number;
}

export interface DemoSnapshotTvShow extends TmdbTvShowData {
  popularity?: number;
  /** Optional pre-populated episodes keyed by season number (as string). */
  seasonEpisodes?: Record<string, TmdbTvEpisodeData[]>;
}

export interface DemoCatalogSnapshot {
  version: 1;
  generatedAt: string;
  source: string;
  maxItems: number;
  movies: DemoSnapshotMovie[];
  tvShows: DemoSnapshotTvShow[];
  anime: AniListAnimeSummary[];
}

export const DEMO_CATALOG_MAX_ITEMS = 500;

export function synthesizeSeasonEpisodes(
  show: DemoSnapshotTvShow,
  season: TmdbTvSeasonSummaryData,
): TmdbTvEpisodeData[] {
  const count = Math.max(1, Math.min(season.episodeCount || 8, 24));
  const baseDate = season.airDate ? new Date(`${season.airDate}T00:00:00Z`) : null;
  const validBase = baseDate && !Number.isNaN(baseDate.getTime()) ? baseDate : null;
  const episodes: TmdbTvEpisodeData[] = [];

  for (let ep = 1; ep <= count; ep++) {
    let airDate: string | null = null;
    if (validBase) {
      const d = new Date(validBase.getTime() + (ep - 1) * 7 * 86_400_000);
      airDate = d.toISOString().slice(0, 10);
    }
    episodes.push({
      tmdbEpisodeId: `${show.tmdbId}0${season.seasonNumber}0${String(ep).padStart(2, "0")}`,
      seasonNumber: season.seasonNumber,
      episodeNumber: ep,
      name: `Episode ${ep}`,
      overview: `Season ${season.seasonNumber}, Episode ${ep} of ${show.title}.`,
      airDate,
      runtimeMinutes: show.episodeRunTimeMinutes ?? 48,
      stillUrl: show.backdropUrl,
    });
  }

  return episodes;
}
