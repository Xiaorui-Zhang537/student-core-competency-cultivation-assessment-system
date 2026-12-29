import java.lang.reflect.Proxy;
import java.time.LocalDateTime;
import java.util.Objects;
import java.util.function.BiFunction;
import com.noncore.assessment.dto.request.SubmissionRequest;
import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.service.impl.SubmissionServiceImpl;

class StucoreSubmissionSmoke {
  static <T> T fake(Class<T> type, BiFunction<String, Object[], Object> rule) {
    return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
        (p, m, a) -> rule.apply(m.getName(), a)));
  }
  static void eq(Object got, Object expected) {
    if (!Objects.equals(got, expected)) throw new AssertionError("expected " + expected + ", got " + got);
  }
  public static void main(String[] args) {
    checkSubmissionFlow("JSON", (service, content) -> {
      var request = new SubmissionRequest();
      request.setContent(content);
      return service.submitAssignment(7L, 9L, request);
    });
    checkSubmissionFlow("multipart without attachment",
        (service, content) -> service.submitAssignment(7L, 9L, content, null));
  }
  static void expectExpired(SubmissionServiceImpl service,
                            BiFunction<SubmissionServiceImpl, String, Submission> submit) {
    try {
      submit.apply(service, "synthetic rejected submission");
      throw new AssertionError("expired submission accepted");
    } catch (BusinessException e) {
      eq(e.getCode(), ErrorCode.ASSIGNMENT_EXPIRED.getCode());
    }
  }
  static void checkSubmissionFlow(String label, BiFunction<SubmissionServiceImpl, String, Submission> submit) {
    System.out.println("Checking " + label);
    var now = LocalDateTime.now();
    var assignment = Assignment.builder().id(7L).status("published")
        .dueDate(now.plusDays(1)).allowLate(false).build();
    var grade = Grade.builder().status("published").build();
    Submission[] stored = {null};
    int[] writes = {0, 0, 0}; // insert, update, assignment count
    var assignments = fake(AssignmentMapper.class, (name, a) -> switch (name) {
      case "selectAssignmentById" -> { eq(a[0], 7L); yield assignment; }
      case "updateSubmissionCount" -> { eq(a[0], 7L); eq(a[1], 1); yield ++writes[2]; }
      default -> throw new AssertionError(name);
    });
    var submissions = fake(SubmissionMapper.class, (name, a) -> switch (name) {
      case "selectByAssignmentAndStudent" -> { eq(a[0], 7L); eq(a[1], 9L); yield stored[0]; }
      case "selectSubmissionStateForUpdate" -> { eq(a[0], 13L); yield stored[0]; }
      case "insertSubmission" -> { stored[0] = (Submission) a[0]; stored[0].setId(13L); yield ++writes[0]; }
      case "updateSubmission" -> { eq(((Submission)a[0]).getId(), 13L); yield ++writes[1]; }
      default -> throw new AssertionError(name);
    });
    var grades = fake(GradeMapper.class, (name, a) -> {
      eq(name, "selectByStudentAndAssignment"); eq(a[0], 9L); eq(a[1], 7L);
      return grade;
    });
    var service = new SubmissionServiceImpl(submissions, assignments, null, grades, null, null, null);
    var first = submit.apply(service, "synthetic first submission");
    eq(first.getId(),13L); eq(first.getStatus(),"submitted"); eq(first.getSubmissionCount(),1);
    eq(first.getContent(),"synthetic first submission");
    eq(writes[0],1); eq(writes[1],0); eq(writes[2],1);
    System.out.println("PASS first submission: one insert and one assignment counter increment");
    var next = submit.apply(service, "synthetic resubmission");
    eq(next.getId(),13L); eq(next.getSubmissionCount(),2); eq(next.getContent(),"synthetic resubmission");
    eq(writes[0],1); eq(writes[1],1); eq(writes[2],1);
    System.out.println("PASS valid resubmission: one update and no new assignment count");
    assignment.setDueDate(now.minusDays(1));
    expectExpired(service, submit);
    eq(writes[0],1); eq(writes[1],1); eq(writes[2],1);
    System.out.println("PASS expired submission: rejected before a write");

    grade.setResubmitUntil(now.plusDays(1));
    expectExpired(service, submit);
    eq(writes[0],1); eq(writes[1],1); eq(writes[2],1);
    eq(stored[0].getContent(), "synthetic resubmission");
    System.out.println("PASS a non-returned grade does not extend the deadline");

    grade.setStatus("returned");
    grade.setAllowResubmit(true);
    var returned = submit.apply(service, "synthetic returned resubmission");
    eq(returned.getId(), 13L); eq(returned.getStatus(), "submitted"); eq(returned.getSubmissionCount(), 3);
    eq(returned.getIsLate(), false); eq(returned.getContent(), "synthetic returned resubmission");
    eq(writes[0],1); eq(writes[1],2); eq(writes[2],1);
    System.out.println("PASS returned work before its new deadline: updated in place and not late");

    grade.setResubmitUntil(now.minusHours(1));
    expectExpired(service, submit);
    eq(writes[0],1); eq(writes[1],2); eq(writes[2],1);
    eq(stored[0].getSubmissionCount(), 3);
    eq(stored[0].getContent(), "synthetic returned resubmission");
    System.out.println("PASS returned work after its new deadline: rejected before a write");
  }
}
