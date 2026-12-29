package com.noncore.assessment.service;

import com.noncore.assessment.entity.Notification;
import com.noncore.assessment.mapper.NotificationMapper;
import com.noncore.assessment.realtime.NotificationSseService;
import com.noncore.assessment.service.impl.NotificationServiceImpl;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class NotificationBatchCommitTest {
    private final List<String> published = new ArrayList<>();
    private NotificationServiceImpl service;

    @BeforeEach
    void begin() throws ReflectiveOperationException {
        NotificationMapper mapper = (NotificationMapper) Proxy.newProxyInstance(
                NotificationMapper.class.getClassLoader(), new Class<?>[]{NotificationMapper.class},
                (proxy, method, args) -> {
                    if (!method.getName().equals("batchInsertNotifications")) {
                        throw new AssertionError("Unexpected mapper method: " + method.getName());
                    }
                    List<?> rows = (List<?>) args[0];
                    for (int i = 0; i < rows.size(); i++) ((Notification) rows.get(i)).setId(101L + i);
                    return rows.size();
                });
        CacheService cache = new CacheService() {
            public <T> Optional<T> get(String key, Class<T> type) { throw new AssertionError(key); }
            public void set(String key, Object value, long ttl) { throw new AssertionError(key); }
            public void delete(String key) {
                published.add(key);
                if (key.endsWith(":2002")) throw new IllegalStateException("test cache failure");
            }
        };
        service = new NotificationServiceImpl(mapper, null, null, null, null, cache, null, null, null);
        var emitter = NotificationServiceImpl.class.getDeclaredField("sseService");
        emitter.setAccessible(true);
        emitter.set(service, new NotificationSseService() {
            @Override public void sendToUser(Long user, String event, Object payload) {
                published.add(user + ":" + event + ":" +
                        (payload instanceof Notification n ? n.getId() : payload));
            }
        });
        TransactionSynchronizationManager.initSynchronization();
    }

    @AfterEach
    void end() {
        TransactionSynchronizationManager.clearSynchronization();
    }

    @Test
    void broadcastsPersistedIdsOnlyAfterCommitEvenIfOneCacheDeleteFails() {
        assertEquals(Map.of("successCount", 2, "failCount", 0), sendBatch());
        assertTrue(published.isEmpty());
        TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);

        assertEquals(List.of("notification:unread_count:2002", "2002:new:101", "2002:stats:refresh",
                "notification:unread_count:2003", "2003:new:102", "2003:stats:refresh"), published);
    }

    @Test
    void doesNotBroadcastOnRollback() {
        sendBatch();
        TransactionSynchronizationManager.getSynchronizations().forEach(sync ->
                sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
        assertTrue(published.isEmpty());
    }

    private Map<String, Object> sendBatch() {
        return service.batchSendNotification(List.of(2002L, 2003L), 9L, "Test", "Test",
                "assignment", "assignment", "normal", "assignment", 1058L);
    }
}
