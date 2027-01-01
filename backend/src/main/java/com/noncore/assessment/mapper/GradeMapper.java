package com.noncore.assessment.mapper;

import com.noncore.assessment.dto.response.GradeListItem;
import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.mapper.projection.CourseStudentAverage;
import com.noncore.assessment.mapper.projection.ReportGradeTotals;
import com.noncore.assessment.dto.response.StudentDashboardResponse;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 成绩Mapper接口
 *
 * @author System
 * @version 1.0.0
 * @since 2024-12-28
 */
@Mapper
public interface GradeMapper {
    Grade selectCurrentAssignmentGrade(@Param("studentId") Long studentId,
                                       @Param("assignmentId") Long assignmentId);

    Grade selectSubmissionExportGrade(@Param("studentId") Long studentId,
                                      @Param("assignmentId") Long assignmentId,
                                      @Param("submissionId") Long submissionId,
                                      @Param("submissionCount") Integer submissionCount);

    int countGradeContext(@Param("assignmentId") Long assignmentId, @Param("teacherId") Long teacherId,
                          @Param("studentId") Long studentId, @Param("submissionId") Long submissionId);

    /** 概览与每日记录共用一个读快照。无事件的课程也返回一行，失权返回空列表。 */
    List<Map<String, Object>> selectCourseSnapshot(@Param("courseId") Long courseId,
                                                   @Param("actorId") Long actorId,
                                                   @Param("admin") boolean admin,
                                                   @Param("watchSince") LocalDateTime watchSince,
                                                   @Param("eventSince") LocalDateTime eventSince,
                                                   @Param("until") LocalDateTime until);

    int countTeacherCourse(@Param("teacherId") Long teacherId, @Param("courseId") Long courseId);

    List<Grade> selectScopedGrades(@Param("studentId") Long studentId, @Param("teacherId") Long teacherId,
                                   @Param("publishedOnly") boolean publishedOnly, @Param("gradeId") Long gradeId,
                                   @Param("assignmentId") Long assignmentId);


    /**
     * 插入成绩记录
     */
    int insertGrade(Grade grade);

    /**
     * 根据ID查询成绩
     */
    Grade selectGradeById(Long id);

    /**
     * 更新成绩
     */
    int updateGrade(Grade grade);

    /**
     * 删除成绩
     */
    int deleteGrade(Long id);

    /**
     * 根据学生ID查询成绩
     */
    List<Grade> selectByStudentId(Long studentId);

    /** 保持课程报表备用均分的历史成绩口径，只读取合计和行数。 */
    List<ReportGradeTotals> selectReportGradeTotals(@Param("studentIds") List<Long> studentIds,
                                                  @Param("assignmentIds") List<Long> assignmentIds);

    /**
     * 根据作业ID查询成绩
     */
    List<Grade> selectByAssignmentId(Long assignmentId);

    /**
     * 分页查询学生成绩
     */
    List<Grade> selectByStudentIdWithPagination(@Param("studentId") Long studentId, 
                                               @Param("offset") int offset, 
                                               @Param("size") Integer size);

    /**
     * 分页查询作业成绩
     */
    List<Grade> selectByAssignmentIdWithPagination(@Param("assignmentId") Long assignmentId, 
                                                  @Param("offset") int offset, 
                                                  @Param("size") Integer size);

    /**
     * 统计学生成绩数量
     */
    long countByStudentId(Long studentId);

    /**
     * 统计作业成绩数量
     */
    long countByAssignmentId(Long assignmentId);

    /**
     * 根据学生和作业查询成绩
     */
    Grade selectByStudentAndAssignment(@Param("studentId") Long studentId, 
                                     @Param("assignmentId") Long assignmentId);

    /**
     * 根据学生和课程查询成绩
     */
    List<Grade> selectByStudentAndCourse(@Param("studentId") Long studentId, 
                                        @Param("courseId") Long courseId);

    /**
     * 根据学生ID查询成绩，支持可选课程过滤
     */
    List<GradeListItem> selectByStudentIdFiltered(@Param("studentId") Long studentId,
                                          @Param("teacherId") Long teacherId, @Param("publishedOnly") boolean publishedOnly,
                                          @Param("courseId") Long courseId);

