package com.noncore.assessment.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 管理员仪表盘数据聚合 Mapper。
 *
 * <p>说明：这里只做只读聚合查询，不涉及业务权限（权限在 Controller 层以 ADMIN 角色保证）。</p>
 *
 * @author System
 * @since 2026-02-14
 */
@Mapper
public interface AdminDashboardMapper {

    record UserCounts(long total, long students, long teachers, long admins) {}
    record CourseCounts(long total, long draft, long published, long archived) {}

    UserCounts countOverviewUsers();

    CourseCounts countOverviewCourses();

    Long countPostsAll();

    Long countPostCommentsAll();

    Long countActiveUsersSince(@Param("since") LocalDateTime since);

    record GradeCounts(long a, long b, long c, long d, long e, long f) {}

    GradeCounts countOverviewGradeLevels();

    List<Map<String, Object>> abilityRadarOverview(@Param("days") int days);

    record ConversationCounts(long createdConversations, long activeUsers) {}

    ConversationCounts countConversationUsageSince(@Param("since") LocalDateTime since);

    Long countAiMessagesSince(@Param("since") LocalDateTime since);

    List<Map<String, Object>> aiUsageByUser(@Param("since") LocalDateTime since, @Param("limit") int limit);
}
