#!/usr/bin/env python3
"""Smoke-test only documentation on a pinned local packaged fixture; never store its JSON."""
import argparse
import collections
import hashlib
import http.client
import json
from pathlib import Path
import re
import secrets
import tempfile
from zipfile import ZipFile

from check import app_options, application, clean_environment, database_environment, require


def sha(b):
    return hashlib.sha256(b).hexdigest()


def read_doc(port, path):
    # Fixed caller-owned paths; stdlib direct HTTP never follows a redirect or uses proxies.
    cn = http.client.HTTPConnection("127.0.0.1", port, timeout=45)
    try:
        cn.request("GET", "/api" + path)
        res = cn.getresponse()
        body = res.read(8 * 1024 * 1024 + 1)
        require(len(body) <= 8 * 1024 * 1024, "Unexpectedly large fixture response.")
        return res.status, res.getheader("Content-Type", "").lower(), body
    finally:
        cn.close()


def check_course_export_descriptions(paths):
    for endpoint, fields in (("course-data.zip", ("studentId", "studentName", "studentNo")),
                             ("course-student-data.zip", ("studentId",))):
        description = paths.get("/admin/exports/" + endpoint, {}).get("get", {}).get("description", "")
        require(all(token in description for token in (*fields, "成绩", "笔记")) and "不含个人信息" not in description,
                f"Export description does not disclose its identifiers, grades or notes: {endpoint}.")


