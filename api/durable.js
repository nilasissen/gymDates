// Durable writes for the file backend, routed to MongoDB for the documents it owns.
//
// file mode: temporary name, fsync, rename, fsync of the directory. That is what makes a
// six-month-old guarantee still true: a host reset never brings back the previous document
// after a client was told its new revision was saved.
//
// mongo mode: the same helpers write the document to MongoDB before returning; upload bytes
// use GridFS and a local cache (storage/index.js). Keeping the write synchronous at this seam
// preserves the API's existing read-modify-write turns. See storage/mongo-client.js.
import { storage } from './storage/index.js';

/** fsync of a directory, so a rename inside it is on disk. Best effort: some filesystems refuse. */
export { syncDir, syncFile } from './storage/local.js';

/** `content` at `file`, durably in the configured backend. */
export function atomicWrite(file, content, mode) {
  storage.writeText(file, content, mode);
}
