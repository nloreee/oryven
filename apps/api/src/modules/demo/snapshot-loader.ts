import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Logger } from "@oryven/config";
import { DEMO_CATALOG_MAX_ITEMS, type DemoCatalogSnapshot } from "./snapshot-types.ts";

/**
 * Minimal built-in fallback snapshot used only if no external snapshot JSON file
 * is mounted or readable. Ensures the demo never crashes even in degraded environments.
 */
export function buildFallbackDemoSnapshot(): DemoCatalogSnapshot {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: "builtin-fallback",
    maxItems: DEMO_CATALOG_MAX_ITEMS,
    movies: [
      {
        tmdbId: "693134",
        imdbId: "tt15239678",
        title: "Dune: Part Two",
        originalTitle: "Dune: Part Two",
        overview:
          "Paul Atreides unites with Chani and the Fremen while seeking revenge against the conspirators who destroyed his family.",
        releaseDate: "2024-02-27",
        runtimeMinutes: 167,
        tagline: "Long live the fighters.",
        status: "Released",
        posterUrl: "https://image.tmdb.org/t/p/w342/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
        backdropUrl: "https://image.tmdb.org/t/p/w780/xOMo8BRK7PfcJv9JCnx7s5hj0PX.jpg",
        voteAverage: 8.2,
        popularity: 1000,
        genres: [
          { slug: "science-fiction", name: "Science Fiction" },
          { slug: "adventure", name: "Adventure" },
        ],
        directors: [
          {
            externalId: "137427",
            name: "Denis Villeneuve",
            role: "director",
            characterName: null,
            profileUrl: null,
            orderIndex: 0,
          },
        ],
        cast: [
          {
            externalId: "1190668",
            name: "Timothée Chalamet",
            role: "cast",
            characterName: "Paul Atreides",
            profileUrl: null,
            orderIndex: 0,
          },
          {
            externalId: "505710",
            name: "Zendaya",
            role: "cast",
            characterName: "Chani",
            profileUrl: null,
            orderIndex: 1,
          },
        ],
      },
      {
        tmdbId: "157336",
        imdbId: "tt0816692",
        title: "Interstellar",
        originalTitle: "Interstellar",
        overview:
          "The adventures of a group of explorers who make use of a newly discovered wormhole to surpass the limitations on human space travel.",
        releaseDate: "2014-11-05",
        runtimeMinutes: 169,
        tagline: "Mankind was born on Earth. It was never meant to die here.",
        status: "Released",
        posterUrl: "https://image.tmdb.org/t/p/w342/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg",
        backdropUrl: "https://image.tmdb.org/t/p/w780/xJHokMbljvjADYdit5fK5VQsXEG.jpg",
        voteAverage: 8.4,
        popularity: 960,
        genres: [
          { slug: "science-fiction", name: "Science Fiction" },
          { slug: "drama", name: "Drama" },
        ],
        directors: [
          {
            externalId: "525",
            name: "Christopher Nolan",
            role: "director",
            characterName: null,
            profileUrl: null,
            orderIndex: 0,
          },
        ],
        cast: [
          {
            externalId: "10297",
            name: "Matthew McConaughey",
            role: "cast",
            characterName: "Cooper",
            profileUrl: null,
            orderIndex: 0,
          },
          {
            externalId: "1813",
            name: "Anne Hathaway",
            role: "cast",
            characterName: "Brand",
            profileUrl: null,
            orderIndex: 1,
          },
        ],
      },
    ],
    tvShows: [
      {
        tmdbId: "95396",
        title: "Severance",
        originalTitle: "Severance",
        overview:
          "Mark leads a team of office workers whose memories have been surgically divided between their work and personal lives.",
        firstAirDate: "2022-02-18",
        lastAirDate: "2025-03-21",
        numberOfSeasons: 2,
        numberOfEpisodes: 19,
        episodeRunTimeMinutes: 50,
        tagline: "There's more to work than life.",
        status: "Returning Series",
        inProduction: true,
        posterUrl: "https://image.tmdb.org/t/p/w342/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg",
        backdropUrl: null,
        voteAverage: 8.4,
        popularity: 980,
        networks: ["Apple TV+"],
        genres: [
          { slug: "drama", name: "Drama" },
          { slug: "mystery", name: "Mystery" },
          { slug: "science-fiction", name: "Science Fiction" },
        ],
        creators: [{ externalId: "2492197", name: "Dan Erickson", profileUrl: null }],
        cast: [
          {
            externalId: "36801",
            name: "Adam Scott",
            role: "cast",
            characterName: "Mark Scout",
            profileUrl: null,
            orderIndex: 0,
          },
          {
            externalId: "1231",
            name: "Britt Lower",
            role: "cast",
            characterName: "Helly R.",
            profileUrl: null,
            orderIndex: 1,
          },
        ],
        seasons: [
          {
            tmdbSeasonId: "139729",
            seasonNumber: 1,
            name: "Season 1",
            overview: "Mark Scout begins to unravel the mystery at Lumon Industries.",
            airDate: "2022-02-18",
            posterUrl: "https://image.tmdb.org/t/p/w342/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg",
            episodeCount: 9,
          },
          {
            tmdbSeasonId: "394001",
            seasonNumber: 2,
            name: "Season 2",
            overview:
              "Mark and his friends learn the dire consequences of trifling with the severance barrier.",
            airDate: "2025-01-17",
            posterUrl: "https://image.tmdb.org/t/p/w342/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg",
            episodeCount: 10,
          },
        ],
      },
    ],
    anime: [
      {
        anilistId: "154587",
        title: "Frieren: Beyond Journey's End",
        originalTitle: "葬送のフリーレン",
        overview:
          "After a ten-year quest to defeat the Demon King, the elven mage Frieren embarks on a new journey to understand humanity.",
        releaseDate: "2023-09-29",
        posterUrl:
          "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587-qQTzQnEJJ3oB.jpg",
        backdropUrl:
          "https://s4.anilist.co/file/anilistcdn/media/anime/banner/154587-ivXNJ23SM1xB.jpg",
        episodes: 28,
        durationMinutes: 24,
        season: "FALL",
        seasonYear: 2023,
        status: "FINISHED",
        averageScore: 9.1,
        genres: ["Adventure", "Drama", "Fantasy"],
      },
    ],
  };
}

