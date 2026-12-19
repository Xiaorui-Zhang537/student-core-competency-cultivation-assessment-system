#!/usr/bin/env python3
"""Check classpath.idx order on two trusted, locally built Boot JARs (no execution)."""
import argparse
import collections
import io
import json
import zipfile


def dependency_order(jar):
    return [s.removeprefix('- "').removesuffix('"')
            for s in jar.read("BOOT-INF/classpath.idx").decode().splitlines()]


def compare(before, after):
    with zipfile.ZipFile(before) as a, zipfile.ZipFile(after) as b:
        left, right = dependency_order(a), dependency_order(b)
        if len(left) != len(right) or set(left) != set(right) or len(set(left)) != len(left):
            raise ValueError("Expected identical, unique library names")
        rank = {n: i for i, n in enumerate(right)}
        classes = collections.Counter()
        providers = collections.defaultdict(list)
        for name in left:
            original = a.read(name)
            if original != b.read(name):
                raise ValueError("Embedded dependency bytes differ: " + name)
            with zipfile.ZipFile(io.BytesIO(original)) as dep:
                for k in dep.namelist():
                    if k.endswith(".class") and not k.startswith("META-INF/") and k != "module-info.class":
                        classes[k] += 1
                    if k.startswith("META-INF/services/") and not k.endswith("/"):
                        providers[k].append(name)
        changed = sorted(k for k, names in providers.items() if names != sorted(names, key=rank.get))
        return {"library_count": len(left), "same_embedded_library_bytes": True,
                "positions_changed": sum(x != y for x, y in zip(left, right)),
                "duplicate_base_class_names": sum(n > 1 for n in classes.values()),
                "SPI_descriptor_owners_reordered": changed}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before")
    parser.add_argument("after")
    args = parser.parse_args()
    print(json.dumps(compare(args.before, args.after), indent=2))
