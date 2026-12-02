const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const Database = require("better-sqlite3");

const root = path.resolve(__dirname, "..");
const baseEnv = {
  ...process.env,
  JWT_SECRET: "",
  ELASTICSEARCH_USERNAME: "",
  ELASTICSEARCH_PASSWORD: "",
};

function run(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });
}

test("compiled Prisma client loads as CommonJS", () => {
  const result = spawnSync(process.execPath, ["-e", 'require("./dist/generated/prisma/client.js")'], {
    cwd: root, env: baseEnv, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("startup rejects missing JWT secret and partial Elasticsearch credentials", () => {
  const missing = spawnSync(process.execPath, ["dist/index.js"], {
    cwd: root, env: baseEnv, encoding: "utf8",
  });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /JWT_SECRET must be a random secret/);
  const preparedCheck = spawnSync(process.execPath, ["dist/scripts/check-config.js"], {
    cwd: root, env: baseEnv, encoding: "utf8",
  });
  assert.notEqual(preparedCheck.status, 0);
  assert.match(preparedCheck.stderr, /JWT_SECRET must be a random secret/);

  for (const secret of ["a".repeat(31), "replace-with-a-random-secret-at-least-32-bytes-long"]) {
    const invalid = spawnSync(process.execPath, ["dist/index.js"], {
      cwd: root, env: { ...baseEnv, JWT_SECRET: secret }, encoding: "utf8",
    });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /JWT_SECRET must be a random secret/);
  }

  const partial = spawnSync(process.execPath, ["dist/index.js"], {
    cwd: root,
    env: { ...baseEnv, ELASTICSEARCH_USERNAME: "user" },
    encoding: "utf8",
  });
  assert.notEqual(partial.status, 0);
  assert.match(partial.stderr, /must be set together/);
});

test("fresh SQLite migrations and repeatable four-index initialization", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "music-setup-"));
  const database = path.join(directory, "test.db");
  t.after(() => {
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      if (fs.existsSync(database + suffix)) fs.unlinkSync(database + suffix);
    }
    fs.rmdirSync(directory);
  });
  const env = {
    ...baseEnv,
    DATABASE_URL: `file:${database.replaceAll("\\", "/")}`,
    ES_BAND_INDEX: "test_bands",
    ES_ARTIST_INDEX: "test_artists",
    ES_ALBUM_INDEX: "test_albums",
    ES_SONG_INDEX: "test_songs",
  };
  const migration = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    cwd: root, env, encoding: "utf8",
  });
  assert.equal(migration.status, 0, migration.stderr);
  const db = new Database(database, { readonly: true });
  const counts = Object.fromEntries(["Band", "Artist", "Album", "Song"].map((table) =>
    [table, db.prepare(`SELECT count(*) AS count FROM "${table}"`).get().count]
  ));
  assert.ok(db.prepare("SELECT count(*) AS count FROM _prisma_migrations WHERE finished_at IS NOT NULL").get().count >= 114);
  db.close();

  const indexes = new Map();
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const url = new URL(req.url, "http://localhost");
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json", "x-elastic-product": "Elasticsearch" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "PUT" && parts.length === 1) {
      if (indexes.has(parts[0])) {
        return send(400, { error: { type: "resource_already_exists_exception", reason: "exists" }, status: 400 });
      }
      indexes.set(parts[0], { mapping: JSON.parse(raw).mappings, documents: new Map() });
      return send(200, { acknowledged: true });
    }
    if (req.method === "PUT" && parts[1] === "_mapping") {
      indexes.get(parts[0]).mapping = JSON.parse(raw);
      return send(200, { acknowledged: true });
    }
    if (parts[0] === "_bulk") {
      const lines = raw.trim().split("\n").map(JSON.parse);
      const items = [];
      for (let i = 0; i < lines.length; i += 2) {
        const { _index, _id } = lines[i].update;
        const docs = indexes.get(_index).documents;
        docs.set(_id, { ...docs.get(_id), ...lines[i + 1].doc });
        items.push({ update: { _index, _id, status: 200 } });
      }
      return send(200, { errors: false, items });
    }
    if (parts[1] === "_refresh") return send(200, { _shards: { successful: 1 } });
    if (parts[1] === "_search") {
      const { query, size = 10 } = JSON.parse(raw);
      function matches(id, doc, condition) {
        if (condition.ids) return condition.ids.values.includes(id);
        if (condition.term) return Object.entries(condition.term).every(([key, value]) => doc[key] === value);
        if (condition.bool) {
          return (!condition.bool.should || condition.bool.should.some((part) => matches(id, doc, part))) &&
            (!condition.bool.filter || condition.bool.filter.every((part) => matches(id, doc, part)));
        }
        if (condition.wildcard) {
          const [key, value] = Object.entries(condition.wildcard)[0];
          return String(doc[key.split(".")[0]] || "").toLowerCase()
            .includes(value.value.replaceAll("*", "").replaceAll("\\", "").toLowerCase());
        }
        for (const kind of ["match_phrase", "match_phrase_prefix"]) {
          if (condition[kind]) {
            const [key, value] = Object.entries(condition[kind])[0];
            const text = typeof value === "string" ? value : value.query;
            return String(doc[key] || "").toLowerCase().includes(text.toLowerCase());
          }
        }
        return false;
      }
      const hits = [...indexes.get(parts[0]).documents]
        .filter(([id, doc]) => matches(id, doc, query))
        .slice(0, size).map(([id, doc]) => ({ _id: id, _source: doc }));
      return send(200, { hits: { total: { value: hits.length, relation: "eq" }, hits } });
    }
    return send(404, { error: { type: "unknown_request", reason: `${req.method} ${url.pathname}` }, status: 404 });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  env.ELASTICSEARCH_NODE = `http://127.0.0.1:${server.address().port}`;

  const first = await run(["dist/scripts/reindex.js"], env);
  assert.equal(first.code, 0, first.output);
  for (const [index, table] of [
    ["test_bands", "Band"], ["test_artists", "Artist"],
    ["test_albums", "Album"], ["test_songs", "Song"],
  ]) {
    assert.equal(indexes.get(index).documents.size, counts[table]);
    assert.equal(indexes.get(index).mapping.properties.name.fields.keyword.type, "keyword");
  }
  assert.equal(indexes.get("test_bands").documents.get("band-yes").name, "Yes");
  const artists = [...indexes.get("test_artists").documents.values()]
    .filter((artist) => artist.es_id === "artists-roger-taylor");
  assert.equal(artists.length, 2);
  assert.notEqual(artists[0].sqlite_id, artists[1].sqlite_id);
  const songs = [...indexes.get("test_songs").documents.values()]
    .filter((song) => song.es_id === "songs-one");
  assert.equal(songs.length, 2);
  assert.notEqual(songs[0].sqlite_id, songs[1].sqlite_id);
  const album = [...indexes.get("test_albums").documents.entries()].find(([, doc]) => doc.name === "Fragile");
  assert.equal(album[0], album[1].es_id);
  indexes.get("test_bands").documents.get("band-yes").extra = "preserved";

  const second = await run(["dist/scripts/reindex.js"], env);
  assert.equal(second.code, 0, second.output);
  assert.equal(indexes.get("test_bands").documents.size, counts.Band);
  assert.equal(indexes.get("test_bands").documents.get("band-yes").extra, "preserved");

  const resolverScript = `
    const assert = require("node:assert/strict");
    const { bandResolvers } = require("./dist/band/resolvers");
    const { artistResolvers } = require("./dist/artist/resolvers");
    const { albumResolvers } = require("./dist/album/resolvers");
    const { songResolvers } = require("./dist/song/resolvers");
    const { prisma } = require("./dist/database");
    const { elasticsearch } = require("./dist/elastic");
    (async () => {
      const bands = await bandResolvers.Query.getBand(null, { name: "Yes" });
      assert.ok(bands.some((band) => band.id === "band-yes"));
      assert.equal((await bandResolvers.Query.getAllAboutBand(null, { id: "band-yes" })).database.name, "Yes");
      const artists = (await artistResolvers.Query.getArtist(null, { name: "Roger Taylor" }))
        .filter((artist) => artist.es_id === "artists-roger-taylor");
      assert.equal(artists.length, 2);
      assert.equal(new Set(artists.map((artist) => artist.band_name)).size, 2);
      const songs = (await songResolvers.Query.getSong(null, { name: "One" }))
        .filter((song) => song.es_id === "songs-one");
      assert.equal(songs.length, 2);
      assert.equal(new Set(songs.map((song) => song.database_id)).size, 2);
      for (const song of songs) {
        const detail = await songResolvers.Query.getAllAboutSong(null, { id: song.database_id });
        assert.equal(detail.elasticsearch.sqlite_id, song.database_id);
      }
      const albums = await albumResolvers.Query.getAlbum(null, { name: "Fragile" });
      const album = albums.find((item) => item.name === "Fragile");
      assert.ok(album);
      assert.ok((await albumResolvers.Query.getAllAboutAlbum(null, { id: album.es_id })).database);
    })().catch((error) => { console.error(error); process.exitCode = 1; })
      .finally(async () => { await prisma.$disconnect(); await elasticsearch.close(); });
  `;
  const resolvers = await run(["-e", resolverScript], env);
  assert.equal(resolvers.code, 0, resolvers.output);

  const writable = new Database(database);
  writable.prepare("INSERT INTO User (name, password, role) VALUES (?, ?, ?)").run("test-admin", "test-hash", "User");
  const userId = writable.prepare("SELECT Id FROM User WHERE name = ?").get("test-admin").Id;
  const promote = await run(["dist/scripts/promote-admin.js", String(userId)], env);
  assert.equal(promote.code, 0, promote.output);
  assert.equal(writable.prepare("SELECT role FROM User WHERE Id = ?").get(userId).role, "Admin");
  writable.pragma("foreign_keys = OFF");
  for (const table of ["Band", "Artist", "Album", "Song"]) writable.prepare(`DELETE FROM "${table}"`).run();
  writable.close();
  const emptyEnv = {
    ...env, ES_BAND_INDEX: "empty_bands", ES_ARTIST_INDEX: "empty_artists",
    ES_ALBUM_INDEX: "empty_albums", ES_SONG_INDEX: "empty_songs",
  };
  const empty = await run(["dist/scripts/reindex.js"], emptyEnv);
  assert.equal(empty.code, 0, empty.output);
  for (const name of ["empty_bands", "empty_artists", "empty_albums", "empty_songs"]) {
    assert.equal(indexes.get(name).documents.size, 0);
  }
});
