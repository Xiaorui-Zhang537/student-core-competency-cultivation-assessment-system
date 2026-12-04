import java.lang.reflect.Proxy;
import java.time.LocalDateTime;
import java.util.Objects;
import java.util.function.BiFunction;
import com.noncore.assessment.dto.request.SubmissionRequest;
import com.noncore.assessment.entity.Assignment;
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
    var assignment = Assignment.builder().id(7L).status("published").dueDate(LocalDateTime.now().plusDays(1)).build();
    Submission[] stored = {null};
    int[] writes = {0, 0, 0}; // insert, update, assignment count
    var assignments = fake(AssignmentMapper.class, (name, a) -> switch (name) {
      case "selectAssignmentById" -> { eq(a[0], 7L); yield assignment; }
      case "updateSubmissionCount" -> { eq(a[0], 7L); eq(a[1], 1); yield ++writes[2]; }
      default -> throw new AssertionError(name);
    });
    var submissions = fake(SubmissionMapper.class, (name, a) -> switch (name) {
      case "selectByAssignmentAndStudent" -> { eq(a[0], 7L); eq(a[1], 9L); yield stored[0]; }
      case "insertSubmission" -> { stored[0] = (Submission) a[0]; stored[0].setId(13L); yield ++writes[0]; }
      case "updateSubmission" -> { eq(((Submission)a[0]).getId(), 13L); yield ++writes[1]; }
      default -> throw new AssertionError(name);
    });
    var grades = fake(GradeMapper.class, (name, a) -> {
      eq(name, "selectByStudentAndAssignment"); eq(a[0], 9L); eq(a[1], 7L); return null;
    });
    var service = new SubmissionServiceImpl(submissions, assignments, null, grades, null, null, null);
    var request = new SubmissionRequest();
    request.setContent("synthetic first submission");
    var first = service.submitAssignment(7L,9L,request);
    eq(first.getId(),13L); eq(first.getStatus(),"submitted"); eq(first.getSubmissionCount(),1);
    eq(first.getContent(),"synthetic first submission");
    eq(writes[0],1); eq(writes[1],0); eq(writes[2],1);
    System.out.println("PASS first submission: one insert and one assignment counter increment");
    request.setContent("synthetic resubmission");
    var next = service.submitAssignment(7L,9L,request);
    eq(next.getId(),13L); eq(next.getSubmissionCount(),2); eq(next.getContent(),"synthetic resubmission");
    eq(writes[0],1); eq(writes[1],1); eq(writes[2],1);
    System.out.println("PASS valid resubmission: one update and no new assignment count");
    assignment.setDueDate(LocalDateTime.now().minusDays(1));
    try { service.submitAssignment(7L,9L,request); throw new AssertionError("expired submission accepted"); }
    catch (BusinessException e) { eq(e.getCode(),ErrorCode.ASSIGNMENT_EXPIRED.getCode()); }
    eq(writes[0],1); eq(writes[1],1); eq(writes[2],1);
    System.out.println("PASS expired submission: rejected before a write");
  }
}
