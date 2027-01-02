package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.LessonProgress;
import com.noncore.assessment.dto.response.StudentLessonProgressSummary;
import com.noncore.assessment.dto.response.TeacherStudentActivityResponse.RecentLessonDto;
import java.time.LocalDateTime;
import com.noncore.assessment.dto.response.admin.AdminLessonNoteListItemResponse;
import com.noncore.assessment.mapper.projection.CourseCompletionRate;
import com.noncore.assessment.mapper.projection.CourseProgressWatchTime;
import com.noncore.assessment.mapper.projection.StudentCourseCompletion;
import com.noncore.assessment.mapper.projection.StudentDashboardWatchTime;
import com.noncore.assessment.mapper.projection.StudentLessonActivityGroup;
import com.noncore.assessment.mapper.projection.StudentWeeklyWatchTime;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;
import java.util.Map;

/**
 * 学习进度Mapper接口
 *
 * @author System
 * @version 1.0.0
 * @since 2024-12-28
 */
@Mapper
public interface LessonProgressMapper {

    /**
     * 插入学习进度记录
     */
    int insertLessonProgress(LessonProgress lessonProgress);

    /**
     * 根据ID查询学习进度
     */
    LessonProgress selectLessonProgressById(Long id);

    /**
     * 更新学习进度
     */
    int updateLessonProgress(LessonProgress lessonProgress);

    /**
     * 删除学习进度
     */
    int deleteLessonProgress(Long id);

    /**
     * 根据学生和章节查询进度
     */
    LessonProgress selectByStudentAndLesson(@Param("studentId") Long studentId, 
                                           @Param("lessonId") Long lessonId);

    String selectLessonNotes(@Param("studentId") Long studentId, @Param("lessonId") Long lessonId);

    /**
     * 根据学生和课程查询进度列表
     */
    List<LessonProgress> selectByStudentAndCourse(@Param("studentId") Long studentId, 
                                                 @Param("courseId") Long courseId);

    List<StudentLessonProgressSummary> selectStudentCourseProgressSummary(@Param("studentId") Long studentId,
                                                                        @Param("courseId") Long courseId);

    /** 批量汇总课程报表的进度记录，不读取笔记正文。 */
    List<StudentLessonActivityGroup> selectLessonActivityGroups(@Param("studentIds") List<Long> studentIds,
                                                                 @Param("courseId") Long courseId);

    /**
     * 获取最近学习的章节
     */
    List<Map<String, Object>> selectRecentStudiedLessons(@Param("studentId") Long studentId, 
                                                         @Param("limit") Integer limit);

    /** 本教师与学生共同课程内，落在时间窗中的最近学习章节。 */
    List<RecentLessonDto> selectTeacherRecentLessons(@Param("teacherId") Long teacherId,
                                                     @Param("studentId") Long studentId,
                                                     @Param("cutoff") LocalDateTime cutoff,
                                                     @Param("limit") int limit);

    /**
     * 计算学生总学习时长
     */
    Integer calculateTotalStudyTime(@Param("studentId") Long studentId, 
                                   @Param("courseId") Long courseId);

    /**
     * 计算学生整体进度
     */
    java.math.BigDecimal calculateOverallProgress(@Param("studentId") Long studentId);

    /** 计算学生在某课程的整体加权进度 */
    java.math.BigDecimal calculateCourseOverallProgress(@Param("studentId") Long studentId,
                                                       @Param("courseId") Long courseId);

    /**
     * 获取学生学习统计
     */
    Map<String, Object> getStudentStudyStats(@Param("studentId") Long studentId);

    /**
     * 计算课程完成率
     */
    java.math.BigDecimal calculateCourseCompletionRate(@Param("studentId") Long studentId, 
                                                      @Param("courseId") Long courseId);

    /** 同步选课进度时，批量读取同一学生有进度记录的课程。 */
    List<CourseCompletionRate> selectStudentCompletionByCourses(@Param("studentId") Long studentId,
                                                                 @Param("courseIds") List<Long> courseIds);

    /** 批量读取课程报表完成率，只返回有进度记录的学生。 */
    List<StudentCourseCompletion> selectCourseCompletionRates(@Param("studentIds") List<Long> studentIds,
                                                               @Param("courseId") Long courseId);

    /**
     * 获取学习热力图数据
     */
    List<Map<String, Object>> getStudyHeatmapData(@Param("studentId") Long studentId, 
                                                  @Param("days") Integer days);

    /**
     * 重置课程进度
     */
    int resetCourseProgress(@Param("studentId") Long studentId, 
                           @Param("courseId") Long courseId);

    /**
     * 更新进度
     */
    int updateProgress(@Param("studentId") Long studentId, 
                      @Param("lessonId") Long lessonId, 
                      @Param("progress") java.math.BigDecimal progress, 
                      @Param("lastPosition") Integer lastPosition);

    /**
     * 标记章节完成
     */
    int markLessonCompleted(@Param("studentId") Long studentId, 
                           @Param("lessonId") Long lessonId);

    /**
     * 更新评分
     */
    int updateRating(@Param("studentId") Long studentId, 
                    @Param("lessonId") Long lessonId, 
                    @Param("rating") Integer rating);

    /**
     * 根据学生、课程和章节查询进度
     */
    LessonProgress selectByStudentCourseLesson(@Param("studentId") Long studentId, 
                                              @Param("courseId") Long courseId, 
                                              @Param("lessonId") Long lessonId);

    int deleteByCourseId(@Param("courseId") Long courseId);

    Long calculateWeeklyStudyTime(@Param("studentId") Long studentId);

    CourseProgressWatchTime selectCourseProgressWatchTime(@Param("studentId") Long studentId,
                                                        @Param("courseId") Long courseId);

    /** 仪表盘一次读取全时段及近七天的观看时长。 */
    StudentDashboardWatchTime selectDashboardWatchTime(@Param("studentId") Long studentId);

    /** 批量读取报表中按全课程统计的近七天观看时长。 */
    List<StudentWeeklyWatchTime> selectWeeklyWatchTime(@Param("studentIds") List<Long> studentIds);

    Double getAverageRatingByTeacher(@Param("teacherId") Long teacherId);

    /**
     * 计算课程口碑分（按“每个学生对该课程已评分课时的平均分”再聚合）
     */
    Map<String, Object> getCourseRatingStats(@Param("courseId") Long courseId);

    Double getAverageCompletionRateByTeacher(@Param("teacherId") Long teacherId);

    /**
     * 管理员：分页查看某课程下的课堂笔记（仅返回有 notes 的记录）。
     */
    List<AdminLessonNoteListItemResponse> selectAdminCourseLessonNotes(@Param("courseId") Long courseId,
                                                                       @Param("studentId") Long studentId,
                                                                       @Param("lessonId") Long lessonId,
                                                                       @Param("q") String q,
                                                                       @Param("offset") Integer offset,
                                                                       @Param("size") Integer size);

    /**
     * 管理员：统计某课程下课堂笔记条目数（仅返回有 notes 的记录）。
     */
    Long countAdminCourseLessonNotes(@Param("courseId") Long courseId,
                                     @Param("studentId") Long studentId,
                                     @Param("lessonId") Long lessonId,
                                     @Param("q") String q);
} 
