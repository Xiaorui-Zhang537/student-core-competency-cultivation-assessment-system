// Experiment only. This mapper and service never ship in the application JAR.
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import com.noncore.assessment.entity.Course;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.service.impl.EnrollmentServiceImpl;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.springframework.jdbc.BadSqlGrammarException;
import org.springframework.transaction.annotation.Transactional;

public final class StucoreCourseListGrouped extends EnrollmentServiceImpl {
    public interface Rates {
        @Select("""
                <script>
                SELECT l.course_id AS courseId,
                    SUM(CASE
                      WHEN lp.completed = 1 THEN 1
                      WHEN EXISTS (
                        SELECT 1
                        FROM assignments a
                        JOIN submissions s ON s.assignment_id = a.id
                        WHERE s.student_id = lp.student_id
                          AND a.lesson_id = lp.lesson_id
                          AND a.assignment_type = 'course_bound'
                          AND a.deleted = FALSE
                          AND (s.status = 'submitted' OR s.status = 'graded')
                      ) THEN 1 ELSE 0
                    END) * 100.0 / COUNT(*) AS completionRate
                FROM lesson_progress lp
                JOIN lessons l ON lp.lesson_id = l.id
                WHERE lp.student_id = #{studentId}
                  AND l.course_id IN
                  <foreach collection="courseIds" item="courseId" open="(" separator="," close=")">
                    #{courseId}
                  </foreach>
                GROUP BY l.course_id
                </script>
                """)
        List<Map<String, Object>> forCourses(@Param("studentId") long studentId, @Param("courseIds") List<Long> courseIds);
    }

    private final CourseMapper courses;
    private final EnrollmentMapper enrollments;
    private final Rates rates;
    private final LessonProgressMapper lessons;

    StucoreCourseListGrouped(EnrollmentMapper enrollments, CourseMapper courses,
                            LessonProgressMapper lessons, Rates rates) {
        super(enrollments, courses, null, lessons, null, null);
        this.courses = courses;
        this.enrollments = enrollments;
        this.rates = rates;
        this.lessons = lessons;
    }

    @Override
    @Transactional
    public int syncStudentCourseProgress(Long id) {
        var rows = courses.selectCoursesByStudentId(id);
        if (rows.isEmpty()) return 0;
        var ids = rows.stream().map(Course::getId).distinct().toList();
        Map<Long, BigDecimal> byCourse = null;
        if (ids.size() > 1) {
            try {
                byCourse = rates.forCourses(id, ids).stream().collect(Collectors.toMap(
                        row -> ((Number) row.get("courseId")).longValue(),
                        row -> (BigDecimal) row.get("completionRate")));
            } catch (BadSqlGrammarException recoverable) {
                // A statement-local shape error did not invalidate this transaction.
                // Connection/transaction failures deliberately escape this probe.
            }
        }

        int updated = 0;
        // Keep individual writes, order, timestamps and legacy per-course failures.
        for (var course : rows) {
            try {
                var courseId = course.getId();
                var progress = byCourse == null ? lessons.calculateCourseCompletionRate(id, courseId)
                        : byCourse.getOrDefault(courseId, BigDecimal.ZERO);
                enrollments.updateProgress(id, courseId, progress == null ? 0.0 : progress.doubleValue());
                updated++;
            } catch (Exception legacyPerCourseFailure) {
                // The actual service logs each failure and continues; test counters assert the same control flow.
            }
        }
        return updated;
    }
}
