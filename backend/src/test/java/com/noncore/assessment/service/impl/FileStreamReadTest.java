package com.noncore.assessment.service.impl;

import com.noncore.assessment.entity.FileRecord;
import com.noncore.assessment.mapper.FileRecordMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Random;

import static org.junit.jupiter.api.Assertions.*;

class FileStreamReadTest {
    @TempDir Path directory;
    private static final long FILE = 47L, OWNER = 2001L;
    private final byte[] bytes = new byte[2 * 1024 * 1024];
    private FileStorageServiceImpl service;
    private int increments;

    @BeforeEach
    void ownFixture() throws IOException {
        new Random(627).nextBytes(bytes);
        Path path = Files.write(directory.resolve("fixture.bin"), bytes);
        var file = new FileRecord();
        file.setUploaderId(OWNER);
        file.setFilePath(path.toString());
        var records = (FileRecordMapper) Proxy.newProxyInstance(FileRecordMapper.class.getClassLoader(),
                new Class<?>[]{FileRecordMapper.class}, (proxy, method, args) -> {
                    assertEquals(FILE, args[0]);
                    return switch (method.getName()) {
                        case "selectFileRecordById" -> file;
                        case "incrementDownloadCount" -> ++increments;
                        default -> throw new AssertionError(method.getName());
                    };
                });
        service = new FileStorageServiceImpl(records, null);
    }

    @Test
    void readsCanonicalSmallRangesWithActualFileSize() {
        for (int start : new int[]{0, 900123, bytes.length - 4096}) {
            String end = start == bytes.length - 4096 ? "" : Integer.toString(start + 4095);
            var read = service.readForStream(FILE, OWNER, "bytes=" + start + "-" + end);
            assertEquals(start, read.start());
            assertEquals(bytes.length, read.total());
            assertArrayEquals(Arrays.copyOfRange(bytes, start, start + 4096), read.body());
        }
        assertEquals(3, increments);
    }

    @Test
    void wideAndWholeRangesRetainFullInputForTheOriginalControllerParser() {
        for (String header : new String[]{null, "bytes=0-", "bytes=12-1048588"}) {
            var read = service.readForStream(FILE, OWNER, header);
            assertEquals(-1, read.start());
            assertEquals(bytes.length, read.total());
            assertArrayEquals(bytes, read.body());
        }
        assertArrayEquals(bytes, service.downloadFile(FILE, OWNER));
        assertEquals(4, increments);
    }
}
