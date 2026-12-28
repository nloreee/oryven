import {
  type DiscoverMediaTypeFilter,
  type MediaExtrasResponse,
  type MediaType,
  type ProviderMediaDetails,
  type ProviderSearchQuery,
  type ProviderSearchResult,
  TMDB_ATTRIBUTION_TEXT,
} from "@oryven/shared";
import type {
  TmdbAdapterClient,
  TmdbDiscoverPage,
  TmdbMovieData,
  TmdbSearchPage,
  TmdbTvSeasonData,
  TmdbTvShowData,
} from "../movies/tmdb.ts";
import {
  DEMO_CATALOG_MAX_ITEMS,
  type DemoCatalogSnapshot,
  type DemoSnapshotMovie,
  type DemoSnapshotTvShow,
  synthesizeSeasonEpisodes,
} from "./snapshot-types.ts";

const PAGE_SIZE = 20;

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function extractYear(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const year = Number.parseInt(dateStr.slice(0, 4), 10);
  return Number.isFinite(year) ? year : null;
}

function paginate<T>(
  items: T[],
  rawPage?: number,
): { slice: T[]; page: number; totalPages: number } {
  const page = Math.max(1, rawPage ?? 1);
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const start = (page - 1) * PAGE_SIZE;
  return {
    slice: items.slice(start, start + PAGE_SIZE),
    page,
    totalPages,
  };
}

/**
 * In-memory TMDB provider adapter backed by a local monthly snapshot (~500 popular media).
 * Zero external network calls at runtime; keeps demo fast, predictable, and offline-resilient.
 */
export class SnapshotTmdbAdapter implements TmdbAdapterClient {
  readonly providerId = "tmdb";
  readonly supportedMediaTypes: readonly MediaType[] = ["movie", "tv_show"];
  readonly isConfigured = true;
  readonly attribution = `${TMDB_ATTRIBUTION_TEXT} (Demo catalog snapshot)`;

  private readonly movies: DemoSnapshotMovie[];
  private readonly tvShows: DemoSnapshotTvShow[];
  private readonly movieById: Map<string, DemoSnapshotMovie>;
  private readonly tvById: Map<string, DemoSnapshotTvShow>;

  constructor(snapshot: DemoCatalogSnapshot) {
    // Enforce hard ~500-item catalog budget across movies + TV shows
    const maxMovies = Math.min(snapshot.movies.length, DEMO_CATALOG_MAX_ITEMS);
    const remainingForTv = Math.max(0, DEMO_CATALOG_MAX_ITEMS - maxMovies);
    this.movies = snapshot.movies.slice(0, maxMovies);
    this.tvShows = snapshot.tvShows.slice(0, remainingForTv);
    this.movieById = new Map(this.movies.map((m) => [m.tmdbId, m]));
    this.tvById = new Map(this.tvShows.map((s) => [s.tmdbId, s]));
  }

  get catalogCount(): number {
    return this.movies.length + this.tvShows.length;
  }

  async search(query: ProviderSearchQuery): Promise<ProviderSearchResult[]> {
    const page = await this.searchMovies({
      query: query.query,
      page: query.page,
      year: query.year,
    });
    return page.items.map((item) => ({
      provider: this.providerId,
      externalId: item.tmdbId,
      mediaType: "movie",
      title: item.title,
      releaseYear: extractYear(item.releaseDate) ?? undefined,
      overview: item.overview ?? undefined,
      posterUrl: item.posterUrl ?? undefined,
    }));
  }

  async getDetails(externalId: string): Promise<ProviderMediaDetails | null> {
    const movie = this.movieById.get(externalId);
    if (!movie) return null;
    return {
      provider: this.providerId,
      externalId: movie.tmdbId,
      mediaType: "movie",
      title: movie.title,
      originalTitle: movie.originalTitle ?? undefined,
      overview: movie.overview ?? undefined,
      releaseDate: movie.releaseDate ?? undefined,
      posterUrl: movie.posterUrl ?? undefined,
      backdropUrl: movie.backdropUrl ?? undefined,
      runtimeMinutes: movie.runtimeMinutes ?? undefined,
      genres: movie.genres.map((g) => g.name),
      externalIds: {
        tmdb: movie.tmdbId,
        ...(movie.imdbId ? { imdb: movie.imdbId } : {}),
      },
    };
  }

