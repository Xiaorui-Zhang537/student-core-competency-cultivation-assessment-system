"""只读核验 CI 已记录的 JAR 和前端 dist；不下载、不解包、不执行产物。"""
import argparse
import hashlib
import os
import re
import stat
import sys
from pathlib import Path


def digest_arg(s):
    if not re.fullmatch(r"[0-9a-fA-F]{64}", s):
        raise argparse.ArgumentTypeError("需要 64 位十六进制 SHA-256")
    return s.lower()


def file_digest(path):
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError("只接受普通文件，不接受链接或特殊文件")
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def raise_error(exc):
    raise exc


def dist_records(root):
    if not stat.S_ISDIR(root.lstat().st_mode):
        raise ValueError("dist 必须是实际目录")
    files = []
    for parent, dirs, names in os.walk(root, onerror=raise_error):
        for name in dirs:
            if not stat.S_ISDIR((Path(parent) / name).lstat().st_mode):
                raise ValueError("dist 包含非普通目录")
        for name in names:
            path = Path(parent) / name
            rel = b"./" + os.fsencode(path.relative_to(root).as_posix())
            files.append((rel, path))
    for rel, path in sorted(files):
        yield file_digest(path).encode("ascii"), rel


def manifest_digest(root):
    manifest = hashlib.sha256()
    count = 0
    for sha, name in dist_records(root):
        # 与 Linux GNU sha256sum 默认（文本模式）记录相同。
        escaped = name.replace(b"\\", b"\\\\").replace(b"\n", b"\\n").replace(b"\r", b"\\r")
        manifest.update((b"\\" if escaped != name else b"") + sha + b"  " + escaped + b"\n")
        count += 1
    return manifest.hexdigest(), count


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--jar", type=Path, required=True)
    p.add_argument("--dist", type=Path, required=True)
    p.add_argument("--jar-sha256", type=digest_arg, required=True)
    p.add_argument("--frontend-manifest-sha256", type=digest_arg, required=True)
    p.add_argument("--frontend-files", type=int, required=True)
    p.add_argument("--manifest", type=Path, help="可选：独立取回的原始清单（位于 dist 外）")
    args = p.parse_args()
    if args.frontend_files < 1:
        p.error("文件数必须为正数")
    try:
        jar = file_digest(args.jar)
        front, count = manifest_digest(args.dist)
        checks = [
            ("jar_sha256", jar, args.jar_sha256),
            ("frontend_manifest_sha256", front, args.frontend_manifest_sha256),
            ("frontend_files", count, args.frontend_files),
        ]
        if args.manifest is not None:
            checks.append(("saved_manifest_sha256", file_digest(args.manifest), args.frontend_manifest_sha256))
    except (OSError, ValueError) as exc:
        print(f"无法核验输入：{exc}", file=sys.stderr)
        return 2
    for label, actual, expected in checks:
        print(f"{label}: {'OK' if actual == expected else 'MISMATCH'} ({actual})")
    return 0 if all(actual == expected for _, actual, expected in checks) else 1


if __name__ == "__main__":
    sys.exit(main())
