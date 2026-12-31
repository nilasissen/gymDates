# MongoDB Atlas storage

openGym normally keeps its data in JSON files under `DATA_DIR`. It can instead use a MongoDB
Atlas database as the authority for the whole API: accounts, passkeys, invitations, push
subscriptions, tokens, every profile state, Social, trainers/studios, sharing logs,
integrations, Coach records, audit history and the session/VAPID secrets. Custom-exercise
photos, videos and sounds and shared-library files go to GridFS in the same database.

The original file backend remains the default and is still the test/rollback backend. Choose
one backend per running instance; do not point file mode and MongoDB mode at the same time.

## Before you start

1. Create an Atlas cluster and a database user with read/write access to the database
   (`readWrite` on it is enough; `atlasAdmin` is not needed).
2. In Atlas **Network Access**, allow the static IP of the API server. Atlas will refuse the
   connection from anywhere not on the list.
3. Copy the driver connection string from Atlas. URL-encode special characters in the password.
4. Add both values to the API's `.env` (it is gitignored; never commit it):

   ```dotenv
   MONGODB_URI=mongodb+srv://USER:PASSWORD@CLUSTER/?retryWrites=true&w=majority
   MONGODB_DB=gymdates
   ```

`MONGODB_DB` is required. `MONGODB_URI` being present is what selects MongoDB mode; remove or
comment both to go back to file mode. The URI and password are never logged.

The local cache under `DATA_DIR` is still needed for media and as the migration source. Keep the
`./data` volume.

## 1. Stop writes and back up

Migration reads the files as they are at that moment. Stop the API and web containers first, and
take a copy of the current data and configuration:

```bash
docker compose stop web api
sudo tar czf ../opengym-before-mongodb-$(date +%F).tar.gz data .env
sudo chown "$USER:$USER" ../opengym-before-mongodb-*.tar.gz
```

The API container writes its `data/` files as root, which is why the archive command uses
`sudo`. Keep the archive somewhere private: it contains passkeys, all workout history and the
session secret.

The server image must contain the MongoDB storage code. Build the current tree or pull the
image tag published from the branch you are deploying:

```bash
docker compose build api
# or, for a published feature image: set OPENGYM_IMAGE_TAG in .env and run
# docker compose pull api
```

## 2. Import the existing data

The importer is a one-off container using the same environment and data mount as the API:

```bash
docker compose run --rm api npm run migrate:mongo -- --dry-run
docker compose run --rm api npm run migrate:mongo
```

It copies every mapped JSON/text document as-is into `opengym_documents`, and every
`uploads/<uid>/<hash>.<ext>` and `shared/media/<hash>.<ext>` file into the GridFS bucket
`opengym_blobs`, then reads the documents back byte-for-byte and checks every stored blob's
size. It never changes the source files.

The destination must be empty on the first run. If a previous run was interrupted, finish it
with:

```bash
docker compose run --rm api npm run migrate:mongo -- --force
```

`--force` replaces documents by key and re-checks existing blobs. Running it against the wrong
database would overwrite that database's matching keys, so check `MONGODB_DB` first.

The importer refuses a source document over 15 MiB. That is below MongoDB's 16 MiB BSON limit
and gives room for the wrapper fields. The HTTP API already caps a profile state at 5 MiB, so
ordinary data fits; a legacy/imported file above the limit must be reduced or handled separately
rather than split silently.

## 3. Start MongoDB mode

```bash
docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:8080/api/health
```

The API refuses to start in MongoDB mode if `DATA_DIR/db.json` still exists but the selected
database has no corresponding `db` document. That prevents an empty database from silently
starting as a fresh instance and hiding the migration step. It also refuses if accounts exist
but the session secret is missing; restore the secret from a backup instead of rotating it. The
importer writes a completed-import marker after its read-back check; while old `db.json` files
remain in `DATA_DIR`, startup also requires that marker, so an interrupted import cannot look
finished.

On a genuinely fresh instance with no local `db.json`, an empty database is valid and the first
profile creates the instance. Once the first profile exists, sign in, update a profile and fetch
an uploaded media file to verify the cutover.

## Backups

In MongoDB mode, `./data` is no longer the durable copy of accounts, workouts and stores. It is a
local cache for media bytes and a migration/rollback source.

Use Atlas's own backup/snapshot service, or `mongodump` with the same database user and database
name. A dump includes the `opengym_documents`, `opengym_meta` and both GridFS collections, and
therefore the session/VAPID secrets as well. Keep the API's `.env` (including `MONGODB_URI`) in a
secure secret store or password manager, separately from the database dump.

## Rollback to files

If you need to return to the original file backend, stop the stack and export the current
database:

```bash
docker compose stop web api
docker compose run --rm api npm run export:mongo -- --force
```

This writes the current documents back to their `DATA_DIR` paths and downloads every current
media/shared blob into the local cache. It requires `--force` because the pre-migration files
are still in `./data`; the export replaces them with current database state. It does not modify
MongoDB.

Then remove or comment out `MONGODB_URI` and `MONGODB_DB` in `.env`, and start normally:

```bash
docker compose up -d
```

The first MongoDB-mode write makes the original files stale immediately. Never let file mode and
MongoDB mode write independently.

## Limits and local-only files

- **One API instance.** The synchronous document adapter preserves the existing single-writer
  API logic; it is not a lock for multiple API replicas. Do not scale the API service to two
  instances against the same database.
- **Database latency is request latency.** The adapter waits for each MongoDB document/GridFS
  operation before continuing, matching file mode's synchronous writes. A slow or unreachable
  Atlas region can pause API handling; choose a region close to the server and watch the
  container health check.
- **Whole documents.** The sync protocol and the separate stores keep their current document
  shape. This is intentionally not one MongoDB collection per workout; normalizing the profile
  document would change offline sync, conflict merging and revisions.
- **Local cache.** Upload bytes are always written to GridFS before the API acknowledges them.
  On boot, missing local files are downloaded from GridFS. If the cache disk is lost, uploads
  and shared pictures/sounds are restored; the database remains the authority.
- **Derived local files.** Upload garbage-collection marks (`.gc.json`), temporary upload files
  and provider runtime credential caches under `./coach-auth` stay local. They are derived or
  intentionally kept outside the data backup. Losing them extends a grace period, removes a
  temp file or asks a Coach provider to sign in again; it does not lose profiles or workouts.
- **stdio MCP.** The optional terminal MCP server reads `DATA_DIR` files directly. The MCP
  container that serves `/mcp` goes through the API and needs no file mount, so it keeps
  working in MongoDB mode. A file-only terminal MCP setup needs a file export, or use the
  remote `/mcp` endpoint.

For the regular self-hosting path, see [SELF_HOSTING.md](SELF_HOSTING.md). Migration and
rollback commands are also in the comments in `api/storage/migrate.js` and
`api/storage/export.js`.

## Development tests

The normal `npm test` in `api/` stays on the file backend. The MongoDB tests need a real mongod
and are skipped when `MONGODB_TEST_URI` is unset:

```bash
MONGODB_TEST_URI=mongodb://127.0.0.1:27017 npm run test:mongo
```

They cover document/GridFS round trips, the standalone stores, a full API restart with a wiped
local cache, migration/rollback and the startup guard. The repository's MongoDB CI workflow runs
the same suite against a Mongo 8 service container.