  async searchMovies(query: {
    query: string;
    page?: number;
    year?: number;
    language?: string;
  }): Promise<TmdbSearchPage> {
    const q = normalizeText(query.query);
    const filtered = this.movies.filter((m) => {
      if (query.year && extractYear(m.releaseDate) !== query.year) return false;
      if (!q) return true;
      return (
        normalizeText(m.title).includes(q) ||
        normalizeText(m.originalTitle).includes(q) ||
        m.genres.some((g) => normalizeText(g.name).includes(q)) ||
        m.directors.some((d) => normalizeText(d.name).includes(q)) ||
        m.cast.some((c) => normalizeText(c.name).includes(q))
      );
    });
    const { slice, page, totalPages } = paginate(filtered, query.page);
    return {
      items: slice.map((m) => ({
        tmdbId: m.tmdbId,
        title: m.title,
        originalTitle: m.originalTitle,
        overview: m.overview,
        releaseDate: m.releaseDate,
        posterUrl: m.posterUrl,
        backdropUrl: m.backdropUrl,
        voteAverage: m.voteAverage,
      })),
      page,
      totalPages,
      totalResults: filtered.length,
    };
  }

  async getMovieDetails(tmdbId: string): Promise<TmdbMovieData | null> {
    return this.movieById.get(tmdbId) ?? null;
  }

  async searchTvShows(query: {
    query: string;
    page?: number;
    year?: number;
    language?: string;
  }): Promise<TmdbDiscoverPage> {
    const q = normalizeText(query.query);
    const filtered = this.tvShows.filter((s) => {
      if (query.year && extractYear(s.firstAirDate) !== query.year) return false;
      if (!q) return true;
      return (
        normalizeText(s.title).includes(q) ||
        normalizeText(s.originalTitle).includes(q) ||
        s.genres.some((g) => normalizeText(g.name).includes(q)) ||
        s.creators.some((c) => normalizeText(c.name).includes(q)) ||
        s.cast.some((c) => normalizeText(c.name).includes(q))
      );
    });
    const { slice, page, totalPages } = paginate(filtered, query.page);
    return {
      items: slice.map((s) => ({
        tmdbId: s.tmdbId,
        mediaType: "tv_show" as const,
        title: s.title,
        originalTitle: s.originalTitle,
        overview: s.overview,
        releaseDate: s.firstAirDate,
        posterUrl: s.posterUrl,
        backdropUrl: s.backdropUrl,
        voteAverage: s.voteAverage,
      })),
      page,
      totalPages,
      totalResults: filtered.length,
    };
  }

  async searchMulti(query: {
    query: string;
    page?: number;
    language?: string;
  }): Promise<TmdbDiscoverPage> {
    const q = normalizeText(query.query);
    const combined: Array<TmdbDiscoverPage["items"][number] & { score: number }> = [];

    for (const m of this.movies) {
      const titleNorm = normalizeText(m.title);
      const origNorm = normalizeText(m.originalTitle);
      const match =
        !q ||
        titleNorm.includes(q) ||
        origNorm.includes(q) ||
        m.genres.some((g) => normalizeText(g.name).includes(q)) ||
        m.directors.some((d) => normalizeText(d.name).includes(q)) ||
        m.cast.some((c) => normalizeText(c.name).includes(q));
      if (!match) continue;
      const score =
        (titleNorm === q ? 1000 : titleNorm.startsWith(q) ? 500 : 100) + (m.popularity ?? 0);
      combined.push({
        tmdbId: m.tmdbId,
        mediaType: "movie",
        title: m.title,
        originalTitle: m.originalTitle,
        overview: m.overview,
        releaseDate: m.releaseDate,
        posterUrl: m.posterUrl,
        backdropUrl: m.backdropUrl,
        voteAverage: m.voteAverage,
        score,
      });
    }

    for (const s of this.tvShows) {
      const titleNorm = normalizeText(s.title);
      const origNorm = normalizeText(s.originalTitle);
      const match =
        !q ||
        titleNorm.includes(q) ||
        origNorm.includes(q) ||
        s.genres.some((g) => normalizeText(g.name).includes(q)) ||
        s.creators.some((c) => normalizeText(c.name).includes(q)) ||
        s.cast.some((c) => normalizeText(c.name).includes(q));
      if (!match) continue;
      const score =
        (titleNorm === q ? 1000 : titleNorm.startsWith(q) ? 500 : 100) + (s.popularity ?? 0);
      combined.push({
        tmdbId: s.tmdbId,
        mediaType: "tv_show",
        title: s.title,
        originalTitle: s.originalTitle,
        overview: s.overview,
        releaseDate: s.firstAirDate,
        posterUrl: s.posterUrl,
        backdropUrl: s.backdropUrl,
        voteAverage: s.voteAverage,
        score,
      });
    }

    combined.sort((a, b) => b.score - a.score);
    const { slice, page, totalPages } = paginate(combined, query.page);
    return {
      items: slice.map(({ score: _score, ...rest }) => rest),
      page,
      totalPages,
      totalResults: combined.length,
    };
  }

