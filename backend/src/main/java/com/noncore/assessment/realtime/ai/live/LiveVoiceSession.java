package com.noncore.assessment.realtime.ai.live;

import java.util.concurrent.CompletableFuture;

/** The lifecycle shared by the WebSocket handler and its voice providers. */
public interface LiveVoiceSession extends AutoCloseable {
    CompletableFuture<Void> connect(String model, String mode, String locale, String scenario);
    void sendAudioChunk(String pcm16Base64, Integer sampleRate);
    void sendActivityStart();
    void sendActivityEnd();

    @Override
    void close();
}