def parsed_doc(payload):
    require(isinstance(payload, dict), "OpenAPI payload is not an object.")
    require(re.fullmatch(r"3\.(?:0|1)\.\d+", str(payload.get("openapi"))) is not None,
            "OpenAPI version not recognized.")
    info, paths, comp = (payload.get(key, {}) for key in ("info", "paths", "components"))
    require(info.get("title") == "学生核心能力培养评估系统 API" and info.get("version") == "1.0.0",
            "Application-defined document information changed.")
    require(payload.get("security") == [{"JWT": []}], "Documented global bearer requirement changed.")
    scheme = comp.get("securitySchemes", {}).get("JWT", {})
    require(scheme.get("type") == "http" and scheme.get("scheme") == "bearer" and
            scheme.get("bearerFormat") == "JWT", "JWT schema missing.")
    require(isinstance(paths, dict) and isinstance(comp.get("schemas"), dict) and comp["schemas"],
            "Missing paths or component schemas.")
    listing = paths.get("/assignments", {}).get("get", {})
    detail = paths.get("/assignments/{id}", {}).get("get", {})
    require(listing.get("operationId") == "getAssignments" and listing.get("summary") == "分页查询作业"
            and "200" in listing.get("responses", {}), "Normal list operation missing.")
    require({"page", "size", "courseId"} <= {p.get("name") for p in listing.get("parameters", [])
                                            if p.get("in") == "query"}, "Missing query parameters.")
    require(detail.get("operationId") == "getAssignmentById" and "200" in detail.get("responses", {})
            and any(p.get("in") == "path" and p.get("name") == "id" and p.get("required") is True
                    for p in detail.get("parameters", [])), "Normal detail operation missing.")
    methods = {"get", "put", "post", "delete", "options", "head", "patch", "trace"}
    operations = [v for node in paths.values() for k, v in node.items() if k in methods]
    require(all(isinstance(op, dict) and op.get("responses") for op in operations),
            "Documented operation has no responses.")
    def refs(v):
        if isinstance(v, dict):
            for k, val in v.items():
                if k == "$ref":
                    yield val
                else:
                    yield from refs(val)
        elif isinstance(v, list):
            for val in v:
                yield from refs(val)
    refs_seen = 0
    for ref in refs(payload):
        require(isinstance(ref, str) and ref.startswith("#/"), "External schema reference: review manually.")
        dst = payload
        for token in ref[2:].split("/"):
            key = token.replace("~1", "/").replace("~0", "~")
            require(isinstance(dst, dict) and key in dst, "Broken local schema reference.")
            dst = dst[key]
        refs_seen += 1
    require(refs_seen > 0, "No references resolved.")
    ids = collections.Counter(op["operationId"] for op in operations if "operationId" in op)
    return {"openapi": payload["openapi"], "paths": len(paths), "operations": len(operations),
            "schemas": len(comp["schemas"]), "localRefOccurrences": refs_seen,
            "nonUniqueOperationIdNames": sum(count > 1 for count in ids.values())}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--java", type=Path, required=True)
    p.add_argument("--jar", type=Path, required=True)
    p.add_argument("--sha256", required=True)
    p.add_argument("--expect", choices=("old-error", "generated"), required=True)
    p.add_argument("--check-course-exports", action="store_true",
                   help="Check current admin ZIP descriptions in the generated candidate document.")
    p.add_argument("--oas30-control", action="store_true",
                   help="Scratch-only normal 3.0 dialect control; never changes packaged configuration.")
    p.add_argument("--require-dialect", choices=("3.0.1", "3.1.0"),
                   help="Assert the observed dialect without overriding application settings.")
    args = p.parse_args()
    require(not args.check_course_exports or args.expect == "generated", "Export copy check requires a working candidate.")
    require(not args.oas30_control or args.expect == "generated", "3.0 control requires a working candidate.")
    jar, java = args.jar.resolve(strict=True), args.java.resolve(strict=True)
    require(re.fullmatch("[0-9a-f]{64}", args.sha256) and sha(jar.read_bytes()) == args.sha256,
            "Unexpected JAR: refusing to launch.")
    with ZipFile(jar) as z:
        prod = z.read("BOOT-INF/classes/application-prod.yml")
        require(re.search(rb"(?m)^springdoc:\r?\n  api-docs:\r?\n    enabled: false\r?\n  swagger-ui:\r?\n    enabled: false\s*$",
                          prod) is not None, "Packaged production documentation flags changed.")
    result = {"jar": args.sha256, "prodConfigSha256": sha(prod)}
    with tempfile.TemporaryDirectory(prefix="stucore-doc-only-") as scratch:
        root = Path(scratch)
        temp, cfg = app_options(root)
        env = database_environment(clean_environment(root), 1, secrets.token_hex(24))
        cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                "--spring.datasource.hikari.connection-timeout=5000"]
        if args.oas30_control:
            cfg += ["--springdoc.api-docs.version=OPENAPI_3_0"]
        result["oas30Override"] = args.oas30_control
        with application(str(java), [f"-Djava.io.tmpdir={temp}", "-jar", str(jar), *cfg], env, root) as port:
            for path, kind, marker in (("/swagger-ui/index.html", "text/html", b"swagger-ui"),
                                       ("/swagger-ui/swagger-ui.css", "text/css", b".swagger-ui"),
                                       ("/swagger-ui/swagger-ui-bundle.js", "javascript", b"SwaggerUIBundle")):
                code, typ, data = read_doc(port, path)
                require(code == 200 and kind in typ and marker in data, "Missing documentation asset.")
                result[path.rsplit("/", 1)[-1]] = {"status": code, "bytes": len(data), "sha256": sha(data)}
            c, ct, b = read_doc(port, "/v3/api-docs/swagger-config")
            require(c == 200 and "json" in ct, "Swagger configuration unavailable.")
            config = json.loads(b)
            require(config.get("url") == "/api/v3/api-docs" and
                    config.get("configUrl") == "/api/v3/api-docs/swagger-config",
                    "Configuration no longer points to the expected local document.")
            result["config"] = {"status": c, "selfLinks": True, "keys": sorted(config)}
            code, typ, b = read_doc(port, "/v3/api-docs")
            require("json" in typ, "Documentation endpoint did not return JSON.")
            payload = json.loads(b)
            result["http"] = code
            if args.expect == "old-error":
                require(code == 500 and str(payload.get("code")) == "500",
                        "Expected historical baseline 500; aborted comparison.")
            else:
                require(code == 200, "Generated document unavailable.")
                if args.check_course_exports:
                    check_course_export_descriptions(payload["paths"])
                result.update(parsed_doc(payload))
                # Compare independently launched candidates without retaining raw paths, schemas or examples.
                canonical = json.dumps(payload, sort_keys=True, ensure_ascii=False,
                                       separators=(",", ":")).encode("utf-8")
                result["canonicalDocumentSha256"] = sha(canonical)
                if args.require_dialect:
                    require(result["openapi"] == args.require_dialect, "Unexpected default document dialect.")
                if args.oas30_control:
                    require(result["openapi"].startswith("3.0."), "Explicit 3.0 dialect not honored.")
                again, _, b2 = read_doc(port, "/v3/api-docs")
                require(again == 200 and json.loads(b2) == payload, "Second ordinary read changed document.")
                result["repeatEqual"] = True
        log = (root / "app.log").read_text(errors="replace")
        sig = "NoSuchMethodError" in log and "ControllerAdviceBean.<init>(java.lang.Object)" in log
        require(sig == (args.expect == "old-error"), "Unexpected binary-compatibility log signature.")
        result["legacyLinkageSignature"] = sig
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))


if __name__ == "__main__":
    main()
