// Offline contract observation: compile alongside the exact production DTO; synthetic data only.
import static com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL;
import com.fasterxml.jackson.databind.*;
import com.noncore.assessment.dto.response.StudentDashboardResponse;
import java.util.List;

public class VerifyDashboardContract {
  public static void main(String[] args) throws Exception {
    ObjectMapper mapper = new ObjectMapper().setSerializationInclusion(NON_NULL);
    var zeroStats = StudentDashboardResponse.Stats.builder().build();
    var empty = StudentDashboardResponse.builder().stats(zeroStats)
      .recentCourses(List.of()).pendingAssignments(List.of()).recentGrades(List.of()).build();
    var sparse = StudentDashboardResponse.builder().stats(zeroStats)
      .recentCourses(List.of(StudentDashboardResponse.RecentCourseDto.builder().id(42L).build()))
      .recentGrades(List.of(StudentDashboardResponse.RecentGradeDto.builder().assignmentTitle("Example").build())).build();
    var a=mapper.readTree(mapper.writeValueAsBytes(empty));
    var b=mapper.readTree(mapper.writeValueAsBytes(sparse));
    if (a.get("stats").size()!=7 || !a.get("stats").get("overallProgress").isNumber() || !a.get("pendingAssignments").isEmpty()
     || a.has("recentNotifications") || b.has("pendingAssignments") || b.get("recentCourses").get(0).has("title")
     || !b.get("recentCourses").get(0).get("progress").isNumber() || b.get("recentGrades").get(0).has("score")) throw new AssertionError();
    System.out.println(mapper.writeValueAsString(a));
    System.out.println(mapper.writeValueAsString(b));
  }
}
