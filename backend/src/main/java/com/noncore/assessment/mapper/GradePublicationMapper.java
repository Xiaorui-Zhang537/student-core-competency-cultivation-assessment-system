package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.Grade;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface GradePublicationMapper {
    @Select("""
            <script>
            SELECT g.id, g.submission_id AS submissionId, g.status
            FROM grades g
            JOIN assignments a ON a.id = g.assignment_id AND a.deleted = false
            JOIN courses c ON c.id = a.course_id AND c.deleted = false AND c.teacher_id = a.teacher_id
            JOIN users u ON u.id = g.student_id AND u.deleted = false
            JOIN enrollments e ON e.course_id = c.id AND e.student_id = g.student_id
            LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = g.student_id
            WHERE a.teacher_id = #{teacherId} AND g.deleted = false
              AND g.status IN ('draft','published')
              AND g.max_score = COALESCE(a.max_score, 100) AND g.max_score &gt; 0
              AND g.score BETWEEN 0 AND g.max_score
              AND ((g.submission_id IS NULL AND s.id IS NULL AND e.status = 'active')
                OR (s.id = g.submission_id AND s.submitted_at IS NOT NULL
                    AND g.updated_at &gt;= s.submitted_at
                    AND s.status IN ('submitted','late','graded','returned')
                    AND e.status IN ('active','completed','failed')))
              AND g.id IN
              <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
            ORDER BY g.id
            FOR UPDATE OF g, s FOR SHARE OF a, c, u, e
            </script>
            """)
    @Options(useCache = false, flushCache = Options.FlushCachePolicy.TRUE)
    List<Grade> lockOwnedForPublish(@Param("ids") List<Long> ids, @Param("teacherId") Long teacherId);
}
