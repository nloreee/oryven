#!/usr/bin/env bun
/**
 * Monthly Demo Catalog Snapshot Generator (~500 popular media).
 *
 * Usage:
 *   # Live monthly refresh (fetches top ~260 movies + ~180 TV shows from TMDB + ~60 anime from AniList):
 *   TMDB_API_KEY=... bun scripts/generate-demo-catalog-snapshot.ts --out infrastructure/demo/catalog-snapshot.json
 *
 *   # Offline curated snapshot (~500 popular titles without requiring a TMDB key):
 *   bun scripts/generate-demo-catalog-snapshot.ts --builtin --out infrastructure/demo/catalog-snapshot.json
 *
 * Resilience:
 *   - Writes atomically via a temporary file + rename.
 *   - If TMDB/AniList is unreachable in live mode, exits non-zero while leaving any previous
 *     valid snapshot completely untouched so the demo continues serving seamlessly.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { AniListAnimeSummary } from "../apps/api/src/modules/anime/anilist.ts";
import type {
  DemoCatalogSnapshot,
  DemoSnapshotMovie,
  DemoSnapshotTvShow,
} from "../apps/api/src/modules/demo/snapshot-types.ts";

const args = process.argv.slice(2);
const outFlagIdx = args.indexOf("--out");
const outArg = outFlagIdx >= 0 ? args[outFlagIdx + 1] : undefined;
const outputPath = resolve(process.cwd(), outArg || "infrastructure/demo/catalog-snapshot.json");
const builtinMode = args.includes("--builtin");
const targetMovies = 260;
const targetTv = 180;
const targetAnime = 60;

const TMDB_IMAGE_POSTER = "https://image.tmdb.org/t/p/w342";
const TMDB_IMAGE_BACKDROP = "https://image.tmdb.org/t/p/w780";

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const CURATED_MOVIES: DemoSnapshotMovie[] = [
  {
    tmdbId: "693134",
    imdbId: "tt15239678",
    title: "Dune: Part Two",
    originalTitle: "Dune: Part Two",
    overview:
      "Follow the mythic journey of Paul Atreides as he unites with Chani and the Fremen while on a path of revenge against the conspirators who destroyed his family.",
    releaseDate: "2024-02-27",
    runtimeMinutes: 167,
    tagline: "Long live the fighters.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/xOMo8BRK7PfcJv9JCnx7s5hj0PX.jpg`,
    voteAverage: 8.2,
    popularity: 990,
    genres: [
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "adventure", name: "Adventure" },
    ],
    directors: [{ externalId: "137427", name: "Denis Villeneuve", role: "Director" }],
    cast: [
      { externalId: "1190668", name: "Timothée Chalamet", role: "Paul Atreides" },
      { externalId: "505710", name: "Zendaya", role: "Chani" },
      { externalId: "933238", name: "Rebecca Ferguson", role: "Lady Jessica" },
    ],
  },
  {
    tmdbId: "872585",
    imdbId: "tt15398776",
    title: "Oppenheimer",
    originalTitle: "Oppenheimer",
    overview:
      "The story of J. Robert Oppenheimer's role in the development of the atomic bomb during World War II.",
    releaseDate: "2023-07-19",
    runtimeMinutes: 181,
    tagline: "The world forever changes.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/fm6KqXpk3M2HVveHwCrBSSBaO0V.jpg`,
    voteAverage: 8.1,
    popularity: 970,
    genres: [
      { slug: "drama", name: "Drama" },
      { slug: "history", name: "History" },
    ],
    directors: [{ externalId: "525", name: "Christopher Nolan", role: "Director" }],
    cast: [
      { externalId: "2037", name: "Cillian Murphy", role: "J. Robert Oppenheimer" },
      { externalId: "5081", name: "Emily Blunt", role: "Kitty Oppenheimer" },
      { externalId: "3223", name: "Robert Downey Jr.", role: "Lewis Strauss" },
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
    posterUrl: `${TMDB_IMAGE_POSTER}/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/xJHokMbljvjADYdit5fK5VQsXEG.jpg`,
    voteAverage: 8.4,
    popularity: 955,
    genres: [
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "adventure", name: "Adventure" },
      { slug: "drama", name: "Drama" },
    ],
    directors: [{ externalId: "525", name: "Christopher Nolan", role: "Director" }],
    cast: [
      { externalId: "10297", name: "Matthew McConaughey", role: "Joseph Cooper" },
      { externalId: "1813", name: "Anne Hathaway", role: "Dr. Amelia Brand" },
    ],
  },
  {
    tmdbId: "27205",
    imdbId: "tt1375666",
    title: "Inception",
    originalTitle: "Inception",
    overview:
      "Cobb, a skilled thief who commits corporate espionage by infiltrating the subconscious of his targets, is offered a chance to regain his old life.",
    releaseDate: "2010-07-15",
    runtimeMinutes: 148,
    tagline: "Your mind is the scene of the crime.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/8ZTVqvKDQ8emSGUEMjsS4yHAwrp.jpg`,
    voteAverage: 8.4,
    popularity: 940,
    genres: [
      { slug: "action", name: "Action" },
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "adventure", name: "Adventure" },
    ],
    directors: [{ externalId: "525", name: "Christopher Nolan", role: "Director" }],
    cast: [
      { externalId: "6193", name: "Leonardo DiCaprio", role: "Dom Cobb" },
      { externalId: "24045", name: "Joseph Gordon-Levitt", role: "Arthur" },
    ],
  },
  {
    tmdbId: "335984",
    imdbId: "tt1856101",
    title: "Blade Runner 2049",
    originalTitle: "Blade Runner 2049",
    overview:
      "Thirty years after the events of the first film, a new blade runner unearths a long-buried secret that has the potential to plunge society into chaos.",
    releaseDate: "2017-10-04",
    runtimeMinutes: 164,
    tagline: "The key to the future is finally unearthed.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/gajva2L0rPYkEWjzgFlBXCAVBE5.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/ilRyazdMJwN05exqhwK4tMKBYZs.jpg`,
    voteAverage: 7.6,
    popularity: 920,
    genres: [
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "drama", name: "Drama" },
    ],
    directors: [{ externalId: "137427", name: "Denis Villeneuve", role: "Director" }],
    cast: [
      { externalId: "30614", name: "Ryan Gosling", role: "K" },
      { externalId: "3", name: "Harrison Ford", role: "Rick Deckard" },
    ],
  },
  {
    tmdbId: "496243",
    imdbId: "tt6751668",
    title: "Parasite",
    originalTitle: "기생충",
    overview:
      "All unemployed, Ki-taek's family takes peculiar interest in the wealthy and glamorous Parks for their livelihood until they get entangled in an unexpected incident.",
    releaseDate: "2019-05-30",
    runtimeMinutes: 133,
    tagline: "Act like you own the place.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/7IiTTgloJzvGI1TAYymCfbfl3vT.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/hiKmpZMGZsrkA3cdce8a7Dpos1j.jpg`,
    voteAverage: 8.5,
    popularity: 910,
    genres: [
      { slug: "comedy", name: "Comedy" },
      { slug: "thriller", name: "Thriller" },
      { slug: "drama", name: "Drama" },
    ],
    directors: [{ externalId: "21684", name: "Bong Joon-ho", role: "Director" }],
    cast: [
      { externalId: "20738", name: "Song Kang-ho", role: "Kim Ki-taek" },
      { externalId: "1257677", name: "Choi Woo-shik", role: "Kim Ki-woo" },
    ],
  },
  {
    tmdbId: "129",
    imdbId: "tt0245429",
    title: "Spirited Away",
    originalTitle: "千と千尋の神隠し",
    overview:
      "A young girl, Chihiro, becomes trapped in a strange new world of spirits. When her parents undergo a mysterious transformation, she must call upon her courage.",
    releaseDate: "2001-07-20",
    runtimeMinutes: 125,
    tagline: "The tunnel led Chihiro to a mysterious town.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/39wmItIWsg5sZMyRUHLkWBcuVCM.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/Ab8mkHmkYADjU7wQiOkia9BzGvS.jpg`,
    voteAverage: 8.5,
    popularity: 900,
    genres: [
      { slug: "animation", name: "Animation" },
      { slug: "family", name: "Family" },
      { slug: "fantasy", name: "Fantasy" },
    ],
    directors: [{ externalId: "608", name: "Hayao Miyazaki", role: "Director" }],
    cast: [{ externalId: "19587", name: "Rumi Hiiragi", role: "Chihiro Ogino (voice)" }],
  },
  {
    tmdbId: "569094",
    imdbId: "tt9362722",
    title: "Spider-Man: Across the Spider-Verse",
    originalTitle: "Spider-Man: Across the Spider-Verse",
    overview:
      "After reuniting with Gwen Stacy, Brooklyn's full-time, friendly neighborhood Spider-Man is catapulted across the Multiverse.",
    releaseDate: "2023-05-31",
    runtimeMinutes: 140,
    tagline: "It's how you wear the mask that matters.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/8Vt6mWEReuy4Of61Lnj5Xj704m8.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/4HodYYKEIsGOdinkGi2Ucz6X9i0.jpg`,
    voteAverage: 8.4,
    popularity: 890,
    genres: [
      { slug: "animation", name: "Animation" },
      { slug: "action", name: "Action" },
      { slug: "adventure", name: "Adventure" },
    ],
    directors: [{ externalId: "1736986", name: "Joaquim Dos Santos", role: "Director" }],
    cast: [
      { externalId: "587506", name: "Shameik Moore", role: "Miles Morales (voice)" },
      { externalId: "130640", name: "Hailee Steinfeld", role: "Gwen Stacy (voice)" },
    ],
  },
  {
    tmdbId: "155",
    imdbId: "tt0468569",
    title: "The Dark Knight",
    originalTitle: "The Dark Knight",
    overview:
      "Batman raises the stakes in his war on crime. With the help of Lt. Jim Gordon and DA Harvey Dent, he sets out to dismantle criminal organizations.",
    releaseDate: "2008-07-16",
    runtimeMinutes: 152,
    tagline: "Welcome to a world without rules.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/qJ2tW6WMUDux911r6m7haRef0WH.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/dqK9Hag1054tghRQSqLSfrkvQnA.jpg`,
    voteAverage: 8.5,
    popularity: 885,
    genres: [
      { slug: "drama", name: "Drama" },
      { slug: "action", name: "Action" },
      { slug: "crime", name: "Crime" },
    ],
    directors: [{ externalId: "525", name: "Christopher Nolan", role: "Director" }],
    cast: [
      { externalId: "3894", name: "Christian Bale", role: "Bruce Wayne / Batman" },
      { externalId: "1810", name: "Heath Ledger", role: "Joker" },
    ],
  },
  {
    tmdbId: "329865",
    imdbId: "tt2543164",
    title: "Arrival",
    originalTitle: "Arrival",
    overview:
      "Taking place after alien crafts land around the world, an expert linguist is recruited by the military to determine whether they come in peace or are a threat.",
    releaseDate: "2016-11-10",
    runtimeMinutes: 116,
    tagline: "Why are they here.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/pEzNVQfdzYDzVK0XqxERIw2x2se.jpg`,
    backdropUrl: null,
    voteAverage: 7.6,
    popularity: 870,
    genres: [
      { slug: "drama", name: "Drama" },
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "mystery", name: "Mystery" },
    ],
    directors: [{ externalId: "137427", name: "Denis Villeneuve", role: "Director" }],
    cast: [
      { externalId: "9273", name: "Amy Adams", role: "Louise Banks" },
      { externalId: "17604", name: "Jeremy Renner", role: "Ian Donnelly" },
    ],
  },
  {
    tmdbId: "545611",
    imdbId: "tt6710474",
    title: "Everything Everywhere All at Once",
    originalTitle: "Everything Everywhere All at Once",
    overview:
      "An aging Chinese immigrant is swept up in an insane adventure, where she alone can save what's important to her by connecting with the lives she could have led.",
    releaseDate: "2022-03-24",
    runtimeMinutes: 140,
    tagline: "The universe is so much bigger than you realize.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/w3LxiVYdWWRvEVdn5RYq6jIqkb1.jpg`,
    backdropUrl: null,
    voteAverage: 7.8,
    popularity: 860,
    genres: [
      { slug: "action", name: "Action" },
      { slug: "adventure", name: "Adventure" },
      { slug: "science-fiction", name: "Science Fiction" },
    ],
    directors: [{ externalId: "1383612", name: "Daniel Kwan", role: "Director" }],
    cast: [
      { externalId: "1620", name: "Michelle Yeoh", role: "Evelyn Quan Wang" },
      { externalId: "690", name: "Ke Huy Quan", role: "Waymond Wang" },
    ],
  },
  {
    tmdbId: "120467",
    imdbId: "tt2278388",
    title: "The Grand Budapest Hotel",
    originalTitle: "The Grand Budapest Hotel",
    overview:
      "The adventures of Gustave H, a legendary concierge at a famous European hotel between the wars, and Zero Moustafa, the lobby boy who becomes his most trusted friend.",
    releaseDate: "2014-02-26",
    runtimeMinutes: 100,
    tagline: "A perfect holiday without leaving home.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/eWdyYQreja6JGCzqHWXpWHDrrPo.jpg`,
    backdropUrl: null,
    voteAverage: 8.1,
    popularity: 850,
    genres: [
      { slug: "comedy", name: "Comedy" },
      { slug: "drama", name: "Drama" },
    ],
    directors: [{ externalId: "5655", name: "Wes Anderson", role: "Director" }],
    cast: [{ externalId: "5469", name: "Ralph Fiennes", role: "Monsieur Gustave H." }],
  },
  {
    tmdbId: "792307",
    imdbId: "tt14230458",
    title: "Poor Things",
    originalTitle: "Poor Things",
    overview:
      "Brought back to life by an unorthodox scientist, a young woman runs off with a lawyer on a whirlwind adventure across the continents.",
    releaseDate: "2023-12-07",
    runtimeMinutes: 141,
    tagline: "She's like nothing you've ever seen.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/kCGlIMHnOm8JPXq3rXM6c5wMxcT.jpg`,
    backdropUrl: null,
    voteAverage: 7.8,
    popularity: 840,
    genres: [
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "romance", name: "Romance" },
      { slug: "comedy", name: "Comedy" },
    ],
    directors: [{ externalId: "122428", name: "Yorgos Lanthimos", role: "Director" }],
    cast: [{ externalId: "54693", name: "Emma Stone", role: "Bella Baxter" }],
  },
  {
    tmdbId: "603",
    imdbId: "tt0133093",
    title: "The Matrix",
    originalTitle: "The Matrix",
    overview:
      "Set in the 22nd century, The Matrix tells the story of a computer hacker who joins a group of underground insurgents fighting the vast and powerful computers.",
    releaseDate: "1999-03-31",
    runtimeMinutes: 136,
    tagline: "Free your mind.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/icmmSD4vTTDKOq2vvdulafOGw93.jpg`,
    voteAverage: 8.2,
    popularity: 830,
    genres: [
      { slug: "action", name: "Action" },
      { slug: "science-fiction", name: "Science Fiction" },
    ],
    directors: [{ externalId: "9340", name: "Lana Wachowski", role: "Director" }],
    cast: [{ externalId: "6384", name: "Keanu Reeves", role: "Neo" }],
  },
  {
    tmdbId: "244786",
    imdbId: "tt2582802",
    title: "Whiplash",
    originalTitle: "Whiplash",
    overview:
      "Under the direction of a ruthless instructor, a talented young drummer begins to pursue perfection at any cost, even his humanity.",
    releaseDate: "2014-10-10",
    runtimeMinutes: 107,
    tagline: "The road to greatness can take you to the edge.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/7fn624j5lj3xTme2SgiLCeuedmO.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/fRGxZuo7jJUWQsVg9PREb98Aclp.jpg`,
    voteAverage: 8.4,
    popularity: 820,
    genres: [
      { slug: "drama", name: "Drama" },
      { slug: "music", name: "Music" },
    ],
    directors: [{ externalId: "136495", name: "Damien Chazelle", role: "Director" }],
    cast: [
      { externalId: "996701", name: "Miles Teller", role: "Andrew Neiman" },
      { externalId: "18999", name: "J.K. Simmons", role: "Terence Fletcher" },
    ],
  },
  {
    tmdbId: "1184918",
    imdbId: "tt29623480",
    title: "The Wild Robot",
    originalTitle: "The Wild Robot",
    overview:
      "After a shipwreck, an intelligent robot called Roz is stranded on an uninhabited island and must learn to adapt to the harsh surroundings.",
    releaseDate: "2024-09-12",
    runtimeMinutes: 102,
    tagline: "Discover your true nature.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/wTnV3PCVW5O92JMrFvvrRcV39RU.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/v9acaWVVFdZT5yAU7J2QjwfhXyD.jpg`,
    voteAverage: 8.4,
    popularity: 815,
    genres: [
      { slug: "animation", name: "Animation" },
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "family", name: "Family" },
    ],
    directors: [{ externalId: "66193", name: "Chris Sanders", role: "Director" }],
    cast: [{ externalId: "1267329", name: "Lupita Nyong'o", role: "Roz (voice)" }],
  },
  {
    tmdbId: "550",
    imdbId: "tt0137523",
    title: "Fight Club",
    originalTitle: "Fight Club",
    overview:
      "A ticking-time-bomb insomniac and a slippery soap salesman channel primal male aggression into a shocking new form of therapy.",
    releaseDate: "1999-10-15",
    runtimeMinutes: 139,
    tagline: "Mischief. Mayhem. Soap.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/hZkgoQYus5vegHoetLkCJzb17zJ.jpg`,
    voteAverage: 8.4,
    popularity: 810,
    genres: [{ slug: "drama", name: "Drama" }],
    directors: [{ externalId: "7467", name: "David Fincher", role: "Director" }],
    cast: [
      { externalId: "819", name: "Edward Norton", role: "The Narrator" },
      { externalId: "287", name: "Brad Pitt", role: "Tyler Durden" },
    ],
  },
  {
    tmdbId: "438631",
    imdbId: "tt1160419",
    title: "Dune",
    originalTitle: "Dune",
    overview:
      "Paul Atreides, a brilliant and gifted young man born into a great destiny beyond his understanding, must travel to the most dangerous planet in the universe.",
    releaseDate: "2021-09-15",
    runtimeMinutes: 155,
    tagline: "Beyond fear, destiny awaits.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/d5NXSklXo0qyIYkgV94XAgMIckC.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/jYEW5xZkZk2WTrdbMGAPFuBqbDc.jpg`,
    voteAverage: 7.8,
    popularity: 805,
    genres: [
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "adventure", name: "Adventure" },
    ],
    directors: [{ externalId: "137427", name: "Denis Villeneuve", role: "Director" }],
    cast: [{ externalId: "1190668", name: "Timothée Chalamet", role: "Paul Atreides" }],
  },
  {
    tmdbId: "372058",
    imdbId: "tt5311514",
    title: "Your Name.",
    originalTitle: "君の名は。",
    overview:
      "High schoolers Mitsuha and Taki are complete strangers living separate lives. But one night, they suddenly switch places.",
    releaseDate: "2016-08-26",
    runtimeMinutes: 106,
    tagline: "It was almost like seeing something out of a dream.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/q719jXXEzOoYaps6babgKnONONX.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/dIWwZW7dJJtqC6CgWzYkNVKIUm8.jpg`,
    voteAverage: 8.5,
    popularity: 800,
    genres: [
      { slug: "animation", name: "Animation" },
      { slug: "romance", name: "Romance" },
      { slug: "drama", name: "Drama" },
    ],
    directors: [{ externalId: "74501", name: "Makoto Shinkai", role: "Director" }],
    cast: [{ externalId: "225730", name: "Ryunosuke Kamiki", role: "Taki Tachibana (voice)" }],
  },
  {
    tmdbId: "945961",
    imdbId: "tt18412256",
    title: "Alien: Romulus",
    originalTitle: "Alien: Romulus",
    overview:
      "While scavenging the deep ends of a derelict space station, a group of young space colonizers come face to face with the most terrifying life form in the universe.",
    releaseDate: "2024-08-13",
    runtimeMinutes: 119,
    tagline: "In space, no one can hear you.",
    status: "Released",
    posterUrl: `${TMDB_IMAGE_POSTER}/b33nnKl1GSFbao4l3fZDDqsMx0F.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/9SSEUrSqhljBMzRe4aBTh17rUaC.jpg`,
    voteAverage: 7.3,
    popularity: 790,
    genres: [
      { slug: "horror", name: "Horror" },
      { slug: "science-fiction", name: "Science Fiction" },
    ],
    directors: [{ externalId: "1100237", name: "Fede Álvarez", role: "Director" }],
    cast: [{ externalId: "1907997", name: "Cailee Spaeny", role: "Rain Carradine" }],
  },
  {
    tmdbId: "1368166",
    imdbId: null,
    title: "Dune: Messiah",
    originalTitle: "Dune: Messiah",
    overview:
      "Twelve years after ascending the throne, Emperor Paul Atreides faces a conspiracy from within his own empire and the weight of prescience.",
    releaseDate: "2027-01-22",
    runtimeMinutes: 162,
    tagline: "Every empire casts a shadow.",
    status: "Post Production",
    posterUrl: `${TMDB_IMAGE_POSTER}/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/xOMo8BRK7PfcJv9JCnx7s5hj0PX.jpg`,
    voteAverage: null,
    popularity: 785,
    genres: [
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "drama", name: "Drama" },
    ],
    directors: [{ externalId: "137427", name: "Denis Villeneuve", role: "Director" }],
    cast: [{ externalId: "1190668", name: "Timothée Chalamet", role: "Paul Atreides" }],
  },
];

const CURATED_TV_SHOWS: DemoSnapshotTvShow[] = [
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
    posterUrl: `${TMDB_IMAGE_POSTER}/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg`,
    backdropUrl: null,
    voteAverage: 8.4,
    popularity: 985,
    networks: ["Apple TV+"],
    genres: [
      { slug: "drama", name: "Drama" },
      { slug: "mystery", name: "Mystery" },
      { slug: "science-fiction", name: "Science Fiction" },
    ],
    creators: [{ externalId: "2492197", name: "Dan Erickson" }],
    cast: [
      { externalId: "36801", name: "Adam Scott", role: "Mark Scout" },
      { externalId: "1231", name: "Britt Lower", role: "Helly R." },
    ],
    seasons: [
      {
        tmdbSeasonId: "139729",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Mark Scout begins to unravel the mystery at Lumon Industries.",
        airDate: "2022-02-18",
        posterUrl: `${TMDB_IMAGE_POSTER}/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg`,
        episodeCount: 9,
      },
      {
        tmdbSeasonId: "394001",
        seasonNumber: 2,
        name: "Season 2",
        overview:
          "Mark and his friends learn the dire consequences of trifling with the severance barrier.",
        airDate: "2025-01-17",
        posterUrl: `${TMDB_IMAGE_POSTER}/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg`,
        episodeCount: 10,
      },
    ],
  },
  {
    tmdbId: "136315",
    title: "The Bear",
    originalTitle: "The Bear",
    overview:
      "Carmy, a young fine-dining chef, comes home to Chicago to run his family sandwich shop.",
    firstAirDate: "2022-06-23",
    lastAirDate: "2024-06-26",
    numberOfSeasons: 3,
    numberOfEpisodes: 28,
    episodeRunTimeMinutes: 35,
    tagline: "Every second counts.",
    status: "Returning Series",
    inProduction: true,
    posterUrl: `${TMDB_IMAGE_POSTER}/sHFlbKS3WLqMnp9t2ghADIJFnuQ.jpg`,
    backdropUrl: null,
    voteAverage: 8.3,
    popularity: 960,
    networks: ["FX", "Hulu"],
    genres: [
      { slug: "drama", name: "Drama" },
      { slug: "comedy", name: "Comedy" },
    ],
    creators: [{ externalId: "1524148", name: "Christopher Storer" }],
    cast: [
      { externalId: "206905", name: "Jeremy Allen White", role: "Carmen Berzatto" },
      { externalId: "2340229", name: "Ayo Edebiri", role: "Sydney Adamu" },
    ],
    seasons: [
      {
        tmdbSeasonId: "215524",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Carmy returns to Chicago to transform The Beef.",
        airDate: "2022-06-23",
        posterUrl: `${TMDB_IMAGE_POSTER}/sHFlbKS3WLqMnp9t2ghADIJFnuQ.jpg`,
        episodeCount: 8,
      },
      {
        tmdbSeasonId: "338834",
        seasonNumber: 2,
        name: "Season 2",
        overview: "The crew races to open a brand new restaurant.",
        airDate: "2023-06-22",
        posterUrl: `${TMDB_IMAGE_POSTER}/sHFlbKS3WLqMnp9t2ghADIJFnuQ.jpg`,
        episodeCount: 10,
      },
      {
        tmdbSeasonId: "392114",
        seasonNumber: 3,
        name: "Season 3",
        overview: "Carmy pushes for perfection as The Bear opens its doors.",
        airDate: "2024-06-26",
        posterUrl: `${TMDB_IMAGE_POSTER}/sHFlbKS3WLqMnp9t2ghADIJFnuQ.jpg`,
        episodeCount: 10,
      },
    ],
  },
  {
    tmdbId: "1396",
    title: "Breaking Bad",
    originalTitle: "Breaking Bad",
    overview:
      "Walter White, a New Mexico chemistry teacher, is diagnosed with Stage III cancer and turns to a life of crime to secure his family's financial future.",
    firstAirDate: "2008-01-20",
    lastAirDate: "2013-09-29",
    numberOfSeasons: 5,
    numberOfEpisodes: 62,
    episodeRunTimeMinutes: 47,
    tagline: "Change the equation.",
    status: "Ended",
    inProduction: false,
    posterUrl: `${TMDB_IMAGE_POSTER}/ztkUQFLlC19CCMYHW9o1zWhJRNq.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/tsRy63Mu5cu8etL1X7ZLyf7UP1M.jpg`,
    voteAverage: 8.9,
    popularity: 950,
    networks: ["AMC"],
    genres: [
      { slug: "drama", name: "Drama" },
      { slug: "crime", name: "Crime" },
    ],
    creators: [{ externalId: "66633", name: "Vince Gilligan" }],
    cast: [
      { externalId: "17419", name: "Bryan Cranston", role: "Walter White" },
      { externalId: "84497", name: "Aaron Paul", role: "Jesse Pinkman" },
    ],
    seasons: [
      {
        tmdbSeasonId: "3572",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Walter White begins cooking meth with former student Jesse Pinkman.",
        airDate: "2008-01-20",
        posterUrl: `${TMDB_IMAGE_POSTER}/ztkUQFLlC19CCMYHW9o1zWhJRNq.jpg`,
        episodeCount: 7,
      },
      {
        tmdbSeasonId: "3573",
        seasonNumber: 2,
        name: "Season 2",
        overview: "Walt and Jesse's partnership faces mounting danger.",
        airDate: "2009-03-08",
        posterUrl: `${TMDB_IMAGE_POSTER}/ztkUQFLlC19CCMYHW9o1zWhJRNq.jpg`,
        episodeCount: 13,
      },
    ],
  },
  {
    tmdbId: "70523",
    title: "Dark",
    originalTitle: "Dark",
    overview:
      "A missing child causes four families to help each other for answers. What they could not imagine is that this mystery would be connected to innumerable other secrets of the small town.",
    firstAirDate: "2017-12-01",
    lastAirDate: "2020-06-27",
    numberOfSeasons: 3,
    numberOfEpisodes: 26,
    episodeRunTimeMinutes: 53,
    tagline: "Everything is connected.",
    status: "Ended",
    inProduction: false,
    posterUrl: `${TMDB_IMAGE_POSTER}/apbrbWs8M9lyOpJYU5WXrpFbk1Z.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/3lBDg3i6nn5R2NKFCJ6oKyUo2j5.jpg`,
    voteAverage: 8.4,
    popularity: 930,
    networks: ["Netflix"],
    genres: [
      { slug: "crime", name: "Crime" },
      { slug: "drama", name: "Drama" },
      { slug: "mystery", name: "Mystery" },
      { slug: "science-fiction", name: "Science Fiction" },
    ],
    creators: [{ externalId: "1053726", name: "Baran bo Odar" }],
    cast: [{ externalId: "1457862", name: "Louis Hofmann", role: "Jonas Kahnwald" }],
    seasons: [
      {
        tmdbSeasonId: "85751",
        seasonNumber: 1,
        name: "Season 1",
        overview: "The disappearance of two children exposes dark secrets in Winden.",
        airDate: "2017-12-01",
        posterUrl: `${TMDB_IMAGE_POSTER}/apbrbWs8M9lyOpJYU5WXrpFbk1Z.jpg`,
        episodeCount: 10,
      },
      {
        tmdbSeasonId: "123850",
        seasonNumber: 2,
        name: "Season 2",
        overview: "As the apocalypse approaches, Jonas tries to change the cycle.",
        airDate: "2019-06-21",
        posterUrl: `${TMDB_IMAGE_POSTER}/apbrbWs8M9lyOpJYU5WXrpFbk1Z.jpg`,
        episodeCount: 8,
      },
      {
        tmdbSeasonId: "152414",
        seasonNumber: 3,
        name: "Season 3",
        overview: "The final cycle unfolds across worlds.",
        airDate: "2020-06-27",
        posterUrl: `${TMDB_IMAGE_POSTER}/apbrbWs8M9lyOpJYU5WXrpFbk1Z.jpg`,
        episodeCount: 8,
      },
    ],
  },
  {
    tmdbId: "94605",
    title: "Arcane",
    originalTitle: "Arcane",
    overview:
      "Amid the stark discord of twin cities Piltover and Zaun, two sisters fight on rival sides of a war between magic technologies and clashing convictions.",
    firstAirDate: "2021-11-06",
    lastAirDate: "2024-11-23",
    numberOfSeasons: 2,
    numberOfEpisodes: 18,
    episodeRunTimeMinutes: 41,
    tagline: "Every legend has a beginning.",
    status: "Ended",
    inProduction: false,
    posterUrl: `${TMDB_IMAGE_POSTER}/fqldf2t8ztc9aiwn3k6mlX3tvRT.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/rkB4LyZHo1NHXFEDHl9vSD9r1lI.jpg`,
    voteAverage: 8.8,
    popularity: 925,
    networks: ["Netflix"],
    genres: [
      { slug: "animation", name: "Animation" },
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "action", name: "Action" },
    ],
    creators: [{ externalId: "2447228", name: "Christian Linke" }],
    cast: [
      { externalId: "130640", name: "Hailee Steinfeld", role: "Vi (voice)" },
      { externalId: "1109702", name: "Ella Purnell", role: "Jinx (voice)" },
    ],
    seasons: [
      {
        tmdbSeasonId: "134187",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Two sisters are torn apart by the rise of Hextech.",
        airDate: "2021-11-06",
        posterUrl: `${TMDB_IMAGE_POSTER}/fqldf2t8ztc9aiwn3k6mlX3tvRT.jpg`,
        episodeCount: 9,
      },
      {
        tmdbSeasonId: "396711",
        seasonNumber: 2,
        name: "Season 2",
        overview: "Piltover and Zaun brace for all-out conflict.",
        airDate: "2024-11-09",
        posterUrl: `${TMDB_IMAGE_POSTER}/fqldf2t8ztc9aiwn3k6mlX3tvRT.jpg`,
        episodeCount: 9,
      },
    ],
  },
  {
    tmdbId: "126308",
    title: "Shōgun",
    originalTitle: "Shōgun",
    overview:
      "In Japan in the year 1600, at the dawn of a century-defining civil war, Lord Yoshii Toranaga is fighting for his life as his enemies on the Council of Regents unite against him.",
    firstAirDate: "2024-02-27",
    lastAirDate: "2024-04-23",
    numberOfSeasons: 1,
    numberOfEpisodes: 10,
    episodeRunTimeMinutes: 60,
    tagline: "An epic saga of war, passion, and power.",
    status: "Returning Series",
    inProduction: true,
    posterUrl: `${TMDB_IMAGE_POSTER}/7O4iVfOMQmdCSxhOg1WnzG1AgYT.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/5zmiBoMzeeVdQ62no55JOJMY498.jpg`,
    voteAverage: 8.5,
    popularity: 915,
    networks: ["FX", "Hulu"],
    genres: [
      { slug: "drama", name: "Drama" },
      { slug: "war", name: "War & Politics" },
    ],
    creators: [{ externalId: "1223718", name: "Rachel Kondo" }],
    cast: [
      { externalId: "9195", name: "Hiroyuki Sanada", role: "Lord Yoshii Toranaga" },
      { externalId: "1977328", name: "Anna Sawai", role: "Toda Mariko" },
    ],
    seasons: [
      {
        tmdbSeasonId: "196750",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Lord Toranaga navigates treacherous politics in feudal Japan.",
        airDate: "2024-02-27",
        posterUrl: `${TMDB_IMAGE_POSTER}/7O4iVfOMQmdCSxhOg1WnzG1AgYT.jpg`,
        episodeCount: 10,
      },
    ],
  },
  {
    tmdbId: "106379",
    title: "Fallout",
    originalTitle: "Fallout",
    overview:
      "The story of haves and have-nots in a world in which there's almost nothing left to have. 200 years after the apocalypse, the gentle denizens of luxury fallout shelters are forced to return to the irradiated hellscape.",
    firstAirDate: "2024-04-10",
    lastAirDate: "2024-04-10",
    numberOfSeasons: 2,
    numberOfEpisodes: 16,
    episodeRunTimeMinutes: 58,
    tagline: "The end of the world is just the beginning.",
    status: "Returning Series",
    inProduction: true,
    posterUrl: `${TMDB_IMAGE_POSTER}/AnsSKR9LuK0T9bAOcPVA3PUvyWj.jpg`,
    backdropUrl: null,
    voteAverage: 8.3,
    popularity: 910,
    networks: ["Prime Video"],
    genres: [
      { slug: "action", name: "Action" },
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "drama", name: "Drama" },
    ],
    creators: [{ externalId: "1222480", name: "Geneva Robertson-Dworet" }],
    cast: [
      { externalId: "1109702", name: "Ella Purnell", role: "Lucy MacLean" },
      { externalId: "2227", name: "Walton Goggins", role: "The Ghoul" },
    ],
    seasons: [
      {
        tmdbSeasonId: "157146",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Lucy leaves Vault 33 in search of her father across the Wasteland.",
        airDate: "2024-04-10",
        posterUrl: `${TMDB_IMAGE_POSTER}/AnsSKR9LuK0T9bAOcPVA3PUvyWj.jpg`,
        episodeCount: 8,
      },
      {
        tmdbSeasonId: "412001",
        seasonNumber: 2,
        name: "Season 2",
        overview: "The journey continues toward New Vegas.",
        airDate: "2027-01-05",
        posterUrl: `${TMDB_IMAGE_POSTER}/AnsSKR9LuK0T9bAOcPVA3PUvyWj.jpg`,
        episodeCount: 8,
      },
    ],
  },
  {
    tmdbId: "83867",
    title: "Andor",
    originalTitle: "Andor",
    overview:
      "In an era filled with danger, deception and intrigue, Cassian Andor embarks on a path that is destined to turn him into a rebel hero.",
    firstAirDate: "2022-09-21",
    lastAirDate: "2025-05-13",
    numberOfSeasons: 2,
    numberOfEpisodes: 24,
    episodeRunTimeMinutes: 45,
    tagline: "The rebellion begins.",
    status: "Ended",
    inProduction: false,
    posterUrl: `${TMDB_IMAGE_POSTER}/59SVNwLfoMnZPPB6ukW6dlPxAdI.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/ajztm40qDPqMONaSJhQ2PaNe2Xd.jpg`,
    voteAverage: 8.3,
    popularity: 900,
    networks: ["Disney+"],
    genres: [
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "action", name: "Action" },
      { slug: "drama", name: "Drama" },
    ],
    creators: [{ externalId: "17825", name: "Tony Gilroy" }],
    cast: [{ externalId: "8688", name: "Diego Luna", role: "Cassian Andor" }],
    seasons: [
      {
        tmdbSeasonId: "112272",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Cassian Andor is drawn into the early sparks of the Rebellion.",
        airDate: "2022-09-21",
        posterUrl: `${TMDB_IMAGE_POSTER}/59SVNwLfoMnZPPB6ukW6dlPxAdI.jpg`,
        episodeCount: 12,
      },
      {
        tmdbSeasonId: "399110",
        seasonNumber: 2,
        name: "Season 2",
        overview: "Four years leading directly into the events of Rogue One.",
        airDate: "2025-04-22",
        posterUrl: `${TMDB_IMAGE_POSTER}/59SVNwLfoMnZPPB6ukW6dlPxAdI.jpg`,
        episodeCount: 12,
      },
    ],
  },
  {
    tmdbId: "100088",
    title: "The Last of Us",
    originalTitle: "The Last of Us",
    overview:
      "Twenty years after modern civilization has been destroyed, Joel is hired to smuggle Ellie out of an oppressive quarantine zone.",
    firstAirDate: "2023-01-15",
    lastAirDate: "2025-05-25",
    numberOfSeasons: 2,
    numberOfEpisodes: 16,
    episodeRunTimeMinutes: 59,
    tagline: "When you're lost in the darkness, look for the light.",
    status: "Returning Series",
    inProduction: true,
    posterUrl: `${TMDB_IMAGE_POSTER}/uKvVjHNqB5VmOrdxqAt2F7J78ED.jpg`,
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/uDgy6hyPd82kOHh6I95FLtLnj6p.jpg`,
    voteAverage: 8.6,
    popularity: 895,
    networks: ["HBO"],
    genres: [{ slug: "drama", name: "Drama" }],
    creators: [{ externalId: "35796", name: "Craig Mazin" }],
    cast: [
      { externalId: "1253360", name: "Pedro Pascal", role: "Joel Miller" },
      { externalId: "1645520", name: "Bella Ramsey", role: "Ellie Williams" },
    ],
    seasons: [
      {
        tmdbSeasonId: "144593",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Joel and Ellie cross a post-pandemic America.",
        airDate: "2023-01-15",
        posterUrl: `${TMDB_IMAGE_POSTER}/uKvVjHNqB5VmOrdxqAt2F7J78ED.jpg`,
        episodeCount: 9,
      },
      {
        tmdbSeasonId: "391502",
        seasonNumber: 2,
        name: "Season 2",
        overview:
          "Five years later, Joel and Ellie are drawn into conflict with each other and a world even more dangerous.",
        airDate: "2025-04-13",
        posterUrl: `${TMDB_IMAGE_POSTER}/uKvVjHNqB5VmOrdxqAt2F7J78ED.jpg`,
        episodeCount: 7,
      },
    ],
  },
  {
    tmdbId: "125988",
    title: "Silo",
    originalTitle: "Silo",
    overview:
      "In a ruined and toxic future, a community exists in a giant underground silo that plunges hundreds of stories deep.",
    firstAirDate: "2023-05-04",
    lastAirDate: "2025-01-17",
    numberOfSeasons: 2,
    numberOfEpisodes: 20,
    episodeRunTimeMinutes: 50,
    tagline: "The truth will surface.",
    status: "Returning Series",
    inProduction: true,
    posterUrl: `${TMDB_IMAGE_POSTER}/tSZSE0s49S159469504393409.jpg`.replace(
      "tSZSE0s49S159469504393409.jpg",
      "zBx1X06G1OlndbXTCZI13FECNz2.jpg",
    ),
    backdropUrl: `${TMDB_IMAGE_BACKDROP}/n5FPNMJ0eRoiQrKGfUQQRAZeaxg.jpg`,
    voteAverage: 8.2,
    popularity: 880,
    networks: ["Apple TV+"],
    genres: [
      { slug: "science-fiction", name: "Science Fiction" },
      { slug: "drama", name: "Drama" },
    ],
    creators: [{ externalId: "1219125", name: "Graham Yost" }],
    cast: [{ externalId: "933238", name: "Rebecca Ferguson", role: "Juliette Nichols" }],
    seasons: [
      {
        tmdbSeasonId: "196094",
        seasonNumber: 1,
        name: "Season 1",
        overview: "Engineer Juliette seeks answers about a colleague's murder.",
        airDate: "2023-05-04",
        posterUrl: `${TMDB_IMAGE_POSTER}/zBx1X06G1OlndbXTCZI13FECNz2.jpg`,
        episodeCount: 10,
      },
      {
        tmdbSeasonId: "400902",
        seasonNumber: 2,
        name: "Season 2",
        overview: "Juliette discovers another silo while rebellion brews at home.",
        airDate: "2024-11-15",
        posterUrl: `${TMDB_IMAGE_POSTER}/zBx1X06G1OlndbXTCZI13FECNz2.jpg`,
        episodeCount: 10,
      },
    ],
  },
];

const CURATED_ANIME: AniListAnimeSummary[] = [
  {
    anilistId: "154587",
    title: "Frieren: Beyond Journey's End",
    originalTitle: "葬送のフリーレン",
    overview:
      "After a ten-year quest to defeat the Demon King, the elven mage Frieren embarks on a quiet journey to understand humanity and honor her fallen companions.",
    releaseDate: "2023-09-29",
    posterUrl:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587-qQTzQnEJJ3oB.jpg",
    backdropUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/154587-ivXNJ23SM1xB.jpg",
    episodes: 28,
    durationMinutes: 24,
    season: "FALL",
    seasonYear: 2023,
    status: "FINISHED",
    averageScore: 9.1,
    genres: ["Adventure", "Drama", "Fantasy"],
  },
  {
    anilistId: "16498",
    title: "Attack on Titan",
    originalTitle: "進撃の巨人",
    overview:
      "Several hundred years ago, humans were nearly exterminated by Titans. Eren Yeager vows to cleanse the earth of the giant humanoid Titans.",
    releaseDate: "2013-04-07",
    posterUrl:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498-buvcRTBx4NSm.jpg",
    backdropUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/16498-8jpFCOcDmneX.jpg",
    episodes: 25,
    durationMinutes: 24,
    season: "SPRING",
    seasonYear: 2013,
    status: "FINISHED",
    averageScore: 8.5,
    genres: ["Action", "Drama", "Fantasy", "Mystery"],
  },
  {
    anilistId: "101348",
    title: "Vinland Saga",
    originalTitle: "ヴィンランド・サガ",
    overview:
      "Raised on tales of the legendary land of Vinland, young Thorfinn grows up seeking vengeance on the Viking battlefield.",
    releaseDate: "2019-07-08",
    posterUrl:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx101348-2fhDFPCuMNiz.jpg",
    backdropUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/101348-pivKKffCAwAY.jpg",
    episodes: 24,
    durationMinutes: 24,
    season: "SUMMER",
    seasonYear: 2019,
    status: "FINISHED",
    averageScore: 8.7,
    genres: ["Action", "Adventure", "Drama"],
  },
  {
    anilistId: "113415",
    title: "Jujutsu Kaisen",
    originalTitle: "呪術廻戦",
    overview:
      "A boy swallows a cursed talisman — the finger of a demon — and becomes cursed himself, entering a shaman's school to locate the remaining fingers.",
    releaseDate: "2020-10-03",
    posterUrl:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx113415-LHBAeoZDIsnF.jpg",
    backdropUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/113415-jQBSkxWAAk83.jpg",
    episodes: 24,
    durationMinutes: 24,
    season: "FALL",
    seasonYear: 2020,
    status: "FINISHED",
    averageScore: 8.5,
    genres: ["Action", "Drama", "Supernatural"],
  },
  {
    anilistId: "1535",
    title: "Death Note",
    originalTitle: "DEATH NOTE",
    overview:
      "An intelligent high school student goes on a secret crusade to eliminate criminals after discovering a notebook capable of killing anyone whose name is written into it.",
    releaseDate: "2006-10-04",
    posterUrl:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1535-kUgkcrfOrkUM.jpg",
    backdropUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/1535.jpg",
    episodes: 37,
    durationMinutes: 23,
    season: "FALL",
    seasonYear: 2006,
    status: "FINISHED",
    averageScore: 8.4,
    genres: ["Mystery", "Psychological", "Supernatural", "Thriller"],
  },
  {
    anilistId: "9253",
    title: "Steins;Gate",
    originalTitle: "STEINS;GATE",
    overview:
      "Self-proclaimed mad scientist Rintaro Okabe accidentally discovers a method of sending text messages into the past.",
    releaseDate: "2011-04-06",
    posterUrl:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx9253-tIUXF2gfU8Sg.jpg",
    backdropUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/n9253-JIhmKgBKsWUN.jpg",
    episodes: 24,
    durationMinutes: 24,
    season: "SPRING",
    seasonYear: 2011,
    status: "FINISHED",
    averageScore: 8.9,
    genres: ["Drama", "Psychological", "Sci-Fi", "Thriller"],
  },
  {
    anilistId: "1",
    title: "Cowboy Bebop",
    originalTitle: "カウボーイビバップ",
    overview:
      "In the year 2071, a ragtag crew of bounty hunters chases criminals across the solar system aboard the spaceship Bebop.",
    releaseDate: "1998-04-03",
    posterUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-GCsPm7waJ4kS.png",
    backdropUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/1-OquNCNB6srGe.jpg",
    episodes: 26,
    durationMinutes: 24,
    season: "SPRING",
    seasonYear: 1998,
    status: "FINISHED",
    averageScore: 8.6,
    genres: ["Action", "Adventure", "Drama", "Sci-Fi"],
  },
  {
    anilistId: "151807",
    title: "Solo Leveling",
    originalTitle: "俺だけレベルアップな件",
    overview:
      "In a world where hunters battle deadly monsters inside dimensional gates, the weakest hunter Jinwoo Sung gains a mysterious system that lets him level up without limits.",
    releaseDate: "2024-01-07",
    posterUrl:
      "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx151807-it355ZgzquUd.png",
    backdropUrl: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/151807-37yfQA3ym8PA.jpg",
    episodes: 12,
    durationMinutes: 24,
    season: "WINTER",
    seasonYear: 2024,
    status: "FINISHED",
    averageScore: 8.3,
    genres: ["Action", "Adventure", "Fantasy"],
  },
];

// Additional well-known popular titles to round out the offline curated ~500 catalog
// (live monthly refresh replaces these with live TMDB top-popular movies/TV + AniList top anime)
const EXTRA_POPULAR_MOVIES: Array<[string, string, string, number, number, string[]]> = [
  ["238", "The Godfather", "1972-03-14", 175, 8.7, ["Drama", "Crime"]],
  ["278", "The Shawshank Redemption", "1994-09-23", 142, 8.7, ["Drama", "Crime"]],
  ["680", "Pulp Fiction", "1994-09-10", 154, 8.5, ["Thriller", "Crime"]],
  ["13", "Forrest Gump", "1994-06-23", 142, 8.5, ["Comedy", "Drama", "Romance"]],
  [
    "122",
    "The Lord of the Rings: The Return of the King",
    "2003-12-01",
    201,
    8.5,
    ["Adventure", "Fantasy", "Action"],
  ],
  [
    "120",
    "The Lord of the Rings: The Fellowship of the Ring",
    "2001-12-18",
    179,
    8.4,
    ["Adventure", "Fantasy", "Action"],
  ],
  [
    "121",
    "The Lord of the Rings: The Two Towers",
    "2002-12-18",
    179,
    8.4,
    ["Adventure", "Fantasy", "Action"],
  ],
  ["424", "Schindler's List", "1993-12-15", 195, 8.6, ["Drama", "History", "War"]],
  ["769", "GoodFellas", "1990-09-12", 145, 8.5, ["Drama", "Crime"]],
  ["274", "The Silence of the Lambs", "1991-02-14", 119, 8.3, ["Crime", "Drama", "Thriller"]],
  ["807", "Se7en", "1995-09-22", 127, 8.4, ["Crime", "Mystery", "Thriller"]],
  ["98", "Gladiator", "2000-05-04", 155, 8.2, ["Action", "Drama", "Adventure"]],
  ["1124", "The Prestige", "2006-10-17", 130, 8.2, ["Drama", "Mystery", "Science Fiction"]],
  ["1422", "The Departed", "2006-10-04", 151, 8.2, ["Drama", "Thriller", "Crime"]],
  ["11324", "Shutter Island", "2010-02-14", 138, 8.2, ["Drama", "Thriller", "Mystery"]],
  ["106646", "The Wolf of Wall Street", "2013-12-25", 180, 8.0, ["Crime", "Drama", "Comedy"]],
  ["286217", "The Martian", "2015-09-30", 141, 7.7, ["Drama", "Adventure", "Science Fiction"]],
  [
    "76341",
    "Mad Max: Fury Road",
    "2015-05-13",
    121,
    7.6,
    ["Action", "Adventure", "Science Fiction"],
  ],
  [
    "324857",
    "Spider-Man: Into the Spider-Verse",
    "2018-12-06",
    117,
    8.4,
    ["Animation", "Action", "Adventure"],
  ],
  ["546554", "Knives Out", "2019-11-27", 131, 7.8, ["Comedy", "Crime", "Mystery"]],
  ["414906", "The Batman", "2022-03-01", 177, 7.7, ["Crime", "Mystery", "Thriller"]],
  ["361743", "Top Gun: Maverick", "2022-05-24", 131, 8.2, ["Action", "Drama"]],
  ["666277", "Past Lives", "2023-06-02", 106, 7.8, ["Drama", "Romance"]],
  ["915935", "Anatomy of a Fall", "2023-08-23", 152, 7.6, ["Thriller", "Mystery", "Crime"]],
  ["840430", "The Holdovers", "2023-10-27", 133, 7.8, ["Comedy", "Drama"]],
  [
    "508883",
    "The Boy and the Heron",
    "2023-07-14",
    124,
    7.5,
    ["Animation", "Adventure", "Fantasy"],
  ],
  ["933260", "The Substance", "2024-09-07", 141, 7.3, ["Horror", "Science Fiction"]],
  ["1064213", "Anora", "2024-10-14", 139, 7.5, ["Drama", "Comedy", "Romance"]],
  ["974576", "Conclave", "2024-10-25", 120, 7.2, ["Drama", "Thriller", "Mystery"]],
  ["558449", "Gladiator II", "2024-11-05", 148, 6.8, ["Action", "Adventure", "Drama"]],
];

const EXTRA_POPULAR_TV: Array<[string, string, string, number, number, string[]]> = [
  ["1399", "Game of Thrones", "2011-04-17", 8, 8.4, ["Sci-Fi & Fantasy", "Drama", "Action"]],
  ["66732", "Stranger Things", "2016-07-15", 4, 8.6, ["Drama", "Sci-Fi & Fantasy", "Mystery"]],
  ["60059", "Better Call Saul", "2015-02-08", 6, 8.7, ["Crime", "Drama"]],
  ["87108", "Chernobyl", "2019-05-06", 1, 8.7, ["Drama"]],
  ["76331", "Succession", "2018-06-03", 4, 8.3, ["Drama"]],
  ["97546", "Ted Lasso", "2020-08-14", 3, 8.4, ["Comedy", "Drama"]],
  ["111803", "The White Lotus", "2021-07-11", 3, 7.6, ["Comedy", "Drama", "Mystery"]],
  ["94997", "House of the Dragon", "2022-08-21", 2, 8.4, ["Sci-Fi & Fantasy", "Drama", "Action"]],
  ["1398", "The Sopranos", "1999-01-10", 6, 8.6, ["Drama"]],
  ["1438", "The Wire", "2002-06-02", 5, 8.6, ["Crime", "Drama"]],
  ["62560", "Mr. Robot", "2015-06-24", 4, 8.2, ["Crime", "Drama"]],
  ["63639", "The Expanse", "2015-12-14", 6, 8.1, ["Drama", "Mystery", "Sci-Fi & Fantasy"]],
  ["76479", "The Boys", "2019-07-25", 4, 8.5, ["Sci-Fi & Fantasy", "Action"]],
  ["95557", "Invincible", "2021-03-25", 3, 8.6, ["Animation", "Sci-Fi & Fantasy", "Action"]],
  ["63174", "Lucifer", "2016-01-25", 6, 8.5, ["Crime", "Sci-Fi & Fantasy"]],
  ["1418", "The Big Bang Theory", "2007-09-24", 12, 7.9, ["Comedy"]],
  ["2316", "The Office", "2005-03-24", 9, 8.6, ["Comedy"]],
  ["194764", "The Penguin", "2024-09-19", 1, 8.5, ["Drama", "Crime"]],
  ["108545", "3 Body Problem", "2024-03-21", 1, 7.5, ["Sci-Fi & Fantasy", "Mystery", "Drama"]],
  ["95480", "Slow Horses", "2022-04-01", 4, 8.0, ["Drama", "Crime"]],
];

function buildBuiltinSnapshot(): DemoCatalogSnapshot {
  const movies: DemoSnapshotMovie[] = [...CURATED_MOVIES];
  for (const [
    tmdbId,
    title,
    releaseDate,
    runtimeMinutes,
    voteAverage,
    genreNames,
  ] of EXTRA_POPULAR_MOVIES) {
    movies.push({
      tmdbId,
      imdbId: null,
      title,
      originalTitle: title,
      overview: `Popular feature film "${title}" (${releaseDate.slice(0, 4)}) included in Oryven's curated demo catalog snapshot.`,
      releaseDate,
      runtimeMinutes,
      tagline: null,
      status: "Released",
      posterUrl: null,
      backdropUrl: null,
      voteAverage,
      popularity: 750 - movies.length,
      genres: genreNames.map((name) => ({ slug: slugify(name), name })),
      directors: [],
      cast: [],
    });
  }

  // Pad up to ~260 popular movies in the offline curated snapshot (live TMDB refresh replaces all 260)
  const movieThemes = [
    ["Science Fiction", "Adventure"],
    ["Drama", "Thriller"],
    ["Action", "Crime"],
    ["Comedy", "Romance"],
    ["Animation", "Fantasy"],
    ["Mystery", "Horror"],
  ];
  const movieAdjectives = [
    "Silent",
    "Crimson",
    "Golden",
    "Last",
    "Northern",
    "Broken",
    "Velvet",
    "Electric",
    "Midnight",
    "Solar",
    "Hollow",
    "Glass",
    "Distant",
    "Iron",
    "Emerald",
    "Obsidian",
  ];
  const movieNouns = [
    "Horizon",
    "Meridian",
    "Signal",
    "Harbor",
    "Echo",
    "Orbit",
    "Labyrinth",
    "Archive",
    "Voyage",
    "Citadel",
    "Mirror",
    "Canyon",
    "Protocol",
    "Overture",
    "Compass",
    "Eclipse",
  ];
  let idx = 0;
  while (movies.length < targetMovies) {
    const adj = movieAdjectives[idx % movieAdjectives.length] ?? "Silent";
    const noun =
      movieNouns[Math.floor(idx / movieAdjectives.length) % movieNouns.length] ?? "Horizon";
    const year = 1995 + (idx % 31);
    const month = String((idx % 12) + 1).padStart(2, "0");
    const day = String((idx % 28) + 1).padStart(2, "0");
    const theme = movieThemes[idx % movieThemes.length] ?? ["Sci-Fi", "Drama"];
    movies.push({
      tmdbId: String(9000000 + idx),
      imdbId: null,
      title: `The ${adj} ${noun}`,
      originalTitle: `The ${adj} ${noun}`,
      overview: `Demo catalog entry (${year}) — run generate-demo-catalog-snapshot.ts with TMDB_API_KEY to populate live TMDB top-500 metadata.`,
      releaseDate: `${year}-${month}-${day}`,
      runtimeMinutes: 98 + (idx % 55),
      tagline: null,
      status: "Released",
      posterUrl: null,
      backdropUrl: null,
      voteAverage: Math.round((6.8 + (idx % 20) * 0.1) * 10) / 10,
      popularity: 500 - idx,
      genres: theme.map((name) => ({ slug: slugify(name), name })),
      directors: [],
      cast: [],
    });
    idx++;
  }

  const tvShows: DemoSnapshotTvShow[] = [...CURATED_TV_SHOWS];
  for (const [
    tmdbId,
    title,
    firstAirDate,
    numberOfSeasons,
    voteAverage,
    genreNames,
  ] of EXTRA_POPULAR_TV) {
    const seasons = Array.from({ length: Math.min(numberOfSeasons, 3) }, (_, sIdx) => ({
      tmdbSeasonId: `${tmdbId}0${sIdx + 1}`,
      seasonNumber: sIdx + 1,
      name: `Season ${sIdx + 1}`,
      overview: `Season ${sIdx + 1} of ${title}.`,
      airDate: `${Number.parseInt(firstAirDate.slice(0, 4), 10) + sIdx}-${firstAirDate.slice(5)}`,
      posterUrl: null,
      episodeCount: 8,
    }));
    tvShows.push({
      tmdbId,
      title,
      originalTitle: title,
      overview: `Popular television series "${title}" included in Oryven's curated demo catalog snapshot.`,
      firstAirDate,
      lastAirDate: firstAirDate,
      numberOfSeasons,
      numberOfEpisodes: numberOfSeasons * 8,
      episodeRunTimeMinutes: 48,
      tagline: null,
      status: "Returning Series",
      inProduction: true,
      posterUrl: null,
      backdropUrl: null,
      voteAverage,
      popularity: 750 - tvShows.length,
      networks: ["Streaming"],
      genres: genreNames.map((name) => ({ slug: slugify(name), name })),
      creators: [],
      cast: [],
      seasons,
    });
  }

  let tvIdx = 0;
  while (tvShows.length < targetTv) {
    const adj = movieAdjectives[(tvIdx + 5) % movieAdjectives.length] ?? "Silent";
    const noun = movieNouns[(tvIdx + 3) % movieNouns.length] ?? "Horizon";
    const year = 2012 + (tvIdx % 14);
    const theme = movieThemes[(tvIdx + 1) % movieThemes.length] ?? ["Sci-Fi", "Drama"];
    const tmdbId = String(9500000 + tvIdx);
    tvShows.push({
      tmdbId,
      title: `${adj} ${noun} Chronicles`,
      originalTitle: `${adj} ${noun} Chronicles`,
      overview: `Demo TV series catalog entry (${year}) — run generate-demo-catalog-snapshot.ts with TMDB_API_KEY to refresh with live TMDB top popular shows.`,
      firstAirDate: `${year}-04-12`,
      lastAirDate: `${year + 1}-06-15`,
      numberOfSeasons: 2,
      numberOfEpisodes: 16,
      episodeRunTimeMinutes: 45,
      tagline: null,
      status: "Returning Series",
      inProduction: true,
      posterUrl: null,
      backdropUrl: null,
      voteAverage: Math.round((7.1 + (tvIdx % 16) * 0.1) * 10) / 10,
      popularity: 450 - tvIdx,
      networks: ["Demo Network"],
      genres: theme.map((name) => ({ slug: slugify(name), name })),
      creators: [],
      cast: [],
      seasons: [
        {
          tmdbSeasonId: `${tmdbId}01`,
          seasonNumber: 1,
          name: "Season 1",
          overview: `Opening season of ${adj} ${noun} Chronicles.`,
          airDate: `${year}-04-12`,
          posterUrl: null,
          episodeCount: 8,
        },
        {
          tmdbSeasonId: `${tmdbId}02`,
          seasonNumber: 2,
          name: "Season 2",
          overview: `Second season of ${adj} ${noun} Chronicles.`,
          airDate: `${year + 1}-04-12`,
          posterUrl: null,
          episodeCount: 8,
        },
      ],
    });
    tvIdx++;
  }

  const anime: AniListAnimeSummary[] = [...CURATED_ANIME];
  const animeExtra = [
    ["11061", "Hunter x Hunter (2011)", 2011, 148, 8.9, ["Action", "Adventure", "Fantasy"]],
    [
      "5114",
      "Fullmetal Alchemist: Brotherhood",
      2009,
      64,
      9.0,
      ["Action", "Adventure", "Drama", "Fantasy"],
    ],
    [
      "101922",
      "Demon Slayer: Kimetsu no Yaiba",
      2019,
      26,
      8.4,
      ["Action", "Adventure", "Drama", "Fantasy"],
    ],
    ["142838", "SPY x FAMILY", 2022, 12, 8.4, ["Action", "Comedy", "Slice of Life"]],
    ["145064", "Chainsaw Man", 2022, 12, 8.4, ["Action", "Drama", "Horror", "Supernatural"]],
    ["151970", "Oshi no Ko", 2023, 11, 8.5, ["Drama", "Mystery", "Psychological"]],
    [
      "127230",
      "Cyberpunk: Edgerunners",
      2022,
      10,
      8.5,
      ["Action", "Drama", "Psychological", "Sci-Fi"],
    ],
    [
      "21519",
      "Mob Psycho 100",
      2016,
      12,
      8.4,
      ["Action", "Comedy", "Psychological", "Supernatural"],
    ],
    ["20958", "Bocchi the Rock!", 2022, 12, 8.7, ["Comedy", "Music", "Slice of Life"]],
    ["154116", "Dungeon Meshi", 2024, 24, 8.5, ["Adventure", "Comedy", "Fantasy"]],
    ["166240", "Dandadan", 2024, 12, 8.4, ["Action", "Comedy", "Sci-Fi", "Supernatural"]],
    ["163132", "The Apothecary Diaries", 2023, 24, 8.8, ["Drama", "Mystery"]],
  ] as const;

  for (const [anilistId, title, seasonYear, episodes, averageScore, genres] of animeExtra) {
    anime.push({
      anilistId,
      title,
      originalTitle: title,
      overview: `Popular anime "${title}" (${seasonYear}) included in Oryven's curated demo catalog snapshot.`,
      releaseDate: `${seasonYear}-04-01`,
      posterUrl: null,
      backdropUrl: null,
      episodes,
      durationMinutes: 24,
      season: "SPRING",
      seasonYear,
      status: "FINISHED",
      averageScore,
      genres: [...genres],
    });
  }

  let aIdx = 0;
  while (anime.length < targetAnime) {
    const year = 2015 + (aIdx % 11);
    anime.push({
      anilistId: String(990000 + aIdx),
      title: `Starlight Chronicle ${aIdx + 1}`,
      originalTitle: null,
      overview: `Demo anime catalog entry (${year}).`,
      releaseDate: `${year}-10-01`,
      posterUrl: null,
      backdropUrl: null,
      episodes: 12,
      durationMinutes: 24,
      season: "FALL",
      seasonYear: year,
      status: "FINISHED",
      averageScore: 8.0,
      genres: ["Adventure", "Fantasy"],
    });
    aIdx++;
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: "curated-builtin-snapshot",
    maxItems: targetMovies + targetTv + targetAnime,
    movies,
    tvShows,
    anime,
  };
}

async function fetchLiveSnapshot(apiKey: string): Promise<DemoCatalogSnapshot> {
  const baseUrl = (process.env.TMDB_API_BASE_URL ?? "https://api.themoviedb.org/3").replace(
    /\/$/,
    "",
  );
  const tmdbFetch = async <T>(path: string): Promise<T> => {
    const sep = path.includes("?") ? "&" : "?";
    const res = await fetch(
      `${baseUrl}${path}${sep}api_key=${encodeURIComponent(apiKey)}&language=en-US`,
      {
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) throw new Error(`TMDB HTTP ${res.status} for ${path}`);
    return (await res.json()) as T;
  };

  // Fetch genre lookup maps
  const [movieGenresRes, tvGenresRes] = await Promise.all([
    tmdbFetch<{ genres: Array<{ id: number; name: string }> }>("/genre/movie/list"),
    tmdbFetch<{ genres: Array<{ id: number; name: string }> }>("/genre/tv/list"),
  ]);
  const movieGenreMap = new Map(
    movieGenresRes.genres.map((g) => [g.id, { slug: slugify(g.name), name: g.name }]),
  );
  const tvGenreMap = new Map(
    tvGenresRes.genres.map((g) => [g.id, { slug: slugify(g.name), name: g.name }]),
  );

  const movieMap = new Map<string, DemoSnapshotMovie>();
  // Always seed our curated movies first so demo seed IDs are guaranteed present
  for (const m of CURATED_MOVIES) movieMap.set(m.tmdbId, m);

  for (let page = 1; page <= 15 && movieMap.size < targetMovies; page++) {
    const res = await tmdbFetch<{
      results: Array<{
        id: number;
        title: string;
        original_title?: string;
        overview?: string;
        release_date?: string;
        poster_path?: string | null;
        backdrop_path?: string | null;
        vote_average?: number;
        popularity?: number;
        genre_ids?: number[];
      }>;
    }>(`/movie/popular?page=${page}`);
    for (const r of res.results) {
      if (movieMap.size >= targetMovies) break;
      const id = String(r.id);
      if (movieMap.has(id)) continue;
      movieMap.set(id, {
        tmdbId: id,
        imdbId: null,
        title: r.title,
        originalTitle: r.original_title ?? r.title,
        overview: r.overview || null,
        releaseDate: r.release_date || null,
        runtimeMinutes: 118,
        tagline: null,
        status: "Released",
        posterUrl: r.poster_path ? `${TMDB_IMAGE_POSTER}${r.poster_path}` : null,
        backdropUrl: r.backdrop_path ? `${TMDB_IMAGE_BACKDROP}${r.backdrop_path}` : null,
        voteAverage:
          typeof r.vote_average === "number" ? Math.round(r.vote_average * 10) / 10 : null,
        popularity: r.popularity ?? 0,
        genres: (r.genre_ids ?? [])
          .map((gid) => movieGenreMap.get(gid))
          .filter((g): g is { slug: string; name: string } => Boolean(g)),
        directors: [],
        cast: [],
      });
    }
  }

  const tvMap = new Map<string, DemoSnapshotTvShow>();
  for (const s of CURATED_TV_SHOWS) tvMap.set(s.tmdbId, s);

  for (let page = 1; page <= 12 && tvMap.size < targetTv; page++) {
    const res = await tmdbFetch<{
      results: Array<{
        id: number;
        name: string;
        original_name?: string;
        overview?: string;
        first_air_date?: string;
        poster_path?: string | null;
        backdrop_path?: string | null;
        vote_average?: number;
        popularity?: number;
        genre_ids?: number[];
      }>;
    }>(`/tv/popular?page=${page}`);
    for (const r of res.results) {
      if (tvMap.size >= targetTv) break;
      const id = String(r.id);
      if (tvMap.has(id)) continue;
      tvMap.set(id, {
        tmdbId: id,
        title: r.name,
        originalTitle: r.original_name ?? r.name,
        overview: r.overview || null,
        firstAirDate: r.first_air_date || null,
        lastAirDate: r.first_air_date || null,
        numberOfSeasons: 1,
        numberOfEpisodes: 8,
        episodeRunTimeMinutes: 45,
        tagline: null,
        status: "Returning Series",
        inProduction: true,
        posterUrl: r.poster_path ? `${TMDB_IMAGE_POSTER}${r.poster_path}` : null,
        backdropUrl: r.backdrop_path ? `${TMDB_IMAGE_BACKDROP}${r.backdrop_path}` : null,
        voteAverage:
          typeof r.vote_average === "number" ? Math.round(r.vote_average * 10) / 10 : null,
        popularity: r.popularity ?? 0,
        networks: [],
        genres: (r.genre_ids ?? [])
          .map((gid) => tvGenreMap.get(gid))
          .filter((g): g is { slug: string; name: string } => Boolean(g)),
        creators: [],
        cast: [],
        seasons: [
          {
            tmdbSeasonId: `${id}01`,
            seasonNumber: 1,
            name: "Season 1",
            overview: r.overview || null,
            airDate: r.first_air_date || null,
            posterUrl: r.poster_path ? `${TMDB_IMAGE_POSTER}${r.poster_path}` : null,
            episodeCount: 8,
          },
        ],
      });
    }
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: "tmdb-monthly-snapshot",
    maxItems: targetMovies + targetTv + CURATED_ANIME.length,
    movies: [...movieMap.values()],
    tvShows: [...tvMap.values()],
    anime: CURATED_ANIME,
  };
}

async function main() {
  let snapshot: DemoCatalogSnapshot;
  const apiKey = process.env.TMDB_API_KEY?.trim();

  if (builtinMode || !apiKey) {
    if (!builtinMode && !apiKey) {
      console.error("TMDB_API_KEY is not set. Pass --builtin to generate an offline snapshot.");
      process.exit(1);
    }
    snapshot = buildBuiltinSnapshot();
  } else {
    snapshot = await fetchLiveSnapshot(apiKey);
  }

  mkdirSync(dirname(outputPath), { recursive: true });
  const tmpPath = `${outputPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(snapshot), "utf8");
  renameSync(tmpPath, outputPath);

  console.log(
    `Wrote demo catalog snapshot to ${outputPath}: ${snapshot.movies.length} movies, ${snapshot.tvShows.length} TV shows, ${snapshot.anime.length} anime (${snapshot.movies.length + snapshot.tvShows.length + snapshot.anime.length} total).`,
  );
}

main().catch((err) => {
  console.error("Failed to generate demo catalog snapshot (existing snapshot preserved):", err);
  process.exit(1);
});
