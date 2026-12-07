'use strict';

// Extracts subtitle files from the downloaded archives.
// ZIP is read with Node's built-in zlib; RAR (sometimes nested inside the ZIP)
// uses node-unrar-js, a WebAssembly port of unrar with no native build step.

const zlib = require('zlib');

const SUB_EXT = /\.(srt)$/i;
const ARCHIVE_EXT = /\.(zip|rar)$/i;
const MAX_DEPTH = 3;

function readZip(buffer) {
  // Find the End Of Central Directory record (scan back over the comment).
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip archive');
  const count = buffer.readUInt16LE(eocd + 10);
  let p = buffer.readUInt32LE(eocd + 16);
  const files = [];
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip directory');
    const flags = buffer.readUInt16LE(p + 8);
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const local = buffer.readUInt32LE(p + 42);
    const rawName = buffer.subarray(p + 46, p + 46 + nameLen);
    // Bit 11 = UTF-8 names; otherwise names are usually cp437 / Greek code page.
    const name = flags & 0x800 ? rawName.toString('utf8') : new TextDecoder('windows-1253').decode(rawName);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    files.push({
      name,
      read() {
        const lNameLen = buffer.readUInt16LE(local + 26);
        const lExtraLen = buffer.readUInt16LE(local + 28);
        const start = local + 30 + lNameLen + lExtraLen;
        const data = buffer.subarray(start, start + compSize);
        if (method === 0) return Buffer.from(data);
        if (method === 8) return zlib.inflateRawSync(data);
        throw new Error(`Unsupported zip compression method ${method}`);
      },
    });
  }
  return files;
}

let unrar = null;
function loadUnrar() {
  if (unrar === null) {
    try {
      unrar = require('node-unrar-js');
    } catch {
      unrar = false;
    }
  }
  return unrar;
}

async function readRar(buffer) {
  const lib = loadUnrar();
  if (!lib) throw new Error('RAR archive found but node-unrar-js is not installed (run npm install)');
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const extractor = await lib.createExtractorFromData({ data: ab });
  const out = [];
  const { files } = extractor.extract();
  for (const f of files) {
    if (f.fileHeader.flags.directory || !f.extraction) continue;
    const data = Buffer.from(f.extraction);
    out.push({ name: f.fileHeader.name, read: () => data });
  }
  return out;
}

function isZip(b) { return b.length > 4 && b.readUInt32LE(0) === 0x04034b50; }
function isRar(b) { return b.length > 7 && b.subarray(0, 4).toString('latin1') === 'Rar!'; }

// Returns every .srt inside the archive (recursing into nested archives) as
// [{ name, data }]. A bare .srt (not an archive) is returned as-is.
async function extractSubtitles(buffer, name = 'subtitle', depth = 0) {
  if (!isZip(buffer) && !isRar(buffer)) {
    return SUB_EXT.test(name) || depth === 0 ? [{ name, data: buffer }] : [];
  }
  if (depth >= MAX_DEPTH) return [];
  const entries = isZip(buffer) ? readZip(buffer) : await readRar(buffer);
  const results = [];
  for (const entry of entries) {
    const base = entry.name.split('/').pop();
    if (SUB_EXT.test(base)) {
      results.push({ name: entry.name, data: entry.read() });
    } else if (ARCHIVE_EXT.test(base)) {
      try {
        results.push(...(await extractSubtitles(entry.read(), entry.name, depth + 1)));
      } catch (e) {
        console.warn(`[archive] nested ${entry.name}: ${e.message}`);
      }
    }
  }
  return results;
}

module.exports = { extractSubtitles, readZip, isZip, isRar };
