package com.noncore.assessment.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.util.List;

@Mapper
public interface TeacherProfileRankMapper {
    @Select("""
        SELECT COALESCE(AVG(g.score), 0) AS peer_average
        FROM (
            SELECT e.student_id
            FROM courses c JOIN enrollments e ON e.course_id = c.id
            WHERE c.teacher_id = #{teacherId} AND c.deleted = FALSE AND e.status = 'active'
            UNION
            SELECT CAST(#{studentId} AS DECIMAL(20,0)) AS student_id
        ) peers
        LEFT JOIN grades g ON g.student_id = peers.student_id AND g.status = 'published' AND g.deleted = FALSE
        GROUP BY peers.student_id
        """)
    List<BigDecimal> selectAverages(@Param("teacherId") Long teacherId, @Param("studentId") Long studentId);
}
