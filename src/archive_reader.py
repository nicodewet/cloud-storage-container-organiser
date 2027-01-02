"""Isolated sequential reader. stdin carries bytes, stdout carries metadata only."""
import ctypes as c
import hashlib
import json
import resource
import sys
import zlib

MIB = 1024 * 1024
resource.setrlimit(resource.RLIMIT_CPU, (25, 25))
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
if sys.platform != 'darwin':
    resource.setrlimit(resource.RLIMIT_AS, (512 * MIB, 512 * MIB))

lib = c.CDLL('/usr/lib/libarchive.dylib' if sys.platform == 'darwin' else 'libarchive.so.13')
ptr, integer, string = c.c_void_p, c.c_int, c.c_char_p


def function(name, result, *args):
    fn = getattr(lib, 'archive_' + name)
    fn.argtypes, fn.restype = args, result
    return fn


new = function('read_new', ptr)
free = function('read_free', integer, ptr)
open_memory = function('read_open_memory', integer, ptr, string, c.c_size_t)
next_header = function('read_next_header', integer, ptr, c.POINTER(ptr))
read = function('read_data', c.c_ssize_t, ptr, ptr, c.c_size_t)
name_of = function('entry_pathname_utf8', string, ptr)
mode = function('entry_filetype', integer, ptr)
hardlink = function('entry_hardlink', string, ptr)
symlink = function('entry_symlink', string, ptr)
encrypted = function('entry_is_encrypted', integer, ptr)
mtime = function('entry_mtime', c.c_int64, ptr)
size_of = function('entry_size', c.c_int64, ptr)
error = function('error_string', string, ptr)
rows = []
remaining = 128 * MIB
names = 0
extract_target = None
extract_path = None
extract_found = False


class Issue(Exception):
    pass


def require(ok, reason='malformed_archive'):
    if not ok:
        raise Issue(reason)


def check(handle, status, stage):
    if status >= 0:
        return
    # Native messages can contain personal paths. Map to fixed categories only.
    text = (error(handle) or b'').lower()
    reasons = (
        ('encrypted', (b'encrypt', b'passphrase', b'password')),
        ('unsupported_solid_archive', (b'solid',)),
        ('missing_archive_volume', (b'multivolume', b'multi-volume', b'next volume', b'split file')),
        ('archive_checksum_failed', (b'crc', b'checksum')),
        ('archive_truncated', (b'truncat', b'premature', b'unexpected end', b'short read')),
        ('archive_name_encoding', (b'charset', b'convert', b'encoding', b'utf-8')),
        ('unsupported_compression', (b'compression method', b'unsupported', b'not supported')),
    )
    for code, patterns in reasons:
        if any(pattern in text for pattern in patterns):
            raise Issue(code)
    raise Issue('archive_' + stage + '_failed')


def rar_checksums(data, fmt):
    """Read header CRCs and declared file CRCs independently of the decoder."""
    raw = memoryview(data)
    pos = 8 if fmt == 'rar5' else 7
    files = []
    blocks = 0

    def value(n):
        nonlocal pos
        require(pos + n <= end, 'archive_truncated')
        v = int.from_bytes(raw[pos:pos+n], 'little')
        pos += n
        return v

    def vint():
        result = 0
        for shift in range(0, 70, 7):
            b = value(1)
            result |= (b & 127) << shift
            if b < 128:
                return result
        raise Issue('malformed_archive')

    while pos < len(data):
        blocks += 1
        require(blocks <= 20000, 'directory_limit')
        start = pos
        end = len(data)
        if fmt == 'rar':
            checksum = value(2)
            kind, flags, length = value(1), value(2), value(2)
            end = start + length
            require(length >= 7 and end <= len(data), 'archive_truncated')
            require(zlib.crc32(raw[start+2:end]) & 65535 == checksum, 'archive_checksum_failed')
            packed = value(4) if flags & 0x8000 or kind == 0x74 else 0
            if kind == 0x74:
                require(not flags & 3, 'missing_archive_volume')
                require(not flags & 4, 'encrypted')
                value(4)  # unpacked size
                value(1)  # host
                files.append(value(4))
                if flags & 0x100:
                    pos = start + 32
                    packed += value(4) << 32
        else:
            checksum = value(4)
            length = vint()
            end = pos + length
            require(end <= len(data), 'archive_truncated')
            require(zlib.crc32(raw[start+4:end]) == checksum, 'archive_checksum_failed')
            kind, flags = vint(), vint()
            if flags & 1:
                vint()  # optional extra area size
            packed = vint() if flags & 2 else 0
            if kind == 4:
                raise Issue('encrypted')
            if kind == 1:
                require(not vint() & 1, 'missing_archive_volume')
            if kind == 2:
                require(not flags & 24, 'missing_archive_volume')
                file_flags = vint()
                vint()  # unpacked size
                vint()  # attributes
                if file_flags & 2:
                    value(4)
                files.append(value(4) if file_flags & 4 else None)
        pos = end + packed
        require(pos <= len(data), 'archive_truncated')
        if kind == (5 if fmt == 'rar5' else 0x7b):
            break
    return files


def record(path, parent, size, modified):
    global names
    names += len(path.encode())
    require(len(rows) < 10000 and names <= 2 * MIB, 'directory_limit')
    require(len(path.encode()) <= 1024 and not any(ord(ch) < 32 or ch in ':\\' for ch in path)
            and all(x not in ('', '..') for x in path.removesuffix('/').split('/')), 'unsafe_path')
    rows.append(dict(path=path, parent=parent, size=size, modified=modified))
    return len(rows) - 1


