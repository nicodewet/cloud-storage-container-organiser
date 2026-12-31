import { deflateRawSync } from 'node:zlib';

function crc(data) {
  let x = -1;
  for (const byte of data) {
    x ^= byte;
    for (let bit = 0; bit < 8; bit++) x = (x >>> 1) ^ ((x & 1) ? 0xedb88320 : 0);
  }
  return (x ^ -1) >>> 0;
}

export function zip(rows, large = false) {
  const local = [], central = [];
  let offset = 0;
  for (const { name, body = '', method = 0, mode = 0, flags = 0, corrupt = false } of rows) {
    const path = Buffer.from(name), data = Buffer.from(body);
    const payload = method === 8 ? deflateRawSync(data) : data;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(large ? 45 : 20, 4);
    header.writeUInt16LE(flags | 0x800, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(corrupt ? 42 : crc(data), 14);
    header.writeUInt32LE(payload.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(path.length, 26);
    const row = Buffer.alloc(46);
    row.writeUInt32LE(0x02014b50);
    header.copy(row, 6, 4);
    row.writeUInt16LE(mode, 40);
    row.writeUInt32LE(offset, 42);
    const extra = Buffer.alloc(large ? 28 : 0);
    if (large) {
      row.fill(255, 20, 28);
      row.fill(255, 42);
      row.writeUInt16LE(28, 30);
      extra.writeUInt16LE(1);
      extra.writeUInt16LE(24, 2);
      [data.length, payload.length, offset].forEach((n, i) => extra.writeBigUInt64LE(BigInt(n), 4 + i * 8));
    }
    local.push(header, path, payload);
    central.push(row, path, extra);
    offset += header.length + path.length + payload.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(rows.length, 8);
  end.writeUInt16LE(rows.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  const ext = Buffer.alloc(large ? 76 : 0);
  if (large) {
    end.fill(255, 8, 20);
    ext.writeUInt32LE(0x06064b50);
    ext.writeBigUInt64LE(44n, 4);
    ext.writeUInt16LE(45, 12);
    ext.writeUInt16LE(45, 14);
    [rows.length, rows.length, directory.length, offset].forEach((n, i) => ext.writeBigUInt64LE(BigInt(n), 24 + 8 * i));
    ext.writeUInt32LE(0x07064b50, 56);
    ext.writeBigUInt64LE(BigInt(offset + directory.length), 64);
    ext.writeUInt32LE(1, 72);
  }
  return Buffer.concat([...local, directory, ext, end]);
}
