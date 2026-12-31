import { createHash } from 'node:crypto';

// Listing clues only. No format, integrity or retention decision follows.
export function hint({ key, size }) {
  if (size === 0 && key.endsWith('/')) return 'marker';
  const ext = /\.([a-z0-9]+)$/i.exec(key)?.[1].toLowerCase();
  if (/^(zip|zip64)$/.test(ext)) return 'zip';
  if (/^(7z|rar|tar|gz|tgz|bz2|xz|tbz2|txz|zst)$/.test(ext)) return 'archive';
  if (/^(docx|xlsx|pptx|odt|ods|odp|epub|pages|numbers|key)$/.test(ext)) return 'package';
  if (/^(jpg|jpeg|heic|heif|png|gif|tiff?|webp|dng|cr2|cr3|nef|arw|raf|avif)$/.test(ext)) return 'image';
  if (/^(mp4|mov|m4v|avi|mkv|mts|m2ts|3gp|webm|mpg|mpeg|wmv)$/.test(ext)) return 'video';
  if (/^(mp3|m4a|wav|flac|aac|ogg|wma)$/.test(ext)) return 'audio';
  if (/^(txt|pdf|doc|xls|ppt|csv|json|xml|xmp|aae|html)$/.test(ext)) return 'other';
  return 'unknown';
}

export function rootRecord(scope, object) {
  const { bucket, owner, region } = scope;
  const { key, size, etag, modified, storageClass } = object;
  const source = { bucket, owner, region, key, size, etag, modified, storageClass };
  const id = createHash('sha256').update(JSON.stringify(source)).digest('hex');
  const type = hint(object);
  return { id, source, path: key, ancestry: [], type,
    coverage: type === 'marker' ? 'marker' : ['zip', 'archive'].includes(type) ? 'unopened' : 'metadata' };
}

export function inventoryTotals() {
  const types = {};
  let empty = 0;
  return {
    add(objects) {
      for (const object of objects) {
        const type = hint(object);
        const row = types[type] ??= { count: 0, bytes: 0 };
        row.count++;
        row.bytes += object.size;
        if (!object.size && type !== 'marker') empty++;
      }
    },
    summary() {
      return { types: structuredClone(types), empty,
        archives: (types.zip?.count ?? 0) + (types.archive?.count ?? 0) };
    },
  };
}