  async searchPersonCredits(query: {
    query: string;
    type: DiscoverMediaTypeFilter;
    page?: number;
    year?: number;
  }): Promise<TmdbDiscoverPage> {
    const q = normalizeText(query.query);
    const items: TmdbDiscoverPage["items"] = [];
    if (query.type === "all" || query.type === "movie") {
      for (const m of this.movies) {
        if (query.year && extractYear(m.releaseDate) !== query.year) continue;
        if (
          m.directors.some((d) => normalizeText(d.name).includes(q)) ||
          m.cast.some((c) => normalizeText(c.name).includes(q))
        ) {
          items.push({
            tmdbId: m.tmdbId,
            mediaType: "movie",
            title: m.title,
            originalTitle: m.originalTitle,
            overview: m.overview,
            releaseDate: m.releaseDate,
            posterUrl: m.posterUrl,
            backdropUrl: m.backdropUrl,
            voteAverage: m.voteAverage,
          });
        }
      }
    }
    if (query.type === "all" || query.type === "tv_show") {
      for (const s of this.tvShows) {
        if (query.year && extractYear(s.firstAirDate) !== query.year) continue;
        if (
          s.creators.some((c) => normalizeText(c.name).includes(q)) ||
          s.cast.some((c) => normalizeText(c.name).includes(q))
        ) {
          items.push({
            tmdbId: s.tmdbId,
            mediaType: "tv_show",
            title: s.title,
            originalTitle: s.originalTitle,
            overview: s.overview,
            releaseDate: s.firstAirDate,
            posterUrl: s.posterUrl,
            backdropUrl: s.backdropUrl,
            voteAverage: s.voteAverage,
          });
        }
      }
    }
    const { slice, page, totalPages } = paginate(items, query.page);
    return { items: slice, page, totalPages, totalResults: items.length };
  }

  async getTrending(query: {
    type: DiscoverMediaTypeFilter;
    page?: number;
    language?: string;
  }): Promise<TmdbDiscoverPage> {
    const items: Array<TmdbDiscoverPage["items"][number] & { pop: number }> = [];
    if (query.type === "all" || query.type === "movie") {
      for (const m of this.movies) {
        items.push({
          tmdbId: m.tmdbId,
          mediaType: "movie",
          title: m.title,
          originalTitle: m.originalTitle,
          overview: m.overview,
          releaseDate: m.releaseDate,
          posterUrl: m.posterUrl,
          backdropUrl: m.backdropUrl,
          voteAverage: m.voteAverage,
          pop: m.popularity ?? 0,
        });
      }
    }
    if (query.type === "all" || query.type === "tv_show") {
      for (const s of this.tvShows) {
        items.push({
          tmdbId: s.tmdbId,
          mediaType: "tv_show",
          title: s.title,
          originalTitle: s.originalTitle,
          overview: s.overview,
          releaseDate: s.firstAirDate,
          posterUrl: s.posterUrl,
          backdropUrl: s.backdropUrl,
          voteAverage: s.voteAverage,
          pop: s.popularity ?? 0,
        });
      }
    }
    items.sort((a, b) => b.pop - a.pop);
    const { slice, page, totalPages } = paginate(items, query.page);
    return {
      items: slice.map(({ pop: _pop, ...rest }) => rest),
      page,
      totalPages,
      totalResults: items.length,
    };
  }

