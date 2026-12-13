package com.noncore.assessment.realtime.ai.live;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.config.AiConfigProperties;
import com.noncore.assessment.service.llm.PromptLoader;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** Reconstructs the configured Volcengine edge gateway's JSON Realtime protocol. */
public final class VolcRealtimeVoiceSession implements LiveVoiceSession {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final int SAMPLE_RATE = 16000;
    private static final int MAX_CHUNK_CHARS = 128 * 1024;
    private static final long MAX_QUEUED_BYTES = 256 * 1024;
    private static final OkHttpClient DIRECT = new OkHttpClient.Builder()
            .proxy(Proxy.NO_PROXY).followRedirects(false).pingInterval(30, TimeUnit.SECONDS).build();

    private enum Phase { NEW, CONNECTING, CONFIGURING, READY, RECORDING, COMMITTING, RESPONDING, CLOSED }

    private final AiConfigProperties.VoiceConfig voice;
    private final PromptLoader prompts;
    private final WebSocketSession client;
    private final WebSocket.Factory transport;
    private final CompletableFuture<Void> ready = new CompletableFuture<>();
    private Phase phase = Phase.NEW;
    private WebSocket upstream;
    private boolean hasAudio;
    private boolean audioOutput;
    private boolean audioOnly;

    public VolcRealtimeVoiceSession(AiConfigProperties config, PromptLoader prompts, WebSocketSession client) {
        this(config.getVoice(), prompts, client, transport(config.getProxy()));
    }

    VolcRealtimeVoiceSession(AiConfigProperties.VoiceConfig voice, PromptLoader prompts,
                             WebSocketSession client, WebSocket.Factory transport) {
        this.voice = voice;
        this.prompts = prompts;
        this.client = client;
        this.transport = transport;
    }

    private static WebSocket.Factory transport(AiConfigProperties.ProxyConfig proxy) {
        if (proxy == null || !proxy.isEnabled() || !proxy.isAlwaysUseProxy()) return DIRECT;
        var kind = "SOCKS".equalsIgnoreCase(proxy.getType()) ? Proxy.Type.SOCKS : Proxy.Type.HTTP;
        return DIRECT.newBuilder().proxy(new Proxy(kind,
                InetSocketAddress.createUnresolved(proxy.getHost(), proxy.getPort()))).build();
    }

    @Override
    public synchronized CompletableFuture<Void> connect(String model, String mode, String locale, String scenario) {
        if (phase != Phase.NEW) return CompletableFuture.failedFuture(new IllegalStateException("语音会话不能重复连接"));
        try {
            if (!"volc/voice-realtime".equals(model)) throw new IllegalArgumentException("不支持该实时语音模型");
            if (voice.getApiKey() == null || voice.getApiKey().isBlank()) {
                ready.completeExceptionally(new IllegalStateException("火山边缘网关语音 API Key 未配置"));
                close();
                return ready;
            }
            HttpUrl url = gatewayUrl(voice.getWsBaseUrl());
            audioOnly = "audio".equalsIgnoreCase(mode);
            audioOutput = !"text".equalsIgnoreCase(mode);
            String instructions = prompts.loadSystemPrompt("classpath:/prompts/speaking_practice_system_prompt.v1.txt")
                    + (locale == null || locale.isBlank() ? "" : "\n语言偏好: " + locale)
                    + (scenario == null || scenario.isBlank() ? "" : "\n训练场景: " + scenario);
            Map<String, ?> settings = Map.of(
                    "modalities", audioOnly ? List.of("audio") : List.of("text", "audio"),
                    "instructions", instructions,
                    "voice", voice.getVoiceType(),
                    "input_audio_format", "pcm16",
                    "output_audio_format", "pcm16",
                    "output_audio_sample_rate", SAMPLE_RATE,
                    "input_audio_transcription", Map.of("model", "any"));
            Request request = new Request.Builder().url(url)
                    .header("Authorization", "Bearer " + voice.getApiKey().strip()).build();
            phase = Phase.CONNECTING;
            ready.orTimeout(25, TimeUnit.SECONDS).whenComplete((ok, error) -> {
                if (error != null) close();
            });
            upstream = transport.newWebSocket(request, new GatewayListener(settings));
        } catch (RuntimeException ex) {
            // Do not expose URL, credential, prompts, or third-party errors to clients.
            ready.completeExceptionally(new IllegalStateException("火山实时语音初始化失败"));
            close();
        }
        return ready;
    }

    private static HttpUrl gatewayUrl(String configuredUrl) {
        if (configuredUrl == null || !configuredUrl.startsWith("wss://")) throw new IllegalArgumentException();
        HttpUrl url = HttpUrl.get("https://" + configuredUrl.substring(6));
        if (!"ai-gateway.vei.volces.com".equals(url.host()) || url.port() != 443
                || !"/v1/realtime".equals(url.encodedPath()) || url.query() != null || url.fragment() != null
                || !url.username().isEmpty() || !url.password().isEmpty()) throw new IllegalArgumentException();
        return url.newBuilder().addQueryParameter("model", "AG-voice-chat-agent").build();
    }

