package com.noncore.assessment.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import java.util.List;

@Mapper
public interface CourseNotificationRecipientMapper {
    // Keep one recipient per matching enrollment, in the original enrollment order.
    @Select("""
            SELECT u.id
            FROM users u
            INNER JOIN enrollments e ON u.id = e.student_id
            WHERE e.course_id = #{courseId} AND u.deleted = false AND e.status IN ('active','completed')
            ORDER BY e.enrolled_at DESC
            """)
    List<Long> selectIds(@Param("courseId") Long courseId);
}
