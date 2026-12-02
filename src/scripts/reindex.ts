import "dotenv/config";
import { errors } from "@elastic/elasticsearch";
import { prisma } from "../database";
import { elasticsearch } from "../elastic";
import { ES_BAND_INDEX } from "../band/const";
import { bandIndexMapping } from "../band/indexMapping";
import { ES_ARTIST_INDEX } from "../artist/const";
import { indexMapping as artistIndexMapping } from "../artist/indexMapping";
import { ES_ALBUM_INDEX } from "../album/const";
import { albumIndexMapping } from "../album/indexMapping";
import { ES_SONG_INDEX } from "../song/const";
import { songIndexMapping } from "../song/indexMapping";

type Document = { id: string; fields: Record<string, unknown> };
type Mapping = typeof bandIndexMapping.mappings | typeof artistIndexMapping.mappings |
  typeof albumIndexMapping.mappings | typeof songIndexMapping.mappings;

function isAlreadyExists(error: unknown): boolean {
  if (!(error instanceof errors.ResponseError)) return false;
  const body: unknown = error.body;
  if (typeof body !== "object" || body === null || !("error" in body)) return false;
  const detail: unknown = body.error;
  return typeof detail === "object" && detail !== null &&
    "type" in detail && detail.type === "resource_already_exists_exception";
}

async function ensureIndex(index: string, mappings: Mapping): Promise<void> {
  try {
    await elasticsearch.indices.create({ index, mappings });
  } catch (error) {
    if (!isAlreadyExists(error)) throw error;
    await elasticsearch.indices.putMapping({ index, ...mappings });
  }
}

async function writeDocuments(index: string, documents: Document[]): Promise<void> {
  for (let offset = 0; offset < documents.length; offset += 500) {
    const operations = documents.slice(offset, offset + 500).flatMap(({ id, fields }) => [
      { update: { _index: index, _id: id } },
      { doc: fields, doc_as_upsert: true },
    ]);
    const response = await elasticsearch.bulk({ operations });
    if (response.errors) {
      const failures = response.items.filter((item) => item.update?.error);
      throw new Error(`Failed to index documents in ${index}: ${JSON.stringify(failures)}`);
    }
  }
  await elasticsearch.indices.refresh({ index });
  console.log(`Indexed ${documents.length} SQLite records in ${index}`);
}

async function main(): Promise<void> {
  const indexNames = [ES_BAND_INDEX, ES_ARTIST_INDEX, ES_ALBUM_INDEX, ES_SONG_INDEX];
  if (new Set(indexNames).size !== indexNames.length || indexNames.some((name) => !name)) {
    throw new Error("The four Elasticsearch index names must be nonempty and distinct");
  }

  const [bands, artists, albums, songs] = await Promise.all([
    prisma.band.findMany(),
    prisma.artist.findMany(),
    prisma.album.findMany({ include: { band: true } }),
    prisma.song.findMany({
      include: {
        albumSongs: { include: { album: { include: { band: true } } } },
      },
    }),
  ]);
  for (const [kind, records] of [
    ["band", bands],
    ["artist", artists],
    ["song", songs],
  ] as const) {
    const missingIds = records.filter((record) => !record.es_id.trim());
    if (missingIds.length) {
      throw new Error(`${missingIds.length} ${kind} records have an empty es_id; populate them before indexing`);
    }
  }
  const duplicateBands = bands.filter(
    (band, index) => bands.findIndex((other) => other.es_id === band.es_id) !== index
  );
  if (duplicateBands.length) {
    throw new Error("Band es_id values must be unique before indexing");
  }

  let songsWithoutBand = 0;
  const songDocuments: Document[] = songs.map((song) => {
    const linkedBands = new Map(
      song.albumSongs.map(({ album }) => [album.band.Id, album.band.name])
    );
    if (linkedBands.size > 1) {
      throw new Error(`Song ${song.Id} is linked to albums by multiple bands`);
    }
    const bandName = linkedBands.values().next().value;
    if (bandName === undefined) songsWithoutBand++;
    return {
      id: `sqlite-song-${song.Id}`,
      fields: {
        es_id: song.es_id,
        sqlite_id: song.Id,
        name: song.title,
        band_name: bandName ?? "",
        year: song.year,
      },
    };
  });
  const indexes: { index: string; mappings: Mapping; documents: Document[] }[] = [
    {
      index: ES_BAND_INDEX,
      mappings: bandIndexMapping.mappings,
      documents: bands.map((band) => ({
        id: band.es_id,
        fields: { id: band.es_id, name: band.name },
      })),
    },
    {
      index: ES_ARTIST_INDEX,
      mappings: artistIndexMapping.mappings,
      documents: artists.map((artist) => ({
        id: `sqlite-artist-${artist.Id}`,
        fields: { es_id: artist.es_id, sqlite_id: artist.Id, name: artist.name },
      })),
    },
    {
      index: ES_ALBUM_INDEX,
      mappings: albumIndexMapping.mappings,
      documents: albums.map((album) => {
        const id = `sqlite-album-${album.Id}`;
        return {
          id,
          fields: {
            es_id: id,
            name: album.title,
            band: album.band.name,
            year: album.year,
            length_minutes: album.lengthMinutes,
          },
        };
      }),
    },
    { index: ES_SONG_INDEX, mappings: songIndexMapping.mappings, documents: songDocuments },
  ];

  for (const { index, mappings } of indexes) {
    await ensureIndex(index, mappings);
  }
  for (const { index, documents } of indexes) {
    await writeDocuments(index, documents);
  }
  if (songsWithoutBand) {
    console.warn(`${songsWithoutBand} songs have no album/band association; their band_name is empty`);
  }
}

main()
  .catch((error: unknown) => {
    console.error("Elasticsearch initialization failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await elasticsearch.close();
  });
