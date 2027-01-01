package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.Grade;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Update;
import java.math.BigDecimal;

import java.util.List;

@Mapper
public interface GradePublicationMapper {
    // 仅用于选择加锁顺序，不能据此直接插入或覆盖。多条有效成绩由 selectOne 拒绝。
    @Select("""
            SELECT id FROM grades
            WHERE student_id=#{studentId} AND assignment_id=#{assignmentId} AND deleted=false
            """)
    @Options(useCache = false, flushCache = Options.FlushCachePolicy.TRUE)
    Long findGradeId(@Param("studentId") Long studentId, @Param("assignmentId") Long assignmentId);

    @Select("""
            SELECT id FROM grades
            WHERE student_id=#{studentId} AND assignment_id=#{assignmentId} AND deleted=false
            FOR UPDATE
            """)
    @Options(useCache = false, flushCache = Options.FlushCachePolicy.TRUE)
    Long lockGradeId(@Param("studentId") Long studentId, @Param("assignmentId") Long assignmentId);

    // 评分写入前读取并锁住当前成绩，校验旧窗口携带的稿件版本及已发布状态。
    @Select("""
            SELECT g.id, g.student_id AS studentId, g.assignment_id AS assignmentId,
                   g.submission_id AS submissionId,
                   COALESCE(s.submission_count, g.reviewed_submission_count, 0) AS submissionCount,
                   g.status, g.published_at AS publishedAt
            FROM grades g
            LEFT JOIN submissions s ON s.id=g.submission_id
            WHERE g.id=#{id} AND g.student_id=#{studentId} AND g.assignment_id=#{assignmentId}
              AND g.deleted=false
            FOR UPDATE
            """)
    @Options(useCache = false, flushCache = Options.FlushCachePolicy.TRUE)
    Grade lockReviewGrade(@Param("id") Long id, @Param("studentId") Long studentId,
                          @Param("assignmentId") Long assignmentId);

    @Select("""
            <script>
            SELECT COALESCE(a.max_score,100)
            FROM assignments a
            JOIN courses c ON c.id=a.course_id AND c.deleted=false AND c.teacher_id=a.teacher_id
            JOIN users u ON u.id=#{g.studentId} AND u.deleted=false
            JOIN enrollments e ON e.course_id=c.id AND e.student_id=u.id
            LEFT JOIN submissions s ON s.assignment_id=a.id AND s.student_id=u.id
            WHERE a.id=#{g.assignmentId} AND a.deleted=false AND a.teacher_id>0
              AND (#{admin}=true OR a.teacher_id=#{g.graderId})
              AND ((#{g.submissionId} IS NULL AND s.id IS NULL AND e.status='active')
                OR (s.id=#{g.submissionId} AND s.submission_count=#{g.submissionCount}
                    AND s.submitted_at IS NOT NULL AND s.status IN ('submitted','late','graded')
                    AND e.status IN ('active','completed','failed')))
            LIMIT 1
            <choose>
              <when test="_databaseId == 'h2'">FOR UPDATE</when>
              <otherwise>FOR UPDATE OF u, s FOR SHARE OF a, c, e</otherwise>
            </choose>
            </script>
            """)
    @Options(useCache = false, flushCache = Options.FlushCachePolicy.TRUE)
    BigDecimal lockReviewMaxScore(@Param("g") Grade grade, @Param("admin") boolean admin);

    @Insert("""
            INSERT INTO grades (student_id, assignment_id, submission_id, grader_id, reviewed_submission_count,
                score, max_score, percentage, grade_level, feedback, strengths, improvements, allow_resubmit,
                rubric_json, status, created_at, updated_at, deleted)
            VALUES (#{studentId}, #{assignmentId}, #{submissionId}, #{graderId}, #{submissionCount},
                #{score}, #{maxScore}, #{percentage}, #{gradeLevel}, #{feedback}, #{strengths}, #{improvements},
                #{allowResubmit}, #{rubricJson}, 'draft', NOW(), NOW(), false)
            """)
    @Options(useGeneratedKeys = true, keyProperty = "id")
    int insertReview(Grade grade);

    // 一次复核写入完整草稿，防止上一稿的评语、量规及打回期限进入新稿。
    @Update("""
            UPDATE grades SET submission_id=#{submissionId}, reviewed_submission_count=#{submissionCount},
                grader_id=#{graderId}, score=#{score}, max_score=#{maxScore}, percentage=#{percentage},
                grade_level=#{gradeLevel}, feedback=#{feedback}, strengths=#{strengths}, improvements=#{improvements},
                allow_resubmit=#{allowResubmit}, rubric_json=#{rubricJson}, regrade_reason=NULL, resubmit_until=NULL,
                status='draft', published_at=NULL, updated_at=NOW()
            WHERE id=#{id} AND student_id=#{studentId} AND assignment_id=#{assignmentId} AND deleted=false
            """)
    int replaceReview(Grade grade);

    @Select("""
            <script>
            SELECT g.id, g.student_id AS studentId, g.assignment_id AS assignmentId,
                   g.submission_id AS submissionId, s.submission_count AS submissionCount,
                   g.status, g.max_score AS maxScore, g.published_at AS publishedAt
            FROM grades g
            JOIN assignments a ON a.id = g.assignment_id AND a.deleted = false
            JOIN courses c ON c.id = a.course_id AND c.deleted = false AND c.teacher_id = a.teacher_id
            JOIN users u ON u.id = g.student_id AND u.deleted = false
            JOIN enrollments e ON e.course_id = c.id AND e.student_id = g.student_id
            LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = g.student_id
            WHERE g.deleted = false
              <if test="!admin">AND a.teacher_id = #{actorId}</if>
              AND g.status IN ('draft','published')
              AND g.max_score = COALESCE(a.max_score, 100) AND g.max_score &gt; 0
              AND g.score BETWEEN 0 AND g.max_score
              AND ((g.submission_id IS NULL AND g.reviewed_submission_count=0 AND s.id IS NULL AND e.status = 'active')
                OR (s.id = g.submission_id AND s.submitted_at IS NOT NULL
                    AND g.reviewed_submission_count &gt; 0 AND g.reviewed_submission_count=s.submission_count
                    AND s.status IN ('submitted','late','graded')
                    AND (g.status = 'draft' OR (s.status = 'graded' AND g.published_at IS NOT NULL))
                    AND e.status IN ('active','completed','failed')))
              AND g.id IN
              <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
            ORDER BY g.id
            <choose>
              <when test="_databaseId == 'h2'">FOR UPDATE</when>
              <when test="failFast">FOR UPDATE OF g, s NOWAIT FOR SHARE OF a, c, u, e NOWAIT</when>
              <otherwise>FOR UPDATE OF g, s FOR SHARE OF a, c, u, e</otherwise>
            </choose>
            </script>
            """)
    @Options(useCache = false, flushCache = Options.FlushCachePolicy.TRUE)
    List<Grade> lockPublishChunk(@Param("ids") List<Long> ids, @Param("actorId") Long actorId,
                                 @Param("admin") boolean admin, @Param("failFast") boolean failFast);

    default List<Grade> lockOwnedForPublish(List<Long> ids, Long actorId, boolean admin) {
        return lockPublishChunk(ids, actorId, admin, false);
    }
}
