# Music DiscOver Server

A TypeScript GraphQL API for discovering music. The server combines Elasticsearch search data with relational data stored in SQLite through Prisma.

## Stack

- Node.js and TypeScript
- Express 5
- Apollo Server 5
- GraphQL
- Prisma 7
- SQLite
- Elasticsearch

## Development

Use Node.js 24 and install dependencies:

```sh
npm install
```

Create a local environment file:

```sh
cp .env.example .env
```

Set a unique `JWT_SECRET` in `.env` before starting the server. Generate one with
`node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
Do not share or commit it. Changing it invalidates existing tokens. Rotate any
credentials that have been exposed, including Elasticsearch and Google keys.

Start Elasticsearch locally, then initialize the database and search indexes:

```sh
npx prisma migrate deploy
npm run build
npm run search:reindex
npm run dev
```

The GraphQL endpoint is available at `http://localhost:4000/graphql` by default.

Useful commands:

```sh
npm run dev
npm run build
npm start
```

`npm start` runs the compiled server from `dist/`. Build it first with `npm run build`.
Alternatively, after building, `npm run start:prepared` validates configuration,
applies migrations, and initializes search before starting the compiled server.
Each step must succeed before the next one runs.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP server port |
| `DATABASE_URL` | `file:./dev.db` | SQLite URL used by both Prisma migrations and the API |
| `JWT_SECRET` | none | Required unique secret of at least 32 UTF-8 bytes; validated at API startup |
| `ELASTICSEARCH_NODE` | `http://localhost:9200` | Elasticsearch endpoint; use `http://elasticsearch:9200` for a Compose service named `elasticsearch` |
| `ELASTICSEARCH_USERNAME` | none | Elasticsearch basic-auth username; set together with password or leave both empty |
| `ELASTICSEARCH_PASSWORD` | none | Elasticsearch basic-auth password; set together with username or leave both empty |
| `ES_BAND_INDEX` | `music_data_bands` | Elasticsearch band index |
| `ES_ARTIST_INDEX` | `music_data_artists` | Elasticsearch artist index |
| `ES_ALBUM_INDEX` | `music_data_albums` | Elasticsearch album index |
| `ES_SONG_INDEX` | `music_data_songs` | Elasticsearch song index |
| `GOOGLE_API_KEY` | none | Optional; currently unused |

An environment variable supplied by the process takes precedence over `.env`.
Use an Elasticsearch version compatible with the installed client.

## Database

Prisma manages the SQLite schema and migrations.

Apply migrations and seed the database as provided by the migration files:

```sh
npx prisma migrate deploy
```

Prisma Client generation is also run after `npm install`:

```sh
npx prisma generate
```

The generated Prisma Client is written to `src/generated/prisma/`. Do not edit it manually.

## Container image

Build the API image with `docker build -t music-discover-api .`. The image
uses `DATABASE_URL=file:/data/dev.db` for migrations and the API. Mount
persistent writable storage at `/data`; for a bind mount, ensure the container's
`node` user can write to it.

Provide `JWT_SECRET` and `ELASTICSEARCH_NODE` at runtime, along with any
Elasticsearch credentials and index overrides. Container `localhost` refers to
the API container, not the host or a separate Elasticsearch container. When
using an Elasticsearch service named `elasticsearch` on the same Docker
network, set `ELASTICSEARCH_NODE=http://elasticsearch:9200`. Start Elasticsearch
and wait for it to be ready before starting the API.

The image starts via `npm run start:prepared`: configuration validation,
migrations and Elasticsearch indexing must succeed before the server listens.
Prisma CLI and migration files are retained in the runtime image.

## Docker Compose

### Prerequisites

