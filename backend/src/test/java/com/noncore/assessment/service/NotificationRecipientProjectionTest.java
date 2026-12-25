package com.noncore.assessment.service;

import com.noncore.assessment.controller.NotificationController;
import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.Notification;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.NotificationMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.service.impl.NotificationServiceImpl;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class NotificationRecipientProjectionTest {
    @Test
    void courseAndAssignmentRoutesRetainRecipientSequenceMessageAndEmptyResult() {
        var reads = new ArrayList<Long>();
        var rows = new ArrayList<Notification>();
        var users = oneMethod(UserMapper.class, "selectCourseNotificationRecipientIds", args -> {
            long course = (Long) args[0];
            reads.add(course);
            return course == 7 ? List.of(31L, 21L, 31L) : List.of();
        });
        var courses = oneMethod(CourseMapper.class, "selectCourseById", args ->
                Course.builder().id((Long) args[0]).teacherId(9L).title("示例课程").build());
        var assignments = oneMethod(AssignmentMapper.class, "selectAssignmentById", args ->
                Assignment.builder().id((Long) args[0]).courseId(7L).title("示例任务").build());
        var sink = oneMethod(NotificationMapper.class, "batchInsertNotifications", args -> {
            for (Object n : (List<?>) args[0]) rows.add((Notification) n);
            return ((List<?>) args[0]).size();
        });
        var service = new NotificationServiceImpl(sink, users, courses, assignments, null, null, null, null);
        var controller = new NotificationController(service, null, null);
        // Capture the batch in memory and never commit or publish it.
        TransactionSynchronizationManager.initSynchronization();
        try {
            var sent = Map.of("successCount", 3, "failCount", 0);
            assertEquals(sent, controller.sendCourseNotification(7L, "course_updated", null).getBody().getData());
            assertBatch(rows, "course", 7L, "课程更新", "课程《示例课程》已更新，请查看最新内容");
            rows.clear();
            assertEquals(sent, controller.sendAssignmentNotification(55L, "custom", "自定义内容").getBody().getData());
            assertBatch(rows, "assignment", 55L, "作业通知", "自定义内容");
            rows.clear();
            assertEquals(Map.of("successCount", 0, "failCount", 0, "errors", List.of("接收者列表为空")),
                    controller.sendCourseNotification(8L, "new_lesson", null).getBody().getData());
            assertTrue(rows.isEmpty());
            assertEquals(List.of(7L, 7L, 8L), reads);
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    private static void assertBatch(List<Notification> rows, String type, Long relatedId, String title, String content) {
        assertEquals(List.of(31L, 21L, 31L), rows.stream().map(Notification::getRecipientId).toList());
        for (var n : rows) {
            assertEquals(9L, n.getSenderId());
            assertEquals(title, n.getTitle());
            assertEquals(content, n.getContent());
            assertEquals(type, n.getType());
            assertEquals(type, n.getRelatedType());
            assertEquals(relatedId, n.getRelatedId());
            assertEquals("academic", n.getCategory());
            assertEquals("normal", n.getPriority());
        }
    }

    private static <T> T oneMethod(Class<T> type, String name, Function<Object[], Object> action) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (proxy, method, args) -> {
            assertEquals(name, method.getName());
            return action.apply(args);
        }));
    }
}