    /**
     * 根据课程查询成绩
     */
    List<Grade> selectByCourseId(Long courseId);

    /**
     * 获取待评分成绩
     */
    List<Grade> selectPendingGrades(@Param("teacherId") Long teacherId);

    /**
     * 分页获取待评分成绩
     */
    List<Map<String, Object>> selectPendingGradesWithPagination(@Param("teacherId") Long teacherId);

    /**
     * 计算学生平均分
     */
    BigDecimal calculateAverageScore(Long studentId);

    /**
     * 计算教师名下已发布成绩的平均分
     */
    BigDecimal calculateAverageScoreByTeacher(@Param("teacherId") Long teacherId);

    /**
     * 计算学生课程平均分
     */
    BigDecimal calculateCourseAverageScore(@Param("studentId") Long studentId, 
                                         @Param("courseId") Long courseId);

    /** 批量读取本页学生的课程平均分；无成绩的学生不返回行。 */
    List<CourseStudentAverage> calculateCourseAverageScores(@Param("courseId") Long courseId,
                                                            @Param("studentIds") List<Long> studentIds);

    /** 当前稿进度、历史发布分布与均分。无权限返回空列表。 */
    List<Map<String, Object>> selectAssignmentSnapshot(@Param("assignmentId") Long assignmentId,
                                                       @Param("courseId") Long courseId,
                                                       @Param("actorId") Long actorId,
                                                       @Param("admin") boolean admin);

    /**
     * 计算作业平均分
     */
    BigDecimal calculateAssignmentAverageScore(Long assignmentId);

    /**
     * 获取成绩分布
     */
    List<Map<String, Object>> getGradeDistribution(Long assignmentId);

    /**
     * 获取课程成绩分布
     */
    List<Map<String, Object>> getCourseGradeDistribution(@Param("courseId") Long courseId);

    /** 班级成绩和活动共用一个读快照，失权返回 null，授权空班返回零统计。 */
    Map<String, Object> selectClassGradeSnapshot(@Param("courseId") Long courseId,
                                                 @Param("actorId") Long actorId,
                                                 @Param("admin") boolean admin,
                                                 @Param("watchSince") LocalDateTime watchSince,
                                                 @Param("eventSince") LocalDateTime eventSince,
                                                 @Param("until") LocalDateTime until);

    /**
     * 获取课程成绩统计
     */
    Map<String, Object> getCourseGradeStats(Long courseId);

    /**
     * 获取作业成绩排名
     */
    List<Map<String, Object>> selectGradeRankingForAssignment(@Param("assignmentId") Long assignmentId);

    /**
     * 获取课程成绩排名
     */
    List<Map<String, Object>> selectGradeRankingForCourse(@Param("courseId") Long courseId);

    /**
     * 查询用于导出的成绩数据
     */
    List<Map<String, Object>> selectGradesForExport(@Param("courseId") Long courseId, @Param("assignmentId") Long assignmentId, @Param("studentId") Long studentId);

    /**
     * 查询学生成绩趋势
     */
    List<Map<String, Object>> selectGradeTrendByStudentAndCourse(@Param("studentId") Long studentId, @Param("courseId") Long courseId, @Param("startDate") LocalDateTime startDate, @Param("endDate") LocalDateTime endDate);

    /**
     * 按天统计学生平均分（用于趋势图）
     */
    List<Map<String, Object>> selectDailyAvgScore(@Param("studentId") Long studentId,
                                                  @Param("start") LocalDateTime start,
                                                  @Param("end") LocalDateTime end);

    /**
     * 查询单条成绩的历史记录（简化版）
     */
    List<Map<String, Object>> selectGradeHistoryByGradeId(@Param("gradeId") Long gradeId);
    
    /**
     * 学生近期成绩（用于仪表盘）
     */
    List<StudentDashboardResponse.RecentGradeDto> findRecentGradesByStudent(@Param("studentId") Long studentId,
                                                                            @Param("limit") int limit);
    
} 
