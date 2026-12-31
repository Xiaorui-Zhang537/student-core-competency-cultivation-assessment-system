package com.noncore.assessment.service.impl;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** 每次提交导出单独分配文件名，兼容旧的单附件字段。 */
final class SubmissionZipFiles {
    private final ZipOutputStream zip;
    private final Map<String, Integer> nextSuffix = new HashMap<>();
    private final Set<Path> included = new HashSet<>();

    SubmissionZipFiles(ZipOutputStream zip) {
        this.zip = zip;
    }

    void add(String location, String name) throws IOException {
        write(location, name, false);
    }

    void addLegacy(String location, String name) throws IOException {
        write(location, name, true);
    }

    private void write(String location, String name, boolean legacy) throws IOException {
        if (location == null || location.isBlank()) return;
        Path file;
        try {
            file = Path.of(location);
        } catch (InvalidPathException ignored) {
            return;
        }
        if (!Files.isRegularFile(file) || !Files.isReadable(file)) return;
        if (legacy && included.contains(file)) return;
        if (legacy && name == null) name = file.getFileName().toString();

        // 先打开再创建条目。写入中途失败时让调用方终止导出，避免交付截断的文件。
        try (var input = Files.newInputStream(file)) {
            zip.putNextEntry(new ZipEntry("files/" + reserveName(name)));
            input.transferTo(zip);
            zip.closeEntry();
            included.add(file);
        }
    }

    private String reserveName(String raw) {
        String base = raw == null ? "" : raw.trim().replace('\\', '/');
        base = base.substring(base.lastIndexOf('/') + 1).replace('\0', '_');
        while (base.contains("..")) base = base.replace("..", "_");
        if (base.isBlank() || base.equals(".")) base = "unknown";
        int suffix = nextSuffix.getOrDefault(base, 0);
        String candidate;
        do {
            candidate = suffix == 0 ? base : base + "(" + suffix + ")";
            suffix++;
        } while (nextSuffix.containsKey(candidate));
        nextSuffix.put(base, suffix);
        nextSuffix.putIfAbsent(candidate, 1);
        return candidate;
    }
}