export function loadDemoCatalogSnapshot(
  configuredPath?: string,
  logger?: Logger,
): DemoCatalogSnapshot {
  const candidates = [
    configuredPath,
    resolve(process.cwd(), "infrastructure/demo/catalog-snapshot.json"),
    resolve(process.cwd(), "demo/catalog-snapshot.json"),
    "/app/demo/catalog-snapshot.json",
  ].filter((p): p is string => Boolean(p && p.trim().length > 0));

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const raw = readFileSync(candidate, "utf8");
      const parsed = JSON.parse(raw) as Partial<DemoCatalogSnapshot>;
      if (
        parsed &&
        parsed.version === 1 &&
        Array.isArray(parsed.movies) &&
        Array.isArray(parsed.tvShows)
      ) {
        const snapshot: DemoCatalogSnapshot = {
          version: 1,
          generatedAt:
            typeof parsed.generatedAt === "string" ? parsed.generatedAt : new Date().toISOString(),
          source: typeof parsed.source === "string" ? parsed.source : "file",
          maxItems: DEMO_CATALOG_MAX_ITEMS,
          movies: parsed.movies.slice(0, DEMO_CATALOG_MAX_ITEMS),
          tvShows: parsed.tvShows.slice(
            0,
            Math.max(0, DEMO_CATALOG_MAX_ITEMS - parsed.movies.length),
          ),
          anime: Array.isArray(parsed.anime) ? parsed.anime.slice(0, 100) : [],
        };
        logger?.info("demo.snapshot_loaded", {
          path: candidate,
          movies: snapshot.movies.length,
          tvShows: snapshot.tvShows.length,
          anime: snapshot.anime.length,
          generatedAt: snapshot.generatedAt,
        });
        return snapshot;
      }
    } catch (err) {
      logger?.warn("demo.snapshot_load_failed", {
        path: candidate,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  logger?.warn("demo.snapshot_fallback", {
    message: "No external demo catalog snapshot found; using minimal built-in fallback.",
  });
  return buildFallbackDemoSnapshot();
}