def file(path, data, parent, depth, index=None):
    global extract_found
    if index is None:
        index = record(path, parent, len(data), None)
    if path.lower().endswith(('.zip', '.zip64', '.tar', '.gz', '.tgz', '.rar', '.7z', '.bz2', '.xz', '.zst', '.txz', '.tbz2')):
        rows[index]['container'] = True
        visit(data, index, depth + 1, path)
    else:
        rows[index]['hash'] = hashlib.sha256(data).hexdigest()
        if extract_target == index:
            with open(extract_path, 'xb') as out:
                out.write(data)
            extract_found = True


def visit(data, parent, depth, path):
    global remaining
    require(depth <= 4, 'depth_limit')
    require(0 < len(data) <= 32 * MIB, 'archive_input_limit')
    cap = min(remaining, 200 * len(data))
    if data.startswith(b'\x1f\x8b'):
        stream = zlib.decompressobj(31)
        decoded = stream.decompress(data, min(cap, 32 * MIB) + 1)
        require(len(decoded) <= min(cap, 32 * MIB), 'expansion_limit')
        require(stream.eof and not stream.unused_data, 'gzip_integrity_or_multiple_streams')
        remaining -= len(decoded)
        if path.lower().endswith(('.tar.gz', '.tgz')) or decoded[257:262] == b'ustar':
            visit(decoded, parent, depth, 'data.tar')
        else:
            file(path.rsplit('/', 1)[-1].rsplit('.', 1)[0] or 'data', decoded, parent, depth)
        return

    if data.startswith(b'Rar!\x1a\x07'):
        require(len(data) >= 8, 'archive_truncated')
        require(data[6:7] == b'\x00' or data[6:8] == b'\x01\x00', 'unsupported_rar_version')
        if data[6] == 0 and len(data) >= 14 and data[9] == 0x73:
            flags = int.from_bytes(data[10:12], 'little')
            require(not flags & 0x80, 'encrypted')
            require(not flags & 1, 'missing_archive_volume')
        fmt = 'rar5' if data[6:7] == b'\x01' else 'rar'
    elif data.startswith(b'7z\xbc\xaf\x27\x1c'):
        fmt = '7zip'
    elif data.startswith((b'PK\x03\x04', b'PK\x05\x06')):
        fmt = 'zip'
    elif data[257:262] == b'ustar' or path.lower().endswith('.tar'):
        fmt = 'tar'
    else:
        raise Issue('unsupported_archive')
    checksums = rar_checksums(data, fmt) if fmt in ('rar', 'rar5') else None
    ordinal = 0
    handle = new()
    require(handle, 'decoder_unavailable')
    try:
        check(handle, function('read_support_format_' + fmt, integer, ptr)(handle), 'reader')
        check(handle, open_memory(handle, data, len(data)), 'open')
        entry = ptr()
        block = c.create_string_buffer(65536)
        while True:
            status = next_header(handle, c.byref(entry))
            if status == 1:
                break
            check(handle, status, 'header')
            expected = None
            if checksums is not None:
                require(ordinal < len(checksums), 'archive_header_failed')
                expected = checksums[ordinal]
                ordinal += 1
            require(not encrypted(entry), 'encrypted')
            require(hardlink(entry) is None and symlink(entry) is None, 'special_entry')
            name = (name_of(entry) or b'').decode()
            if fmt == 'zip':
                require(not name.startswith(('[Content_Types].xml', 'mimetype', 'META-INF/MANIFEST.MF',
                                               'AndroidManifest.xml', 'Payload/')), 'possible_package')
            if mode(entry) == 0o040000:
                index = record(name, parent, 0, mtime(entry))
                rows[index]['folder'] = True
                continue
            require(mode(entry) == 0o100000, 'special_entry')
            size = size_of(entry)
            require(0 <= size <= min(cap, remaining, 32 * MIB), 'expansion_limit')
            # Validate before consuming any payload. No filesystem operations.
            index = record(name, parent, size, mtime(entry))
            payload = bytearray()
            while True:
                n = read(handle, block, len(block))
                check(handle, n, 'payload')
                if not n:
                    break
                require(len(payload) + n <= size, 'invalid_size')
                payload.extend(block.raw[:n])
            require(len(payload) == size, 'invalid_size')
            if checksums is not None:
                require(expected is not None, 'archive_checksum_unavailable')
                require(zlib.crc32(payload) == expected, 'archive_checksum_failed')
            cap -= size
            remaining -= size
            file(name, bytes(payload), parent, depth, index)
        if checksums is not None:
            require(ordinal == len(checksums), 'archive_header_failed')
    finally:
        free(handle)


if sys.argv[1:] == ['--check']:
    for fmt in ('rar', 'rar5', '7zip', 'tar', 'zip'):
        function('read_support_format_' + fmt, integer, ptr)
    sys.exit(0)

extract_mode = len(sys.argv) == 4 and sys.argv[1] == '--extract'
if extract_mode:
    try:
        extract_target = int(sys.argv[2])
        extract_path = sys.argv[3]
        require(0 <= extract_target < 10000 and extract_path.startswith('/'), 'invalid_size')
    except (ValueError, Issue):
        sys.exit(2)


try:
    header = json.loads(sys.stdin.buffer.readline(8192))
    visit(sys.stdin.buffer.read(32 * MIB + 1), None, header['depth'], header['name'])
    if extract_mode:
        require(extract_found, 'archive_entry_missing')
    else:
        print(json.dumps(dict(entries=rows), ensure_ascii=False))
except Issue as ex:
    if extract_mode:
        print(str(ex), file=sys.stderr)
        sys.exit(2)
    print(json.dumps(dict(issue=str(ex))))
except (UnicodeError, zlib.error, MemoryError):
    if extract_mode:
        print('archive_integrity_or_encoding', file=sys.stderr)
        sys.exit(2)
    print('{"issue":"archive_integrity_or_encoding"}')
