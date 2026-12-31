package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.entity.FileRecord;
import com.noncore.assessment.mapper.projection.AssignmentSubmissionCounts;
import com.noncore.assessment.mapper.projection.StudentLatestSubmission;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/**
 * 作业提交Mapper接口
 *
 * @author System
 * @version 1.0.0
 * @since 2024-12-28
 */
@Mapper
public interface SubmissionMapper {
    Map<String, Object> selectOwnSubmissionGrade(@Param("submissionId") Long submissionId,
                                                 @Param("studentId") Long studentId);


    /**
     * 插入提交记录
     */
    int insertSubmission(Submission submission);

    /**
     * 根据ID查询提交
     */
    Submission selectSubmissionById(Long id);

    Submission selectStaffSubmission(@Param("submissionId") Long submissionId,
                                     @Param("actorId") Long actorId, @Param("admin") boolean admin);

    List<Submission> selectStaffSubmissions(@Param("assignmentId") Long assignmentId,
                                            @Param("actorId") Long actorId, @Param("admin") boolean admin);

    boolean canReadSubmissionList(@Param("assignmentId") Long assignmentId,
                                  @Param("actorId") Long actorId, @Param("admin") boolean admin);

    @Select("""
            SELECT id, assignment_id, student_id, submission_count, status, file_name, file_path, attachment_ids
            FROM submissions WHERE id = #{id} FOR UPDATE
            """)
    @ResultMap("SubmissionResultMap")
    Submission selectSubmissionStateForUpdate(@Param("id") Long id);

    // 唯一键冲突后读取并发写入的记录，不复用事务快照。
    @Select("""
            SELECT id, assignment_id, student_id, submission_count, status, file_name, file_path, attachment_ids, created_at
            FROM submissions
            WHERE assignment_id = #{assignmentId} AND student_id = #{studentId}
            FOR UPDATE
            """)
    @ResultMap("SubmissionResultMap")
    @Options(useCache = false, flushCache = Options.FlushCachePolicy.TRUE)
    Submission lockByAssignmentAndStudent(@Param("assignmentId") Long assignmentId, @Param("studentId") Long studentId);

    /**
     * 更新提交记录
     */
    int updateSubmission(Submission submission);

    /**
     * 删除提交记录
     */
    int deleteSubmission(Long id);

    /**
     * 根据作业ID和学生ID查询提交
     */
    Submission selectByAssignmentAndStudent(@Param("assignmentId") Long assignmentId, 
                                           @Param("studentId") Long studentId);

    /**
     * 根据学生ID查询提交列表
     */
    List<Submission> selectByStudentId(@Param("studentId") Long studentId);

    /** 教师活动时间线只需作业展示字段、状态与时间，不读取提交正文或附件。 */
    @Select("""
            SELECT s.id, s.assignment_id, s.created_at, s.submitted_at, s.status, s.is_late,
                   a.title AS assignment_title, c.title AS course_name
            FROM submissions s
            LEFT JOIN assignments a ON s.assignment_id = a.id
            LEFT JOIN courses c ON a.course_id = c.id
            WHERE s.student_id = #{studentId}
            ORDER BY s.created_at DESC
            """)
    @ResultMap("SubmissionResultMap")
    List<Submission> selectActivitySubmissionEvents(@Param("studentId") Long studentId);

    /** 学习分析只需要作业与提交时间，不读取学生正文、附件路径或展示资料。 */
    @Select("""
            SELECT id, assignment_id, submitted_at
            FROM submissions WHERE student_id = #{studentId}
            ORDER BY created_at DESC
            """)
    @ResultMap("SubmissionResultMap")
    List<Submission> selectAnalysisSubmissionTimes(@Param("studentId") Long studentId);

    /** 批量读取指定作业范围内每位学生最近一次非空提交时间。 */
    List<StudentLatestSubmission> selectLatestSubmittedAt(
            @Param("studentIds") List<Long> studentIds,
            @Param("assignmentIds") List<Long> assignmentIds);

    /**
     * 分页查询学生提交
     */
    List<Submission> selectByStudentIdWithPagination(@Param("studentId") Long studentId,
                                                     @Param("offset") int offset,
                                                     @Param("size") Integer size);

    /**
     * 统计学生提交数量
     */
    long countByStudentId(@Param("studentId") Long studentId);

    /**
     * 根据作业ID查询提交列表
     */
    List<Submission> selectByAssignmentId(@Param("assignmentId") Long assignmentId);

    /**
     * 分页查询作业提交
     */
    List<Submission> selectByAssignmentIdWithPagination(@Param("assignmentId") Long assignmentId,
                                                        @Param("offset") int offset,
                                                        @Param("size") Integer size);

    /**
     * 统计作业提交数量
     */
    long countByAssignmentId(@Param("assignmentId") Long assignmentId);

    /**
     * 获取学生成绩列表（关联查询）
     */
    List<Map<String, Object>> selectStudentGrades(@Param("studentId") Long studentId);

    /**
     * 统计学生成绩数量
     */
    long countStudentGrades(@Param("studentId") Long studentId);

    /**
     * 获取提交的成绩详情
     */
    Map<String, Object> selectSubmissionGrade(@Param("submissionId") Long submissionId,
                                              @Param("actorId") Long actorId, @Param("admin") boolean admin);

    /**
     * 更新提交状态
     */
    int updateSubmissionStatus(@Param("id") Long id, @Param("status") String status);

    /**
     * 获取作业提交统计
     */
    Map<String, Object> getSubmissionStatistics(@Param("assignmentId") Long assignmentId);

    /**
     * 检查学生是否已提交
     */
    long countByAssignmentAndStudent(@Param("assignmentId") Long assignmentId,
                                       @Param("studentId") Long studentId);

    /** 查询该作业中有任意提交记录的学生编号，不读取提交正文或附件。 */
    List<Long> findStudentIdsWithSubmission(@Param("assignmentId") Long assignmentId);

    long countPendingByTeacher(@Param("teacherId") Long teacherId);

    List<com.noncore.assessment.dto.response.TeacherDashboardResponse.PendingGradingDto> findPendingByTeacher(@Param("teacherId") Long teacherId, @Param("limit") int limit);

    /** 一次读取作业全部提交记录数和已评分记录数。 */
    AssignmentSubmissionCounts countAssignmentSubmissionStatuses(@Param("assignmentId") Long assignmentId);

    /**
     * 按天统计学生提交数量（用于完成率趋势的分子）
     */
    java.util.List<java.util.Map<String, Object>> selectDailySubmissionCount(@Param("studentId") Long studentId,
                                                                            @Param("start") java.time.LocalDateTime start,
                                                                            @Param("end") java.time.LocalDateTime end);

    List<FileRecord> selectSubmissionFiles(@Param("submissionId") Long submissionId,
                                           @Param("actorId") Long actorId,
                                           @Param("student") boolean student,
                                           @Param("admin") boolean admin);
} 