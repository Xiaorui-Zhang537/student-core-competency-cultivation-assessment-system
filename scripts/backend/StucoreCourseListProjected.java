// Test-only implementation: alter the initial enrollment projection, never rate timing.
import java.util.List;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.service.impl.EnrollmentServiceImpl;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.springframework.transaction.annotation.Transactional;

public final class StucoreCourseListProjected extends EnrollmentServiceImpl {
    public interface Ids {
        @Select("""
                SELECT c.id
                FROM courses c
                INNER JOIN enrollments e ON c.id = e.course_id
                WHERE e.student_id = #{studentId}
                  AND c.deleted = false AND e.status IN ('active','completed')
                ORDER BY e.enrolled_at DESC
                """)
        List<Long> selectForSync(@Param("studentId") long studentId);
    }

    private final EnrollmentMapper enrollments;
    private final LessonProgressMapper lessons;
    private final Ids ids;

    StucoreCourseListProjected(EnrollmentMapper enrollments, CourseMapper courses,
                               LessonProgressMapper lessons, Ids ids) {
        super(enrollments, courses, null, lessons, null, null);
        this.enrollments = enrollments;
        this.lessons = lessons;
        this.ids = ids;
    }

    @Override
    @Transactional
    public int syncStudentCourseProgress(Long studentId) {
        int count = 0;
        for (Long courseId : ids.selectForSync(studentId)) {
            try {
                var rate = lessons.calculateCourseCompletionRate(studentId, courseId);
                enrollments.updateProgress(studentId, courseId, rate == null ? 0.0 : rate.doubleValue());
                count++;
            } catch (Exception legacyPerCourseFailure) {
                // Match continuation of the original loop. This test-only adapter emits no production log.
            }
        }
        return count;
    }
}
