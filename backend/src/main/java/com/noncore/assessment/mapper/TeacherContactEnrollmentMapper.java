package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.TeacherContactEnrollmentRow;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface TeacherContactEnrollmentMapper {
    /** IDs come only from the already verified teacher-owned course header selection. */
    @Select("""
        <script>
        SELECT e.course_id AS courseId, u.id, u.username, u.nickname, u.avatar, e.enrolled_at AS enrolledAt
        FROM users u
        INNER JOIN enrollments e ON u.id = e.student_id
        WHERE e.course_id IN
        <foreach collection="courseIds" item="courseId" open="(" separator="," close=")">#{courseId}</foreach>
        AND u.deleted = false AND e.status IN ('active','completed')
        <if test="keyword != null">
          AND (u.nickname LIKE #{keyword} OR u.username LIKE #{keyword}
               OR u.student_no LIKE #{keyword} OR u.teacher_no LIKE #{keyword})
        </if>
        ORDER BY e.course_id, e.enrolled_at DESC
        </script>
        """)
    List<TeacherContactEnrollmentRow> selectByCourses(@Param("courseIds") List<Long> courseIds,
                                                     @Param("keyword") String keyword);
}