  async getTvShowDetails(tmdbId: string): Promise<TmdbTvShowData | null> {
    return this.tvById.get(tmdbId) ?? null;
  }

  async getTvSeasonDetails(tmdbId: string, seasonNumber: number): Promise<TmdbTvSeasonData | null> {
    const show = this.tvById.get(tmdbId);
    if (!show) return null;
    const season = show.seasons.find((s) => s.seasonNumber === seasonNumber);
    if (!season) return null;
    const explicit = show.seasonEpisodes?.[String(seasonNumber)];
    const episodes =
      explicit && explicit.length > 0 ? explicit : synthesizeSeasonEpisodes(show, season);
    return {
      tmdbId: show.tmdbId,
      tmdbSeasonId: season.tmdbSeasonId,
      seasonNumber: season.seasonNumber,
      name: season.name,
      overview: season.overview,
      airDate: season.airDate,
      posterUrl: season.posterUrl ?? show.posterUrl,
      episodes,
    };
  }

  async getMediaExtras(
    mediaType: "movie" | "tv_show",
    tmdbId: string,
  ): Promise<MediaExtrasResponse> {
    if (mediaType === "movie") {
      const target = this.movieById.get(tmdbId);
      const targetGenres = new Set(target?.genres.map((g) => g.slug) ?? []);
      const recs = this.movies
        .filter((m) => m.tmdbId !== tmdbId)
        .sort((a, b) => {
          const aShared = a.genres.filter((g) => targetGenres.has(g.slug)).length;
          const bShared = b.genres.filter((g) => targetGenres.has(g.slug)).length;
          return bShared - aShared || (b.popularity ?? 0) - (a.popularity ?? 0);
        })
        .slice(0, 8)
        .map((m) => ({
          tmdbId: m.tmdbId,
          mediaType: "movie" as const,
          title: m.title,
          releaseDate: m.releaseDate,
          posterUrl: m.posterUrl,
          voteAverage: m.voteAverage,
        }));
      return {
        posters: target?.posterUrl
          ? [{ url: target.posterUrl, width: 342, height: 513, aspectRatio: 0.667, kind: "poster" }]
          : [],
        backdrops: target?.backdropUrl
          ? [
              {
                url: target.backdropUrl,
                width: 780,
                height: 439,
                aspectRatio: 1.778,
                kind: "backdrop",
              },
            ]
          : [],
        recommendations: recs,
        attribution: this.attribution,
      };
    }

    const target = this.tvById.get(tmdbId);
    const targetGenres = new Set(target?.genres.map((g) => g.slug) ?? []);
    const recs = this.tvShows
      .filter((s) => s.tmdbId !== tmdbId)
      .sort((a, b) => {
        const aShared = a.genres.filter((g) => targetGenres.has(g.slug)).length;
        const bShared = b.genres.filter((g) => targetGenres.has(g.slug)).length;
        return bShared - aShared || (b.popularity ?? 0) - (a.popularity ?? 0);
      })
      .slice(0, 8)
      .map((s) => ({
        tmdbId: s.tmdbId,
        mediaType: "tv_show" as const,
        title: s.title,
        releaseDate: s.firstAirDate,
        posterUrl: s.posterUrl,
        voteAverage: s.voteAverage,
      }));
    return {
      posters: target?.posterUrl
        ? [{ url: target.posterUrl, width: 342, height: 513, aspectRatio: 0.667, kind: "poster" }]
        : [],
      backdrops: target?.backdropUrl
        ? [
            {
              url: target.backdropUrl,
              width: 780,
              height: 439,
              aspectRatio: 1.778,
              kind: "backdrop",
            },
          ]
        : [],
      recommendations: recs,
      attribution: this.attribution,
    };
  }
}