- Install [Git](https://git-scm.com/install/) to clone the repository.
- Install Docker with the `docker compose` plugin (Compose v2 or a compatible
  newer release). The Docker engine must be running and able to run Linux
  containers. You do not need to install Node.js, SQLite, Elasticsearch, or
  Kibana on the host for the Compose setup.
- Allow enough free disk space, CPU, and memory for the image downloads, build,
  Elasticsearch, Kibana, and the API. Elasticsearch's JVM heap is configured
  at 512 MB; the complete stack needs additional memory. Docker Desktop's
  system requirements are a starting point, not a guarantee of capacity for
  this stack. If containers run out of memory, increase Docker's available
  resources or free host memory.
- Internet access is needed to clone the repository, download images, and
  install dependencies during the build. Host ports 4000, 9200, and 5601 must
  be available unless overridden below.

**Windows:** Enable hardware virtualization in BIOS/UEFI if necessary, then
install [WSL 2](https://learn.microsoft.com/en-us/windows/wsl/install) and
[Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/).
For WSL installation, run `wsl --install` in an administrator PowerShell and
restart when prompted; complete the Linux distribution setup if prompted.
Start Docker Desktop, choose the WSL 2 backend, and wait for the engine to
start. Use Linux containers. Docker commands work in Windows PowerShell without
enabling integration for a particular WSL distribution. To run Docker commands
inside Ubuntu or another WSL distribution, enable it under Docker Desktop's
**Settings > Resources > WSL Integration**. See the
[Docker WSL guide](https://docs.docker.com/desktop/features/wsl/) for details.

**macOS:** Install and start [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/)
using the installer for your Mac's processor.

**Linux:** Install and start [Docker Engine](https://docs.docker.com/engine/install/)
and the [Compose plugin](https://docs.docker.com/compose/install/linux/), or
use Docker Desktop for Linux. Follow Docker's instructions for your distribution
and daemon permissions. Elasticsearch may require host settings such as
`vm.max_map_count`; consult the
[Elasticsearch Docker documentation](https://www.elastic.co/docs/deploy-manage/deploy/self-managed/install-elasticsearch-docker-prod)
if it reports a bootstrap check failure.

Check that the engine is reachable and Compose is installed:

```sh
docker info
docker compose version
```

`docker info` should show server details without an error. On Windows or macOS,
an open Docker Desktop window does not necessarily mean its engine has finished
starting.

### Clone and configure

Run these commands in Windows PowerShell or a macOS/Linux terminal:

```sh
git clone https://github.com/sagi292929/WebServerMusicDiscOver.git
cd WebServerMusicDiscOver
```

Copy `.env.example` to `.env` if `.env` does not already exist. In Windows
PowerShell:

```powershell
Copy-Item .env.example .env
```

On macOS/Linux:

```sh
cp .env.example .env
```

Generate a unique secret without installing Node.js on the host:

```sh
docker run --rm --entrypoint node node:24-slim -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Edit `.env` in a text editor and set `JWT_SECRET` to the generated value. It
must be at least 32 UTF-8 bytes. Keep it private and do not commit `.env`;
changing it invalidates existing tokens. The remaining example settings can be
left at their defaults for this stack. Process environment variables take
precedence over values in `.env`.

### Start and verify

From the repository directory, run:

```sh
docker compose up --build -d
docker compose ps -a
docker compose logs --tail 100 api
```

The first run downloads images and builds the API, which can take several
minutes. Compose waits for Elasticsearch to be healthy before starting the API;
the API validates configuration, applies migrations, and indexes SQLite data
before it listens. `Started` or `Up` alone does not mean the API is ready:
check its logs for `Server ready`. Kibana can take additional time to start.

The API is available at `http://localhost:4000/graphql`, Elasticsearch at
`http://localhost:9200`, and Kibana at `http://localhost:5601` by default.
To check GraphQL, run this in Windows PowerShell:

```powershell
Invoke-RestMethod -Uri http://localhost:4000/graphql -Method Post -ContentType 'application/json' -Body '{"query":"{ __typename }"}'
```

Or, on macOS/Linux:

```sh
curl -sS -X POST http://localhost:4000/graphql -H 'Content-Type: application/json' -d '{"query":"{ __typename }"}'
```

The response should contain `data.__typename` with the value `Query`.
Set `API_HOST_PORT`, `ELASTICSEARCH_HOST_PORT`, or `KIBANA_HOST_PORT` in `.env`
to change the corresponding host port without changing the container port; use
the chosen API port in the URL and verification command. Re-run
`docker compose up -d` after changing Compose settings. All published ports
bind to the local machine only.

Compose runs Elasticsearch and Kibana 9.5.1 to match the 9.x Elasticsearch
client. Elasticsearch security is disabled in this stack, and the API connects
without credentials. This is **for local development only**; do not expose this
stack to an untrusted network. Compose uses its own container-specific database
and Elasticsearch URLs and does not forward the local `.env` Elasticsearch
credentials. The four index-name variables and `JWT_SECRET` are forwarded.
The frontend is maintained separately and is not included in this stack.

On a fresh volume, the migration files create the SQLite schema **and seed
music data**, which the API indexes on startup. Search results therefore do not
depend on copying a local `.db` file. Compose uses its own database and
Elasticsearch volumes, not any existing host database or Elasticsearch data.
For an existing SQLite database, see the backup, migration-history, and
index-isolation guidance in [Elasticsearch initialization](#elasticsearch-initialization)
before configuring or importing it.

If a service exits or fails to start, inspect `docker compose ps -a` and
`docker compose logs --tail 100 <service>` (replace `<service>` with `api`,
`elasticsearch`, or `kibana`). Check the secret, port conflicts, Docker
resources, and Elasticsearch bootstrap errors. The Elasticsearch healthcheck
uses `curl` inside the Elasticsearch image; if the image or version changes,
verify that tool is available and inspect the healthcheck output.

SQLite and Elasticsearch data persist in the `sqlite_data` and `es_data`
named volumes. `docker compose down` stops and removes the containers but
keeps the volumes. `docker compose down --volumes` permanently deletes both
volumes and their data. To promote a registered user in the running stack,
use `docker compose exec api npm run admin:promote -- <user-id>`.

## Elasticsearch initialization

`npm run search:reindex` reads the configured SQLite database, creates the
four configured indexes if missing, applies their mappings, and upserts
documents. It can be re-run after database changes. Existing incompatible
mappings produce an error; use fresh index names or migrate those indexes
separately. The command does not delete indexes or remove stale documents.
Use dedicated indexes for SQLite-derived data: reindexing into an existing
enriched index can create duplicate documents, and updates fields managed by
the seeder, although unrelated fields on matching documents are preserved.

Bands use their SQLite `es_id` as the document ID. Artists and songs use stable
SQLite row-based document IDs and retain `es_id` in the document; albums have
no SQLite Elasticsearch ID, so their document and `es_id` are
`sqlite-album-<Id>`. These IDs are stable only within the same database.
Band, artist and song records must have a nonempty `es_id`, and band IDs must
be unique. Songs linked to multiple bands are rejected; songs with no album
link are indexed with an empty band name and reported. SQLite does not contain
all the fields of enriched Elasticsearch documents, so this cannot recreate
data such as active years or an artist's birthplace.

To reindex a different SQLite file, back it up first, set `DATABASE_URL` to
that file for both migrations and the reindex command, and use fresh,
distinct `ES_*_INDEX` names to avoid mixing data from databases. Ensure the
file has this project's compatible schema and migration history before running
`npx prisma migrate deploy`; an existing unmanaged database may need a Prisma
baseline rather than applying migrations blindly. Build and run
`npm run search:reindex` again.

## Local administrator

There is no default administrator or password. Register a user with the
`saveUser` GraphQL mutation, note the returned `Id`, and, with access to the
same `DATABASE_URL`, run:

```sh
npm run build
npm run admin:promote -- <user-id>
```

Only someone with trusted access to the database and server environment should
run this command. The user must log in again to receive a token with the new
role. Tokens currently do not expire, so protect the JWT secret and rotate it
if a token or secret is compromised.

## Project structure

- `src/index.ts` — creates the Express application and Apollo GraphQL server.
- `src/config.ts` — reads environment variables and server defaults.
- `src/graphql/index.ts` — combines GraphQL type definitions and resolvers.
- `src/database.ts` — configures Prisma with the SQLite adapter.
- `src/elastic.ts` — configures the Elasticsearch client.
- `src/band/` — band, genre, and band-detail GraphQL schema and resolvers.
- `src/artist/` — artist GraphQL schema and resolvers.
- `src/album/` — album GraphQL schema and resolvers.
- `src/song/` — song GraphQL schema and resolvers.
- `src/user/` — user schema, authentication, authorization, and resolvers.
- `src/shared/` — shared formatting helpers.
- `prisma/schema.prisma` — SQLite models and relations.
- `prisma/migrations/` — database migrations and seed data.

## Architecture

- GraphQL operations are exposed at `/graphql`.
- Elasticsearch provides search and document-style music data.
- SQLite/Prisma provides relational music and user data.
- Several resolvers combine Elasticsearch documents with Prisma records. Prisma fallback data is used when an Elasticsearch document is unavailable.
- JWT authentication is implemented with an HMAC-SHA256 bearer token. Send it as `Authorization: Bearer <token>`.
- Apollo context validates the bearer token and exposes the authenticated user to resolvers.
- Administrator-only operations enforce role checks in the user resolvers.

## Client

This repository contains the API server. A React client can connect to `http://localhost:4000/graphql` or to the URL configured by `VITE_GRAPHQL_URL`.

Keep client setup and client-specific conventions in the client's own README.

## Change boundaries

- Do not manually edit `src/generated/prisma/`.
- Do not manually edit build output in `dist/`.
- Do not manually edit or remove lockfiles such as `package-lock.json`.
- Add schema changes through Prisma migrations.
- Keep authentication and resolver authorization checks on the server.
- Preserve the existing strict TypeScript settings and NodeNext module conventions.
