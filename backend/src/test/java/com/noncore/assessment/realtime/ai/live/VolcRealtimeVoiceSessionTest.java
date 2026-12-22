package com.noncore.assessment.realtime.ai.live;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.config.AiConfigProperties;
import com.noncore.assessment.service.llm.PromptLoader;
import okhttp3.Request;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletionException;

import static org.junit.jupiter.api.Assertions.*;

class VolcRealtimeVoiceSessionTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @Test
    void negotiatesThenCompletesOneAudioTurn() throws Exception {
        var f = new Fixture();
        var ready = f.connect();
        assertFalse(ready.isDone());
        assertEquals("AG-voice-chat-agent", f.request.url().queryParameter("model"));
        assertEquals("Bearer test-only", f.request.header("Authorization"));

        f.session.sendAudioChunk("AAAAAA==", 16000);
        assertTrue(f.sent.isEmpty());
        f.inbound("{\"type\":\"session.created\"}");
        assertEquals("session.update", f.sent.get(0).path("type").asText());
        assertEquals("pcm16", f.sent.get(0).path("session").path("input_audio_format").asText());
        assertFalse(ready.isDone());
        f.inbound("{\"type\":\"session.updated\"}");
        ready.join();

        f.session.sendActivityStart();
        f.session.sendAudioChunk("AAAAAA==", 16000);
        f.session.sendActivityEnd();
        f.session.sendActivityEnd();
        f.inbound("{\"type\":\"input_audio_buffer.committed\"}");
        f.inbound("{\"type\":\"input_audio_buffer.committed\"}");
        assertEquals(List.of("session.update", "input_audio_buffer.append",
                "input_audio_buffer.commit", "response.create"), types(f.sent));

        f.inbound("{\"type\":\"conversation.item.input_audio_transcription.completed\",\"transcript\":\"Hello\"}");
        f.inbound("{\"type\":\"response.audio_transcript.delta\",\"delta\":\"Try again\"}");
        f.inbound("{\"type\":\"response.audio_transcript.done\",\"transcript\":\"Try again\"}");
        f.inbound("{\"type\":\"response.audio.delta\",\"delta\":\"AAAAAA==\"}");
        f.inbound("{\"type\":\"response.done\",\"response\":{\"status\":\"completed\"}}");
        f.inbound("{\"type\":\"response.done\",\"response\":{\"status\":\"completed\"}}");

        assertEquals(List.of("session_ready", "transcript", "assistant_text",
                "assistant_transcript", "assistant_audio", "turn_complete"), types(f.events));
        assertEquals("audio/pcm;rate=16000", f.events.get(4).path("mimeType").asText());
        f.session.close();
        f.session.close();
        assertEquals(1, f.cancelCount);
    }

    @Test
    void rejectsMissingCredentialBeforeOpeningSocket() {
        var f = new Fixture();
        f.config.getVoice().setApiKey("");
        var ex = assertThrows(CompletionException.class, () -> f.connect().join());
        assertTrue(ex.getCause().getMessage().contains("未配置"));
        assertNull(f.request);
    }

    @Test
    void handshakeFailureDoesNotMarkReady() {
        var f = new Fixture();
        var ready = f.connect();
        f.listener.onFailure(f.socket, new IOException("simulated private detail"), null);
        var ex = assertThrows(CompletionException.class, ready::join);
        assertFalse(ex.getCause().getMessage().contains("simulated private detail"));
        assertTrue(f.events.isEmpty());
        assertEquals(1, f.cancelCount);
    }

    @Test
    void failedTurnDoesNotEmitCompletion() {
        var f = new Fixture();
        f.connect();
        f.inbound("{\"type\":\"session.created\"}");
        f.inbound("{\"type\":\"session.updated\"}");
        f.session.sendActivityStart();
        f.session.sendAudioChunk("AAAAAA==", 16000);
        f.session.sendActivityEnd();
        f.inbound("{\"type\":\"input_audio_buffer.committed\"}");
        f.inbound("{\"type\":\"response.done\",\"response\":{\"status\":\"failed\"}}");
        assertEquals(List.of("session_ready", "error"), types(f.events));
        assertEquals(1, f.cancelCount);
    }

    private static List<String> types(List<JsonNode> messages) {
        return messages.stream().map(node -> node.path("type").asText()).toList();
    }

    private static final class Fixture {
        final AiConfigProperties config = new AiConfigProperties();
        final List<JsonNode> sent = new ArrayList<>();
        final List<JsonNode> events = new ArrayList<>();
        final VolcRealtimeVoiceSession session;
        Request request;
        WebSocketListener listener;
        int cancelCount;
        final WebSocket socket = new WebSocket() {
            @Override public Request request() { return request; }
            @Override public long queueSize() { return 0; }
            @Override public boolean send(String text) {
                try { sent.add(JSON.readTree(text)); return true; }
                catch (IOException e) { throw new AssertionError(e); }
            }
            @Override public boolean send(ByteString bytes) { throw new AssertionError("unexpected binary"); }
            @Override public boolean close(int code, String reason) { return true; }
            @Override public void cancel() { cancelCount++; }
        };

        Fixture() {
            config.getVoice().setApiKey("test-only");
            WebSocketSession browser = (WebSocketSession) Proxy.newProxyInstance(
                    WebSocketSession.class.getClassLoader(), new Class<?>[]{WebSocketSession.class},
                    (methodReceiver, method, args) -> switch (method.getName()) {
                        case "isOpen" -> true;
                        case "sendMessage" -> {
                            events.add(JSON.readTree(((TextMessage) args[0]).getPayload()));
                            yield null;
                        }
                        default -> throw new AssertionError(method.getName());
                    });
            session = new VolcRealtimeVoiceSession(config.getVoice(), new PromptLoader(new DefaultResourceLoader(), config),
                    browser, (r, l) -> { request = r; listener = l; return socket; });
        }

        java.util.concurrent.CompletableFuture<Void> connect() {
            return session.connect("volc/voice-realtime", "both", "en", "");
        }

        void inbound(String message) { listener.onMessage(socket, message); }
    }
}
