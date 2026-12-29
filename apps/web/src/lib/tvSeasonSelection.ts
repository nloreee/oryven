import type {
  TvEpisode,
  TvSeasonDetailResponse,
  TvSeasonSummary,
  TvShowDetailResponse,
} from "@oryven/shared";

type TvShowSelectionInput = Pick<TvShowDetailResponse, "seasons" | "libraryEntry" | "progress">;

function isSeasonIncomplete(season: TvSeasonSummary): boolean {
  if (season.ignored || season.episodeCount <= 0) return false;
  return season.watchedEpisodes + (season.ignoredEpisodes ?? 0) < season.episodeCount;
}

export function isTvShowActivelyWatched(
  detail: Pick<TvShowDetailResponse, "libraryEntry" | "progress">,
): boolean {
  const status = detail.libraryEntry?.status;
  if (status === "completed" || status === "dropped") {
    return false;
  }
  return status === "in_progress" || detail.progress.watchedRegularEpisodes > 0;
}

export function pickDefaultSeason(detail: TvShowSelectionInput): number | null {
  const { seasons, progress } = detail;

  if (isTvShowActivelyWatched(detail)) {
    const nextSeasonNumber = progress.nextEpisode?.seasonNumber;
    if (
      typeof nextSeasonNumber === "number" &&
      seasons.some((season) => season.seasonNumber === nextSeasonNumber && !season.ignored)
    ) {
      return nextSeasonNumber;
    }

    const regularSeasons = seasons
      .filter((season) => season.seasonNumber > 0)
      .sort((a, b) => a.seasonNumber - b.seasonNumber);

    let lastWatchedSeasonIndex = -1;
    for (let i = regularSeasons.length - 1; i >= 0; i -= 1) {
      if ((regularSeasons[i]?.watchedEpisodes ?? 0) > 0) {
        lastWatchedSeasonIndex = i;
        break;
      }
    }

    if (lastWatchedSeasonIndex >= 0) {
      const lastWatched = regularSeasons[lastWatchedSeasonIndex];
      if (lastWatched && isSeasonIncomplete(lastWatched)) {
        return lastWatched.seasonNumber;
      }
      const nextAfterLastWatched = regularSeasons
        .slice(lastWatchedSeasonIndex + 1)
        .find(isSeasonIncomplete);
      if (nextAfterLastWatched) {
        return nextAfterLastWatched.seasonNumber;
      }
    }

    const firstIncomplete = regularSeasons.find(isSeasonIncomplete);
    if (firstIncomplete) {
      return firstIncomplete.seasonNumber;
    }
  }

  const firstRegular = seasons.find((season) => season.seasonNumber > 0);
  if (firstRegular) return firstRegular.seasonNumber;
  return seasons[0]?.seasonNumber ?? null;
}

export function pickSeasonSpotlightEpisode(
  activeSeason: TvSeasonDetailResponse,
  detail: TvShowSelectionInput | null,
): TvEpisode | null {
  if (activeSeason.season.ignored) return null;

  let lastWatchedIdx = -1;
  for (let i = activeSeason.episodes.length - 1; i >= 0; i -= 1) {
    if ((activeSeason.episodes[i]?.watchCount ?? 0) > 0) {
      lastWatchedIdx = i;
      break;
    }
  }

  const nextUnwatched = activeSeason.episodes
    .slice(lastWatchedIdx + 1)
    .find((ep) => ep.watchCount === 0 && !ep.ignored);

  if (!nextUnwatched) return null;

  if (activeSeason.season.watchedEpisodes > 0) {
    return nextUnwatched;
  }

  if (!detail || !isTvShowActivelyWatched(detail)) {
    return null;
  }

  const seriesNext = detail.progress.nextEpisode;
  if (seriesNext) {
    return seriesNext.seasonNumber === nextUnwatched.seasonNumber &&
      seriesNext.episodeNumber === nextUnwatched.episodeNumber
      ? nextUnwatched
      : null;
  }

  return activeSeason.season.seasonNumber === pickDefaultSeason(detail) ? nextUnwatched : null;
}

export function getSeasonListEpisodes(
  episodes: readonly TvEpisode[],
  spotlightEpisode: TvEpisode | null,
): TvEpisode[] {
  if (spotlightEpisode && episodes[0]?.id === spotlightEpisode.id) {
    return episodes.slice(1);
  }
  return [...episodes];
}
