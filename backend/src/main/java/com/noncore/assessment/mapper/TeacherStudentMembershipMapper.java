package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.StudentCourseMembership;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface TeacherStudentMembershipMapper {
    @Select("""
        SELECT c.id, c.teacher_id AS teacherId
        FROM courses c JOIN enrollments e ON c.id = e.course_id
        WHERE e.student_id = #{studentId} AND c.deleted = FALSE
        ORDER BY e.enrolled_at DESC
        """)
    List<StudentCourseMembership> selectMemberships(@Param("studentId") Long studentId);
}
