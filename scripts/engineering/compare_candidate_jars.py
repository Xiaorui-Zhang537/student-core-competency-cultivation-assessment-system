#!/usr/bin/env python3
"""Compare two trusted, locally built release JARs. No extraction or artifact writes."""
import argparse
import hashlib
import json
import struct
import zipfile
from collections import Counter
from pathlib import Path


def sha(data):
    return hashlib.sha256(data).hexdigest()


def category(name):
    if name.endswith("/"):
        return "directories"
    if name.startswith("BOOT-INF/lib/"):
        return "embedded_dependencies"
    if name.startswith("org/springframework/boot/loader/"):
        return "boot_loader"
    if name.endswith(".class"):
        return "classes"
    if name.startswith("META-INF/") or name.startswith("BOOT-INF/") and not name.startswith("BOOT-INF/classes/"):
        return "packaging_metadata"
    return "resources"


def mask_known_mtimes(buf, first, length):
    """Only clear mtime in the exact Unix/NTFS records this project emits."""
    end = first + length
    while first < end:
        tag, size = struct.unpack_from("<HH", buf, first)
        pos = first + 4
        if pos + size > end:
            raise ValueError("Malformed extra record")
        if tag == 0x5455 and size == 5 and buf[pos] == 1:
            buf[pos + 1:pos + 5] = bytes(4)
        if tag == 0x000A and size == 32 and buf[pos:pos + 8] == bytes.fromhex("0000000001001800"):
            buf[pos + 8:pos + 16] = bytes(8)  # leave NTFS access/creation time intact
        first = pos + size


def normalized(data, z, infos, extended=False):
    # Mask only identified time fields, never payload bytes, offsets or ordering.
    buf = bytearray(data)
    cd = z.start_dir
    for info in infos:
        local = info.header_offset
        if buf[local:local + 4] != b"PK\x03\x04" or buf[cd:cd + 4] != b"PK\x01\x02":
            raise ValueError("Unexpected local/central header")
        buf[local + 10:local + 14] = b"\0" * 4
        buf[cd + 12:cd + 16] = b"\0" * 4
        name_len, extra_len, comment_len = struct.unpack_from("<3H", buf, cd + 28)
        if extended:
            local_name, local_extra = struct.unpack_from("<2H", buf, local + 26)
            mask_known_mtimes(buf, local + 30 + local_name, local_extra)
            mask_known_mtimes(buf, cd + 46 + name_len, extra_len)
        cd += 46 + name_len + extra_len + comment_len
    return sha(buf)


def inspect(path):
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
        order = [i.filename for i in infos]
        if len(order) != len(set(order)):
            raise ValueError("Duplicate member names are not supported by this comparison")
        data = path.read_bytes()
        details = {}
        for i in infos:
            # Reading also verifies the ZIP-recorded CRC for these locally built files.
            with z.open(i) as entry:
                digest = hashlib.sha256()
                for block in iter(lambda: entry.read(1 << 20), b""):
                    digest.update(block)
            details[i.filename] = (digest.hexdigest(), i.date_time, i.extra,
                                   i.compress_type, i.external_attr, i.flag_bits,
                                   i.compress_size, i.CRC)
        return {"sha256": sha(data), "size": len(data), "entries": len(infos),
                "dos_time_only_masked_sha256": normalized(data, z, infos),
                "known_mtimes_masked_sha256": normalized(data, z, infos, extended=True)}, order, details


def compare(a, b):
    sa, oa, da = inspect(a)
    sb, ob, db = inspect(b)
    common = sorted(da.keys() & db.keys())
    fields = ["payload", "dos_datetime", "central_extra", "compression_method",
              "external_attrs", "flag_bits", "compressed_size", "crc"]
    changed = {f: [n for n in common if da[n][k] != db[n][k]] for k, f in enumerate(fields)}
    return {"left": sa, "right": sb,
            "entry_order_equal": oa == ob,
            "only_left": sorted(da.keys() - db.keys()), "only_right": sorted(db.keys() - da.keys()),
            "common_by_category": dict(sorted(Counter(map(category, common)).items())),
            "changed_count": {f: len(names) for f, names in changed.items()},
            "changed_payloads": changed["payload"],
            "changed_dos_datetime_by_category": dict(sorted(Counter(map(category, changed["dos_datetime"])).items())),
            "changed_central_extra_examples": changed["central_extra"][:10],
            "first_order_mismatches": [[i, x, y] for i, (x, y) in enumerate(zip(oa, ob)) if x != y][:5]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("left", type=Path)
    parser.add_argument("right", type=Path)
    args = parser.parse_args()
    print(json.dumps(compare(args.left, args.right), indent=2, sort_keys=True))
