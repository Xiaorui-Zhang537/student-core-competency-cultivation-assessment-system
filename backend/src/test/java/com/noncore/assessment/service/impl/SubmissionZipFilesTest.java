package com.noncore.assessment.service.impl;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;

class SubmissionZipFilesTest {
    @TempDir Path dir;

    @Test
    void generatedNamesCannotHideLaterEntriesOrDuplicateTheLegacyFile() throws Exception {
        var out = new ByteArrayOutputStream();
        String first = Files.writeString(dir.resolve("first"), "a").toString();
        String second = Files.writeString(dir.resolve("second"), "b").toString();
        String third = Files.writeString(dir.resolve("third"), "c").toString();
        try (var zip = new ZipOutputStream(out)) {
            var files = new SubmissionZipFiles(zip);
            files.add(dir.resolve("missing").toString(), "essay");
            files.add(dir.toString(), "essay");
            files.add(first, "../essay");
            files.add(second, "essay(1)");
            files.add(third, "folder\\essay");
            files.addLegacy(first, "copy");
        }
        assertEquals(Map.of("files/essay", "a", "files/essay(1)", "b", "files/essay(2)", "c"), read(out));
    }

    @Test
    void differentLegacyFileSurvivesNameCollision() throws Exception {
        var out = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(out)) {
            var files = new SubmissionZipFiles(zip);
            files.add(Files.writeString(dir.resolve("first"), "new").toString(), "正文");
            files.addLegacy(Files.writeString(dir.resolve("正文"), "legacy").toString(), null);
        }
        assertEquals(Map.of("files/正文", "new", "files/正文(1)", "legacy"), read(out));
    }

    @Test
    void failedWriteCannotBeReportedAsASuccessfulAttachment() throws Exception {
        String file = Files.writeString(dir.resolve("source"), "synthetic").toString();
        try (var zip = new ZipOutputStream(new ByteArrayOutputStream()) {
            @Override public void write(byte[] buffer, int offset, int length) throws IOException {
                throw new IOException("simulated write failure");
            }
        }) {
            var files = new SubmissionZipFiles(zip);
            assertThrows(IOException.class, () -> files.add(file, "essay"));
        }
    }

    private static Map<String, String> read(ByteArrayOutputStream out) throws IOException {
        var entries = new HashMap<String, String>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(out.toByteArray()))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                assertNull(entries.put(entry.getName(), new String(zip.readAllBytes(), StandardCharsets.UTF_8)));
            }
        }
        return entries;
    }
}
