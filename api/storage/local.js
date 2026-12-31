// The durable local-file writer, shared by file mode and the local caches MongoDB mode keeps
// for uploads and the shared library. temp -> fsync -> rename -> fsync(dir), as before.
import fs from 'node:fs';
import path from 'node:path';

export function syncDir(dir) {
  let fd = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); }
  catch { /* a filesystem that cannot fsync a directory */ }
  finally { if (fd != null) try { fs.closeSync(fd); } catch { /* closed */ } }
}

export function syncFile(file) {
  const fd = fs.openSync(file, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

export function atomicWriteLocal(file, content, mode) {
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w', mode);
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  if (mode != null) { try { fs.chmodSync(tmp, mode); } catch { /* a host filesystem that refuses chmod */ } }
  fs.renameSync(tmp, file);
  syncDir(path.dirname(file));
}
