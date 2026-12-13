package com.noncore.assessment.service;

import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.service.impl.AssignmentServiceImpl;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.fail;

class AssignmentReminderTest {
    @Test
    void readsSubmissionMembershipOnceAndPreservesRecipientOrderAndDuplicates() {
        var reads = new AtomicInteger();
        var submissions = mapper(SubmissionMapper.class, "findStudentIdsWithSubmission", args -> {
            reads.incrementAndGet();
            assertEquals(12L, args[0]);
            return List.of(8L, 1L, 5L);
        });
        var notifications = mapper(NotificationService.class, "batchSendNotification", args -> {
            assertEquals(List.of(9L, 4L, 9L), args[0]);
            assertEquals(2L, args[1]);
            assertEquals("作业提醒", args[2]);
            assertEquals("Please submit the assignment.", args[3]);
            assertEquals("assignment", args[4]);
            assertEquals(12L, args[8]);
            return Map.of("successCount", 3, "failCount", 0);
        });
        var service = service(List.of(9L, 1L, 4L, 9L, 5L), submissions, notifications);
        assertEquals(Map.of("successCount", 3, "failCount", 0),
                service.remindUnsubmitted(12L, 2L, "Please submit the assignment."));
        assertEquals(1, reads.get());
    }

    @Test
    void skipsSubmissionLookupForAnEmptyRosterAndDoesNotSendWhenEveryoneHasARecord() {
        var noRead = mapper(SubmissionMapper.class, "findStudentIdsWithSubmission", args -> fail("empty roster"));
        var noSend = mapper(NotificationService.class, "batchSendNotification", args -> fail("no recipients"));
        var zero = Map.of("sent", 0, "failed", 0);
        assertEquals(zero, service(List.of(), noRead, noSend).remindUnsubmitted(12L, 2L, null));
        var submissions = mapper(SubmissionMapper.class, "findStudentIdsWithSubmission", args -> List.of(1L));
        assertEquals(zero, service(List.of(1L), submissions, noSend).remindUnsubmitted(12L, 2L, null));
    }

    private static AssignmentService service(List<Long> roster,
                                              SubmissionMapper submissions, NotificationService notifications) {
        var assignment = new Assignment();
        assignment.setId(12L);
        assignment.setCourseId(7L);
        assignment.setTeacherId(2L);
        assignment.setTitle("Test assignment");
        assignment.setDueDate(LocalDateTime.now().plusDays(1));
        return new AssignmentServiceImpl(
                mapper(AssignmentMapper.class, "selectAssignmentById", args -> assignment),
                submissions,
                mapper(EnrollmentMapper.class, "findActiveStudentIdsByCourse", args -> {
                    assertEquals(7L, args[0]);
                    return roster;
                }),
                notifications, null);
    }

    private static <T> T mapper(Class<T> type, String expectedMethod, Function<Object[], Object> f) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> {
                    assertEquals(expectedMethod, method.getName());
                    return f.apply(args);
                }));
    }
}
