// Streaming zip reader for big exports (Garmin's can be gigabytes): reads the
// central directory from the end of the file and pulls out one entry at a time
// with Blob.slice, so the whole zip never sits in memory. Zip64 supported.
// Deflated entries use the browser's DecompressionStream ('deflate-raw').

const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);
const u64 = (v, o) => Number(v.getBigUint64(o, true));

async function bytesOf(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

/** Entries of a zip Blob: [{ name, method, compSize, size, offset }]. */
export async function listZip(blob) {
  const tailLen = Math.min(blob.size, 65536 + 22);
  const tail = await bytesOf(blob, blob.size - tailLen, blob.size);
  const tv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (u32(tv, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This isn't a zip file (or it's damaged).");
  let count = u16(tv, eocd + 10), cdSize = u32(tv, eocd + 12), cdOffset = u32(tv, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    // Zip64: the locator sits just before the end record.
    const locAt = blob.size - tailLen + eocd - 20;
    const loc = new DataView((await bytesOf(blob, locAt, locAt + 20)).buffer);
    if (u32(loc, 0) !== 0x07064b50) throw new Error('Damaged zip64 file.');
    const recAt = u64(loc, 8);
    const rec = new DataView((await bytesOf(blob, recAt, recAt + 56)).buffer);
    count = u64(rec, 32); cdSize = u64(rec, 40); cdOffset = u64(rec, 48);
  }
  const cd = await bytesOf(blob, cdOffset, cdOffset + cdSize);
  const v = new DataView(cd.buffer);
  const td = new TextDecoder();
  const out = [];
  let p = 0;
  for (let i = 0; i < count && p + 46 <= cd.length; i++) {
    if (u32(v, p) !== 0x02014b50) break;
    const method = u16(v, p + 10);
    let compSize = u32(v, p + 20), size = u32(v, p + 24), offset = u32(v, p + 42);
    const nameLen = u16(v, p + 28), extraLen = u16(v, p + 30), commentLen = u16(v, p + 32);
    const name = td.decode(cd.subarray(p + 46, p + 46 + nameLen));
    // Zip64 extra field: only the values that overflowed, in this order.
    let e = p + 46 + nameLen;
    const eEnd = e + extraLen;
    while (e + 4 <= eEnd) {
      const id = u16(v, e), len = u16(v, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) { size = u64(v, q); q += 8; }
        if (compSize === 0xffffffff) { compSize = u64(v, q); q += 8; }
        if (offset === 0xffffffff) { offset = u64(v, q); q += 8; }
      }
      e += 4 + len;
    }
    if (!name.endsWith('/')) out.push({ name, method, compSize, size, offset });
    p = eEnd + commentLen;
  }
  return out;
}

/** The raw (still compressed) bytes of an entry, as a Blob slice. */
async function rawEntry(blob, entry) {
  const h = new DataView((await bytesOf(blob, entry.offset, entry.offset + 30)).buffer);
  if (u32(h, 0) !== 0x04034b50) throw new Error(`Damaged zip entry ${entry.name}`);
  const start = entry.offset + 30 + u16(h, 26) + u16(h, 28);
  return blob.slice(start, start + entry.compSize);
}

export const canInflate = () => typeof DecompressionStream !== 'undefined' && (() => {
  try { new DecompressionStream('deflate-raw'); return true; } catch { return false; }
})();

/** An entry's contents as a Blob (nested zips stay out of JS memory where the browser allows). */
export async function entryBlob(blob, entry) {
  const raw = await rawEntry(blob, entry);
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error(`Unsupported compression in ${entry.name}`);
  if (!canInflate()) throw new Error('This browser can’t unzip files. Unzip the export first and pick the .fit files.');
  return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
}

export async function entryBytes(blob, entry) {
  return new Uint8Array(await (await entryBlob(blob, entry)).arrayBuffer());
}

export async function gunzip(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
