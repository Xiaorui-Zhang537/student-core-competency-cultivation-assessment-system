package com.noncore.assessment.service.file;

import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DocumentTextExtractorTest {
    @Test
    void concurrentMixedDocumentsKeepContentAndStreamsSeparate() throws Exception {
        var extractor = new DocumentTextExtractor();
        var executor = Executors.newFixedThreadPool(4);
        try {
            List<Callable<String>> work = new ArrayList<>();
            List<String> expected = new ArrayList<>();
            for (int i = 0; i < 24; i++) {
                boolean word = i % 3 == 0;
                String text = "synthetic course fixture " + i + " end";
                byte[] document = word ? wordDocument(text) : text.getBytes(StandardCharsets.UTF_8);
                expected.add(text);
                work.add(() -> {
                    AtomicBoolean closed = new AtomicBoolean();
                    var input = new ByteArrayInputStream(document) {
                        @Override public void close() { closed.set(true); }
                    };
                    String actual = extractor.extractText(input, word ? "work.docx" : "work.txt",
                            word ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "text/plain");
                    assertTrue(closed.get(), "caller stream must still close");
                    return actual.trim();
                });
            }
            var results = executor.invokeAll(work);
            for (int i = 0; i < results.size(); i++) {
                assertEquals(expected.get(i), results.get(i).get(), "independent request " + i);
            }
        } finally {
            executor.shutdownNow();
        }
    }

    private byte[] wordDocument(String text) throws Exception {
        try (var doc = new XWPFDocument(); var out = new ByteArrayOutputStream()) {
            doc.createParagraph().createRun().setText(text);
            doc.write(out);
            return out.toByteArray();
        }
    }
}
