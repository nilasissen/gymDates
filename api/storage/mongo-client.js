/* Synchronous entry point for the MongoDB worker.
 *
 * Every call blocks this thread until the worker has the committed result. That is intentional:
 * openGym's stores and sync commits are read-modify-write sequences that rely on one turn of
 * the event loop; returning before MongoDB has the write would change their guarantees. This
 * backend therefore runs one API process, the same as the file backend. It is not a
 * multi-replica lock and does not claim to be one.
 */
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

export class MongoBridge {
  constructor({ uri, dbName, bucketName = 'opengym_blobs' }) {
    if (!uri) throw new Error('MONGODB_URI is empty');
    if (!dbName) throw new Error('MONGODB_DB is required when MONGODB_URI is set');
    this.signalBuffer = new SharedArrayBuffer(4);
    this.signal = new Int32Array(this.signalBuffer);
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.nextId = 0;
    this.worker = new Worker(new URL('./mongo-worker.js', import.meta.url), {
      workerData: { uri, dbName: String(dbName), port: port2, signalBuffer: this.signalBuffer, bucketName },
      transferList: [port2],
      // A caller launched with `node --input-type=module` must not forward that flag: Node
      // rejects it for a worker loaded from a file, before the worker can report a connection
      // error. In the API and CLI, process.execArgv never contains it.
      execArgv: process.execArgv.filter(arg => !arg.startsWith('--input-type')),
    });
    // Keep a worker error out of the unhandled-error path. The next call will report the
    // connection error if the worker could not start; a healthy server keeps the loop alive.
    this.worker.on('error', e => { this.failure = e; });
    this.worker.unref();
    try { this.ready = this.#receive(Date.now() + 30000); }
    catch (e) { this.close(); throw e; }
    if (!this.ready?.ready) {
      const e = this.ready?.error || {};
      const err = new Error(e.message || 'MongoDB worker did not start');
      if (e.code != null) err.code = e.code;
      this.close();
      throw err;
    }
  }

  #waitForMessage(deadline = 0) {
    for (;;) {
      const got = receiveMessageOnPort(this.port);
      if (got) return got.message;
      if (this.failure) throw this.failure;
      if (deadline && Date.now() > deadline) throw new Error('MongoDB connection did not become ready in time');
      // A worker that has already stopped will not notify again. The short wait also avoids
      // depending on a single notification being delivered before postMessage is observed.
      Atomics.wait(this.signal, 0, Atomics.load(this.signal, 0), 250);
    }
  }

  #receive(deadline = 0) {
    return this.#waitForMessage(deadline);
  }

  call(op, args = {}) {
    const id = ++this.nextId;
    this.port.postMessage({ id, op, args });
    for (;;) {
      const message = this.#waitForMessage();
      if (message?.id !== id) continue;
      if (!message.ok) {
        const e = message.error || {};
        const err = new Error(e.message || 'MongoDB operation failed');
        if (e.code != null) err.code = e.code;
        if (e.name) err.name = e.name;
        throw err;
      }
      return message.result;
    }
  }

  close() {
    try { this.port.close(); } catch { /* already closed */ }
    try { this.worker.terminate(); } catch { /* already stopped */ }
  }
}