    @Override
    public synchronized void sendAudioChunk(String pcm16Base64, Integer sampleRate) {
        if (phase != Phase.RECORDING) return;
        if (pcm16Base64 == null || pcm16Base64.isBlank() || pcm16Base64.length() > MAX_CHUNK_CHARS
                || (sampleRate != null && sampleRate != SAMPLE_RATE)) {
            fail("实时语音需要 16 kHz PCM16 音频");
            return;
        }
        try {
            if ((Base64.getDecoder().decode(pcm16Base64).length & 1) != 0) throw new IllegalArgumentException();
        } catch (IllegalArgumentException ex) {
            fail("实时语音音频格式无效");
            return;
        }
        hasAudio = send(Map.of("type", "input_audio_buffer.append", "audio", pcm16Base64)) || hasAudio;
    }

    @Override
    public synchronized void sendActivityStart() {
        if (phase == Phase.READY) {
            hasAudio = false;
            phase = Phase.RECORDING;
        }
    }

    @Override
    public synchronized void sendActivityEnd() {
        if (phase != Phase.RECORDING) return;
        if (!hasAudio) {
            phase = Phase.READY;
            emit(Map.of("type", "error", "code", "VOLC_EMPTY_AUDIO", "message", "未收到本轮录音"));
            return;
        }
        phase = Phase.COMMITTING;
        send(Map.of("type", "input_audio_buffer.commit"));
    }

    private boolean send(Map<String, ?> event) {
        try {
            if (upstream != null && upstream.queueSize() <= MAX_QUEUED_BYTES
                    && upstream.send(JSON.writeValueAsString(event))) return true;
        } catch (IOException | RuntimeException ignored) {
            // Report a stable error below, without logging any audio or credentials.
        }
        fail("火山实时语音发送失败");
        return false;
    }

    private void emit(Map<String, ?> event) {
        try {
            synchronized (client) {
                if (client.isOpen()) client.sendMessage(new TextMessage(JSON.writeValueAsString(event)));
            }
        } catch (IOException | RuntimeException ex) {
            close();
        }
    }

    private void fail(String message) {
        if (phase == Phase.CLOSED) return;
        boolean started = ready.isDone() && !ready.isCompletedExceptionally();
        if (started) emit(Map.of("type", "error", "code", "VOLC_VOICE_FAILED", "message", message));
        if (!started) ready.completeExceptionally(new IllegalStateException(message));
        close();
    }

    @Override
    public synchronized void close() {
        if (phase == Phase.CLOSED) return;
        phase = Phase.CLOSED;
        if (upstream != null) upstream.cancel();
        ready.completeExceptionally(new IllegalStateException("火山实时语音会话已关闭"));
    }

    private final class GatewayListener extends WebSocketListener {
        private final Map<String, ?> settings;

        GatewayListener(Map<String, ?> settings) { this.settings = settings; }

        @Override
        public void onMessage(WebSocket socket, String message) {
            synchronized (VolcRealtimeVoiceSession.this) {
                if (phase == Phase.CLOSED || upstream != socket) return;
                try {
                    JsonNode node = JSON.readTree(message);
                    switch (node.path("type").asText()) {
                        case "session.created" -> {
                            if (phase != Phase.CONNECTING) return;
                            phase = Phase.CONFIGURING;
                            send(Map.of("type", "session.update", "session", settings));
                        }
                        case "session.updated" -> {
                            if (phase != Phase.CONFIGURING) return;
                            phase = Phase.READY;
                            emit(Map.of("type", "session_ready"));
                            ready.complete(null);
                        }
                        case "input_audio_buffer.committed" -> {
                            if (phase != Phase.COMMITTING) return;
                            phase = Phase.RESPONDING;
                            send(Map.of("type", "response.create"));
                        }
                        case "conversation.item.input_audio_transcription.completed" -> {
                            if (phase == Phase.COMMITTING || phase == Phase.RESPONDING)
                                emitText(node, "transcript", "transcript", "text", true);
                        }
                        case "response.audio_transcript.delta" -> {
                            if (phase == Phase.RESPONDING && !audioOnly)
                                emitText(node, "assistant_text", "delta", "delta", false);
                        }
                        case "response.audio_transcript.done" -> {
                            if (phase == Phase.RESPONDING && !audioOnly)
                                emitText(node, "assistant_transcript", "transcript", "text", true);
                        }
                        case "response.audio.delta" -> {
                            if (phase == Phase.RESPONDING && audioOutput && node.path("delta").isTextual())
                                emit(Map.of("type", "assistant_audio", "pcm16Base64", node.path("delta").asText(),
                                        "mimeType", "audio/pcm;rate=" + SAMPLE_RATE));
                        }
                        case "response.done" -> {
                            if (phase != Phase.RESPONDING) return;
                            String status = node.path("response").path("status").asText();
                            if ("completed".equals(status)) {
                                phase = Phase.READY;
                                emit(Map.of("type", "turn_complete"));
                            } else {
                                fail("火山实时语音未完成本轮回复");
                            }
                        }
                        case "error" -> fail("火山实时语音网关拒绝了本次请求");
                        default -> { }
                    }
                } catch (IOException | RuntimeException ex) {
                    fail("火山实时语音网关响应无法解析");
                }
            }
        }

        private void emitText(JsonNode node, String type, String field, String outputField, boolean isFinal) {
            String value = node.path(field).asText("");
            if (!value.isBlank()) emit(Map.of("type", type, outputField, value, "isFinal", isFinal));
        }

        @Override
        public void onFailure(WebSocket socket, Throwable error, Response response) {
            synchronized (VolcRealtimeVoiceSession.this) { fail("火山实时语音连接失败"); }
        }

        @Override
        public void onClosing(WebSocket socket, int code, String reason) {
            synchronized (VolcRealtimeVoiceSession.this) { fail("火山实时语音连接已断开"); }
        }
    }
}
