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


class Issue(Exception):
    pass


def require(ok, reason='malformed_archive'):
    if not ok:
        raise Issue(reason)


def check(handle, status):
    if status < 0:
        text = (error(handle) or b'').lower()
        raise Issue('encrypted' if b'encrypt' in text or b'passphrase' in text else 'archive_integrity_or_format')


def record(path, parent, size, modified):
    global names
    names += len(path.encode())
    require(len(rows) < 10000 and names <= 2 * MIB, 'directory_limit')
    require(len(path.encode()) <= 1024 and not any(ord(ch) < 32 or ch in ':\\' for ch in path)
            and all(x not in ('', '..') for x in path.removesuffix('/').split('/')), 'unsafe_path')
    rows.append(dict(path=path, parent=parent, size=size, modified=modified))
    return len(rows) - 1


def file(path, data, parent, depth, index=None):
    if index is None:
        index = record(path, parent, len(data), None)
    if path.lower().endswith(('.zip', '.zip64', '.tar', '.gz', '.tgz', '.rar', '.7z', '.bz2', '.xz', '.zst', '.txz', '.tbz2')):
        rows[index]['container'] = True
        visit(data, index, depth + 1, path)
    else:
        rows[index]['hash'] = hashlib.sha256(data).hexdigest()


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
        fmt = 'rar5' if data[6:7] == b'\x01' else 'rar'
    elif data.startswith(b'7z\xbc\xaf\x27\x1c'):
        fmt = '7zip'
    elif data.startswith((b'PK\x03\x04', b'PK\x05\x06')):
        fmt = 'zip'
    elif data[257:262] == b'ustar' or path.lower().endswith('.tar'):
        fmt = 'tar'
    else:
        raise Issue('unsupported_archive')
    handle = new()
    require(handle, 'decoder_unavailable')
    try:
        check(handle, function('read_support_format_' + fmt, integer, ptr)(handle))
        check(handle, open_memory(handle, data, len(data)))
        entry = ptr()
        block = c.create_string_buffer(65536)
        while True:
            status = next_header(handle, c.byref(entry))
            if status == 1:
                break
            check(handle, status)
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
                check(handle, n)
                if not n:
                    break
                require(len(payload) + n <= size, 'invalid_size')
                payload.extend(block.raw[:n])
            require(len(payload) == size, 'invalid_size')
            cap -= size
            remaining -= size
            file(name, bytes(payload), parent, depth, index)
    finally:
        free(handle)


if sys.argv[1:] == ['--check']:
    for fmt in ('rar', 'rar5', '7zip', 'tar', 'zip'):
        function('read_support_format_' + fmt, integer, ptr)
    sys.exit(0)


try:
    header = json.loads(sys.stdin.buffer.readline(8192))
    visit(sys.stdin.buffer.read(32 * MIB + 1), None, header['depth'], header['name'])
    print(json.dumps(dict(entries=rows), ensure_ascii=False))
except Issue as ex:
    print(json.dumps(dict(issue=str(ex))))
except (UnicodeError, zlib.error, MemoryError):
    print('{"issue":"archive_integrity_or_encoding"}')
