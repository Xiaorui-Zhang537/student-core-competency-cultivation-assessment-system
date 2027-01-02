package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.Assignment;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface StudentAnalysisAssignmentMapper {

    @Select("""
        SELECT a.id, a.status, a.deleted, a.created_at, a.due_date
        FROM enrollments e
        JOIN courses c ON c.id = e.course_id
        JOIN assignments a ON a.course_id = c.id
        WHERE e.student_id = #{studentId} AND e.status IN ('active', 'completed')
          AND c.deleted = FALSE AND a.deleted = FALSE
          AND (a.created_at IS NULL OR a.created_at < #{endExclusive})
          AND (a.due_date IS NULL OR a.due_date >= #{startInclusive})
        ORDER BY e.enrolled_at DESC, e.id, a.created_at DESC, a.id
        """)
    @ResultMap("com.noncore.assessment.mapper.AssignmentMapper.AssignmentResultMap")
    List<Assignment> selectForStudent(@Param("studentId") Long studentId,
                                      @Param("startInclusive") LocalDateTime startInclusive,
                                      @Param("endExclusive") LocalDateTime endExclusive);
}
