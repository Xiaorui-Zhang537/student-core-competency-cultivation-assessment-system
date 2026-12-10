import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.realtime.NotificationSseService;
import org.springframework.util.ReflectionUtils;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

final class StucoreNotificationSmoke extends NotificationSseService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final List<SseEmitter> created = new CopyOnWriteArrayList<>();

    @Override public SseEmitter register(Long userId) {
        var emitter = super.register(userId);
        created.add(emitter);
        return emitter;
    }

    void check(HttpClient http, int port, long userId, String accessToken) throws Exception {
        var reads = Executors.newSingleThreadExecutor();
        try (var first = open(http, port, accessToken); var second = open(http, port, accessToken)) {
            first.expect(reads, "connected", "ok");
            second.expect(reads, "connected", "ok");
            countEventually(userId, 2);
            sendToUser(userId, "new", Map.of("id", 1, "title", "Synthetic course notification"));
            first.expectNotice(reads, 1);
            second.expectNotice(reads, 1);

            // Graceful stream completion, equivalent to a normal server close; not a network fault injection.
            created.get(0).complete();
            first.expectEnd(reads);
            first.close();
            countEventually(userId, 1);

            try (var reconnected = open(http, port, accessToken)) {
                reconnected.expect(reads, "connected", "ok");
                countEventually(userId, 2);
                sendToUser(userId, "new", Map.of("id", 2, "title", "Synthetic course notification"));
                second.expectNotice(reads, 2);
                reconnected.expectNotice(reads, 2);

                // End-of-stream immediately after the second notification rules out duplicates.
                created.get(1).complete();
                created.get(2).complete();
                second.expectEnd(reads);
                reconnected.expectEnd(reads);
                countEventually(userId, 0);
            }
            System.out.println("PASS notification stream: two tabs, normal completion, reconnect and exactly-once fixture delivery");
        } finally {
            created.forEach(SseEmitter::complete);
            reads.shutdownNow();
            if (!reads.awaitTermination(5, TimeUnit.SECONDS)) throw new AssertionError("notification test reader did not stop");
        }
    }

    private void countEventually(long userId, int expected) throws Exception {
        var field = java.util.Objects.requireNonNull(ReflectionUtils.findField(NotificationSseService.class, "userEmitters"));
        ReflectionUtils.makeAccessible(field);
        var registrations = (Map<?, ?>) ReflectionUtils.getField(field, this);
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        int actual;
        do {
            var streams = (Collection<?>) registrations.get(userId);
            actual = streams == null ? 0 : streams.size();
            if (actual == expected && (expected != 0 || streams == null)) return;
            Thread.sleep(20);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("active notification streams: expected " + expected + ", got " + actual);
    }

    private static Link open(HttpClient http, int port, String accessToken) throws Exception {
        var req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/notifications/stream"))
                .header("Authorization", "Bearer " + accessToken)
                .header("Accept", "text/event-stream").timeout(Duration.ofSeconds(10)).GET().build();
        var response = http.send(req, HttpResponse.BodyHandlers.ofInputStream());
        if (response.statusCode() != 200 || !response.headers().firstValue("Content-Type").orElse("")
                .startsWith("text/event-stream")) {
            response.body().close();
            throw new AssertionError("normal notification stream failed: HTTP " + response.statusCode());
        }
        return new Link(response.body());
    }

    private record Frame(String name, String data) {}

    private static final class Link implements AutoCloseable {
        private final InputStream raw;
        private final BufferedReader lines;

        private Link(InputStream raw) {
            this.raw = raw;
            this.lines = new BufferedReader(new InputStreamReader(raw, StandardCharsets.UTF_8));
        }

        private Frame next(ExecutorService executor) throws Exception {
            Callable<Frame> read = () -> {
                String event = "";
                var data = new ArrayList<String>();
                for (String line; (line = lines.readLine()) != null;) {
                    if (line.isEmpty()) {
                        if (!data.isEmpty()) return new Frame(event, String.join("\n", data));
                        event = "";
                    } else if (line.startsWith("event:")) event = value(line);
                    else if (line.startsWith("data:")) data.add(value(line));
                }
                if (!data.isEmpty()) throw new AssertionError("truncated test notification");
                return null;
            };
            var result = executor.submit(read);
            try {
                return result.get(5, TimeUnit.SECONDS);
            } catch (java.util.concurrent.TimeoutException timeout) {
                raw.close();
                result.cancel(true);
                throw new AssertionError("timed out waiting for a normal notification frame", timeout);
            }
        }

        private static String value(String line) {
            String value = line.substring(line.indexOf(':') + 1);
            return value.startsWith(" ") ? value.substring(1) : value;
        }

        private void expect(ExecutorService reads, String name, String data) throws Exception {
            StucoreSubmissionJdbc.eq(next(reads), new Frame(name, data));
        }

        private void expectNotice(ExecutorService reads, int id) throws Exception {
            var frame = next(reads);
            if (frame == null) throw new AssertionError("notification stream closed early");
            StucoreSubmissionJdbc.eq(frame.name(), "new");
            var notice = JSON.readTree(frame.data());
            StucoreSubmissionJdbc.eq(notice.path("id").asInt(), id);
            StucoreSubmissionJdbc.eq(notice.path("title").asText(), "Synthetic course notification");
        }

        private void expectEnd(ExecutorService reads) throws Exception {
            StucoreSubmissionJdbc.eq(next(reads), null);
        }

        @Override public void close() throws Exception {
            raw.close();
        }
    }
}
