package com.noncore.assessment.service.admin.impl;

import com.noncore.assessment.mapper.AdminDashboardMapper;
import com.noncore.assessment.mapper.AdminOverviewCountsMapper;
import com.noncore.assessment.service.admin.AdminDashboardService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 管理员仪表盘服务实现。
 *
 * @author System
 * @since 2026-02-14
 */
@Service
@Transactional(readOnly = true)
public class AdminDashboardServiceImpl implements AdminDashboardService {

    private final AdminDashboardMapper adminDashboardMapper;

    private final AdminOverviewCountsMapper overviewCounts;

    public AdminDashboardServiceImpl(AdminDashboardMapper adminDashboardMapper, AdminOverviewCountsMapper overviewCounts) {
        this.overviewCounts = overviewCounts;
        this.adminDashboardMapper = adminDashboardMapper;
    }

    @Override
    public Map<String, Object> getOverview(int daysActiveWindow) {
        int days = daysActiveWindow <= 0 ? 7 : daysActiveWindow;

        Map<String, Object> data = new HashMap<>();
        data.put("daysActiveWindow", days);

        var users = overviewCounts.countOverviewUsers();
        data.put("users", Map.of("total", users.total(), "students", users.students(),
                "teachers", users.teachers(), "admins", users.admins()));

        var courses = overviewCounts.countOverviewCourses();
        data.put("courses", Map.of("total", courses.total(), "draft", courses.draft(),
                "published", courses.published(), "archived", courses.archived()));

        // 社区
        long posts = safe(adminDashboardMapper.countPostsAll());
        long comments = safe(adminDashboardMapper.countPostCommentsAll());
        data.put("community", Map.of(
                "posts", posts,
                "comments", comments
        ));

        // 活跃用户（按行为事件）
        LocalDateTime since = LocalDateTime.now().minusDays(days);
        long activeUsers = safe(adminDashboardMapper.countActiveUsersSince(since));
        data.put("activity", Map.of(
                "activeUsers", activeUsers,
                "since", since.toString()
        ));

        var grades = overviewCounts.countOverviewGradeLevels();
        data.put("grades", Map.of("A", grades.a(), "B", grades.b(), "C", grades.c(),
                "D", grades.d(), "E", grades.e(), "F", grades.f()));

        return data;
    }

    @Override
    public Map<String, Object> getAbilityRadarOverview(int daysWindow) {
        int days = daysWindow <= 0 ? 0 : Math.min(daysWindow, 365);
        List<Map<String, Object>> dimensions = adminDashboardMapper.abilityRadarOverview(days);

        Map<String, Object> data = new HashMap<>();
        data.put("days", days);
        data.put("dimensions", dimensions);
        return data;
    }

    @Override
    public Map<String, Object> getAiUsageOverview(int daysWindow, int limitInput) {
        int days = normalizeDays(daysWindow, 30);
        int limit = limitInput <= 0 ? 20 : Math.min(limitInput, 100);
        LocalDateTime since = LocalDateTime.now().minusDays(days);

        var conversations = overviewCounts.countConversationUsageSince(since);
        long messages = safe(adminDashboardMapper.countAiMessagesSince(since));
        List<Map<String, Object>> users = adminDashboardMapper.aiUsageByUser(since, limit);

        Map<String, Object> data = new HashMap<>();
        data.put("days", days);
        data.put("limit", limit);
        data.put("summary", Map.of(
                "conversationCount", conversations.createdConversations(),
                "messageCount", messages,
                "activeUsers", conversations.activeUsers()
        ));
        data.put("users", users);
        return data;
    }

    private int normalizeDays(int days, int defaultDays) {
        if (days <= 0) return defaultDays;
        return Math.min(days, 365);
    }

    private long asLong(Object value) {
        if (value == null) return 0L;
        if (value instanceof Number n) return n.longValue();
        try {
            return Long.parseLong(String.valueOf(value));
        } catch (Exception ignore) {
            return 0L;
        }
    }

    private long safe(Long v) {
        return v == null ? 0L : v;
    }
}
