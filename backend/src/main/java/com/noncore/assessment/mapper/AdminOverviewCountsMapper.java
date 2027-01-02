package com.noncore.assessment.mapper;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** Read-only count projections for the admin overview; each result has exactly one row. */
@Mapper
public interface AdminOverviewCountsMapper {
    record UserCounts(long total, long students, long teachers, long admins) {}
    record CourseCounts(long total, long draft, long published, long archived) {}
    record GradeCounts(long a, long b, long c, long d, long e, long f) {}
    record CommunityCounts(long posts, long comments) {}

    @Select("""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN role = 'student' THEN 1 END) AS students,
                   COUNT(CASE WHEN role = 'teacher' THEN 1 END) AS teachers,
                   COUNT(CASE WHEN role = 'admin' THEN 1 END) AS admins
            FROM users
            WHERE deleted = false
            """)
    UserCounts countOverviewUsers();

    @Select("""
            SELECT COUNT(*) AS total,
                   COUNT(CASE WHEN status = 'draft' THEN 1 END) AS draft,
                   COUNT(CASE WHEN status = 'published' THEN 1 END) AS published,
                   COUNT(CASE WHEN status = 'archived' THEN 1 END) AS archived
            FROM courses
            WHERE deleted = false
            """)
    CourseCounts countOverviewCourses();

    @Select("""
            SELECT (SELECT COUNT(1) FROM posts p WHERE p.deleted = false) AS posts,
                   (SELECT COUNT(1) FROM post_comments c WHERE c.deleted = false) AS comments
            """)
    CommunityCounts countOverviewCommunity();

    @Select("""
            SELECT COUNT(CASE WHEN UPPER(TRIM(COALESCE(g.grade_level, ''))) = 'A' THEN 1 END) AS a,
                   COUNT(CASE WHEN UPPER(TRIM(COALESCE(g.grade_level, ''))) = 'B' THEN 1 END) AS b,
                   COUNT(CASE WHEN UPPER(TRIM(COALESCE(g.grade_level, ''))) = 'C' THEN 1 END) AS c,
                   COUNT(CASE WHEN UPPER(TRIM(COALESCE(g.grade_level, ''))) = 'D' THEN 1 END) AS d,
                   COUNT(CASE WHEN UPPER(TRIM(COALESCE(g.grade_level, ''))) = 'E' THEN 1 END) AS e,
                   COUNT(CASE WHEN UPPER(TRIM(COALESCE(g.grade_level, ''))) = 'F' THEN 1 END) AS f
            FROM grades g
                     JOIN users u ON g.student_id = u.id
            WHERE g.deleted = 0
              AND u.deleted = 0
              AND u.role = 'student'
            """)
    GradeCounts countOverviewGradeLevels();

    record AiUsageCounts(long createdConversations, long activeUsers, long messages) {}

    @Select("""
            SELECT COUNT(CASE WHEN c.created_at >= #{since} THEN 1 END) AS createdConversations,
                   COUNT(DISTINCT c.user_id) AS activeUsers,
                   (SELECT COUNT(1) FROM ai_messages m WHERE m.created_at >= #{since}) AS messages
            FROM ai_conversations c
            WHERE c.deleted = 0
              AND (c.updated_at >= #{since} OR c.created_at >= #{since})
            """)
    AiUsageCounts countAiUsageSince(@Param("since") LocalDateTime since);
}
