package com.noncore.assessment.service.impl;

import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.FileRecord;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.entity.AbilityReport;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.service.FileStorageService;
import com.noncore.assessment.service.SubmissionService;
import com.noncore.assessment.util.PageResult;
import com.noncore.assessment.dto.request.SubmissionRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import com.github.pagehelper.PageHelper;
import com.github.pagehelper.PageInfo;

/**
 * 作业提交服务实现类
 *
 * @author System
 * @version 1.0.0
 * @since 2024-12-28
 */
@Service
@Transactional
public class SubmissionServiceImpl implements SubmissionService {

    private static final Logger logger = LoggerFactory.getLogger(SubmissionServiceImpl.class);

    private final SubmissionMapper submissionMapper;
    private final AssignmentMapper assignmentMapper;
    private final FileStorageService fileStorageService;
    private final GradeMapper gradeMapper;
    private final AbilityReportMapper abilityReportMapper;
    private final com.noncore.assessment.service.NotificationService notificationService;
    private final com.noncore.assessment.service.CourseService courseService;

    public SubmissionServiceImpl(SubmissionMapper submissionMapper, AssignmentMapper assignmentMapper,
                                 FileStorageService fileStorageService, GradeMapper gradeMapper,
                                 AbilityReportMapper abilityReportMapper,
                                 com.noncore.assessment.service.NotificationService notificationService,
                                 com.noncore.assessment.service.CourseService courseService) {
        this.submissionMapper = submissionMapper;
        this.assignmentMapper = assignmentMapper;
        this.fileStorageService = fileStorageService;
        this.gradeMapper = gradeMapper;
        this.abilityReportMapper = abilityReportMapper;
        this.notificationService = notificationService;
        this.courseService = courseService;
    }

    @Override
    public Submission submitAssignment(Long assignmentId, Long studentId, String content, MultipartFile file) {
        logger.info("学生提交作业，作业ID: {}, 学生ID: {}", assignmentId, studentId);

        PreparedWork prepared = prepareSubmission(assignmentId, studentId, content);
        Assignment assignment = prepared.assignment();
        Submission submission = prepared.submission();
        FileRecord upload = null;
        if (file != null && !file.isEmpty()) {
            upload = fileStorageService.uploadFile(file, studentId, "submission", assignmentId);
            if (upload == null || upload.getId() == null) {
                throw new BusinessException(ErrorCode.OPERATION_FAILED, "附件未保存，作业提交已取消");
            }
        }
        saveSubmission(prepared, upload, upload == null ? List.of() : List.of(upload.getId()));

        // 通知课程教师：学生提交了作业
        try {
            Long courseId = assignment.getCourseId();
            if (courseId != null) {
                var course = courseService.getCourseById(courseId);
                if (course != null && course.getTeacherId() != null) {
                    String title = "作业提交";
                    String msg = "学生提交了作业《" + (assignment.getTitle() != null ? assignment.getTitle() : "#" + assignmentId) + "》";
                    notificationService.sendNotification(
                        course.getTeacherId(), studentId, title, msg,
                        "assignment", "academic", "normal",
                        "assignment", assignmentId
                    );
                }
            }
        } catch (Exception e) {
            logger.warn("发送作业提交通知失败: submissionId={}, error={}", submission.getId(), e.getMessage());
        }

        return submission;
    }

    @Override
    public Submission submitAssignment(Long assignmentId, Long studentId, SubmissionRequest request) {
        logger.info("学生提交作业(JSON)，作业ID: {}, 学生ID: {}", assignmentId, studentId);

        var prepared = prepareSubmission(assignmentId, studentId, request == null ? null : request.getContent());
        List<Long> ids = request == null || request.getFileIds() == null ? List.of() : request.getFileIds();
        if (ids.stream().anyMatch(id -> id == null || id <= 0) || ids.stream().distinct().count() != ids.size()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "附件编号无效或重复");
        }
        FileRecord primary = ids.isEmpty() ? null : fileStorageService.getFileInfo(ids.get(0));
        if (!ids.isEmpty() && (primary == null || !studentId.equals(primary.getUploaderId()))) {
            throw new BusinessException(ErrorCode.FILE_PERMISSION_DENIED);
        }
        saveSubmission(prepared, primary, ids);
        return prepared.submission();
    }

    private record PreparedWork(Assignment assignment, Submission submission, boolean fresh, boolean promoteDraft) {}

    // JSON 与表单按相同的截止时间、草稿转换规则和提交次数处理。
    private PreparedWork prepareSubmission(Long assignmentId, Long studentId, String content) {
        Assignment assignment = assignmentMapper.selectAssignmentById(assignmentId);
        if (assignment == null) throw new BusinessException(ErrorCode.ASSIGNMENT_NOT_FOUND);
        if (!"published".equals(assignment.getStatus())) {
            throw new BusinessException(ErrorCode.ASSIGNMENT_NOT_PUBLISHED);
        }
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime deadline = assignment.getDueDate();
        Grade grade = gradeMapper.selectByStudentAndAssignment(studentId, assignmentId);
        if (grade != null && "returned".equalsIgnoreCase(grade.getStatus()) && grade.getResubmitUntil() != null) {
            deadline = grade.getResubmitUntil();
        }
        boolean late = deadline != null && now.isAfter(deadline);
        if (late && !Boolean.TRUE.equals(assignment.getAllowLate())) throw new BusinessException(ErrorCode.ASSIGNMENT_EXPIRED);

        Submission work = submissionMapper.selectByAssignmentAndStudent(assignmentId, studentId);
        boolean fresh = work == null;
        boolean draft = !fresh && isUnsubmittedDraft(work);
        if (fresh) {
            work = new Submission();
            work.setAssignmentId(assignmentId);
            work.setStudentId(studentId);
            work.setCreatedAt(now);
        }
        work.setContent(content);
        work.setStatus("submitted");
        work.setSubmittedAt(now);
        work.setUpdatedAt(now);
        work.setIsLate(late);
        if (fresh) work.setSubmissionCount(1);
        return new PreparedWork(assignment, work, fresh, draft);
    }

    private void saveSubmission(PreparedWork prepared, FileRecord primary, List<Long> ids) {
        Submission work = prepared.submission();
        if (primary != null) {
            work.setFileName(primary.getOriginalName());
            work.setFilePath(primary.getFilePath());
        }
        persistSubmission(work, prepared.fresh(), prepared.promoteDraft(), primary != null);
        // 重绑会校验每个上传人。失败必须回滚提交、作业计数和附件关联。
        if (!ids.isEmpty()) fileStorageService.relinkFilesTo(ids, "submission", work.getId(), work.getStudentId());
        logger.info("作业提交成功，提交ID: {}", work.getId());
    }

    private boolean isUnsubmittedDraft(Submission submission) {
        return "draft".equalsIgnoreCase(submission.getStatus())
                && (submission.getSubmissionCount() == null || submission.getSubmissionCount() == 0);
    }

    private void persistSubmission(Submission submission, boolean isNewSubmission,
                                   boolean draftPromotion, boolean attachmentUpdated) {
        if (isNewSubmission) {
            // 计数更新同时锁住作业。并发首次交卷发生冲突时，整个事务连同计数回滚。
            countFirstSubmission(submission.getAssignmentId());
            Submission created;
            try {
                submissionMapper.insertSubmission(submission);
                return;
            } catch (DuplicateKeyException conflict) {
                // 仅在唯一键冲突后做当前读，避免对尚不存在的提交加间隙锁。
                created = submissionMapper.lockByAssignmentAndStudent(submission.getAssignmentId(), submission.getStudentId());
                if (created == null) throw conflict;
                // 自动保存先落库时沿用草稿 ID，不能覆盖其他请求已经交出的正式版本。
                if (!isUnsubmittedDraft(created)) {
                    throw new BusinessException(ErrorCode.ASSIGNMENT_ALREADY_SUBMITTED);
                }
            }
            submission.setId(created.getId());
            submission.setCreatedAt(created.getCreatedAt());
            updateLockedSubmission(submission, created, attachmentUpdated);
            return;
        }
        if (draftPromotion) {
            // 先锁作业、再锁提交记录。使用当前读，避免重叠请求重复把同一份草稿算作首次提交。
            if (assignmentMapper.lockAssignmentById(submission.getAssignmentId()) == null) {
                throw new BusinessException(ErrorCode.ASSIGNMENT_NOT_FOUND);
            }
        }
        // 重交复用同一行，必须在获取行锁后从最新版本递增。
        Submission current = submissionMapper.selectSubmissionStateForUpdate(submission.getId());
        if (current == null) throw new BusinessException(ErrorCode.SUBMISSION_NOT_FOUND);
        if (draftPromotion && isUnsubmittedDraft(current)) {
            countFirstSubmission(submission.getAssignmentId());
        }
        updateLockedSubmission(submission, current, attachmentUpdated);
    }

    private void countFirstSubmission(Long assignmentId) {
        if (assignmentMapper.updateSubmissionCount(assignmentId, 1) != 1) {
            throw new BusinessException(ErrorCode.ASSIGNMENT_NOT_FOUND);
        }
    }

    private void updateLockedSubmission(Submission submission, Submission current, boolean attachmentUpdated) {
        int attempts = current.getSubmissionCount() == null ? 0 : current.getSubmissionCount();
        submission.setSubmissionCount(Math.incrementExact(attempts));
        submission.setSubmittedAt(LocalDateTime.now());
        submission.setUpdatedAt(submission.getSubmittedAt());
        if (!attachmentUpdated) {
            submission.setFileName(current.getFileName());
            submission.setFilePath(current.getFilePath());
        }
        submissionMapper.updateSubmission(submission);
    }

    @Override
    public Submission saveDraft(Long assignmentId, Long studentId, String content) {
        logger.info("保存作业草稿，作业ID: {}, 学生ID: {}", assignmentId, studentId);

        // 检查是否已有提交记录
        Submission existingSubmission = submissionMapper.selectByAssignmentAndStudent(assignmentId, studentId);

        Submission submission;
        // 草稿请求若在重交之前读到旧行，不得把新版本降回旧计数。
        if (existingSubmission != null) {
            Submission current = submissionMapper.selectSubmissionStateForUpdate(existingSubmission.getId());
            if (current == null || !java.util.Objects.equals(current.getSubmissionCount(), existingSubmission.getSubmissionCount())
                    || !java.util.Objects.equals(current.getStatus(), existingSubmission.getStatus())) {
                throw new BusinessException(ErrorCode.OPERATION_FAILED, "提交已更新，请刷新后再保存草稿");
            }
        }
        // 若已存在且不是草稿，判断是否为“已打回”场景；若已打回，则允许转为草稿并更新内容
        if (existingSubmission != null && !"draft".equalsIgnoreCase(String.valueOf(existingSubmission.getStatus()))) {
            try {
                Grade sg = gradeMapper.selectByStudentAndAssignment(studentId, assignmentId);
                if (sg != null && "returned".equalsIgnoreCase(String.valueOf(sg.getStatus()))) {
                    submission = existingSubmission;
                    submission.setContent(content);
                    submission.setStatus("draft");
                    submission.setSubmittedAt(null);
                    submission.setIsLate(false);
                    submission.setUpdatedAt(LocalDateTime.now());
                    submissionMapper.updateSubmission(submission);
                    logger.info("已打回场景，允许保存草稿并将状态置为 draft，ID: {}", submission.getId());
                    return submission;
                }
            } catch (Exception ignored) {}
            // 非打回场景，仍按原规则禁止保存草稿
            throw new BusinessException(ErrorCode.ASSIGNMENT_ALREADY_SUBMITTED);
        }

        if (existingSubmission == null) {
            // 与首次交卷统一锁顺序，迟到的自动保存不能覆盖已提交的内容或另一份草稿。
            if (assignmentMapper.lockAssignmentById(assignmentId) == null) {
                throw new BusinessException(ErrorCode.ASSIGNMENT_NOT_FOUND);
            }
            submission = new Submission();
            submission.setAssignmentId(assignmentId);
            submission.setStudentId(studentId);
            submission.setContent(content);
            submission.setStatus("draft");
            submission.setSubmissionCount(0);
            submission.setCreatedAt(LocalDateTime.now());
            submission.setUpdatedAt(LocalDateTime.now());
            try {
                submissionMapper.insertSubmission(submission);
            } catch (DuplicateKeyException conflict) {
                if (submissionMapper.lockByAssignmentAndStudent(assignmentId, studentId) == null) throw conflict;
                throw new BusinessException(ErrorCode.OPERATION_FAILED, "提交已更新，请刷新后再保存草稿");
            }
        } else {
            // 更新现有草稿
            submission = existingSubmission;
            submission.setContent(content);
            submission.setUpdatedAt(LocalDateTime.now());
            submissionMapper.updateSubmission(submission);
        }

        logger.info("草稿保存成功，ID: {}", submission.getId());
        return submission;
    }

    @Override
    public Submission getSubmissionById(Long submissionId, Long actorId, boolean admin) {
        logger.info("获取提交详情，ID: {}", submissionId);
        Submission submission = submissionMapper.selectStaffSubmission(submissionId, actorId, admin);
        if (submission == null) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        return submission;
    }

    @Override
    public Submission getStudentSubmission(Long assignmentId, Long studentId) {
        logger.info("获取学生作业提交，作业ID: {}, 学生ID: {}", assignmentId, studentId);
        return submissionMapper.selectByAssignmentAndStudent(assignmentId, studentId);
    }

    @Override
    public PageResult<Submission> getStudentSubmissions(Long studentId, Integer page, Integer size) {
        logger.info("分页获取学生提交列表，学生ID: {}, 页码: {}, 每页大小: {}", studentId, page, size);
        PageHelper.startPage(page, size);
        List<Submission> submissions = submissionMapper.selectByStudentId(studentId);
        PageInfo<Submission> pageInfo = new PageInfo<>(submissions);
        return PageResult.of(pageInfo.getList(), page, size, pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResult<Submission> getAssignmentSubmissions(Long assignmentId, Integer page, Integer size, Long actorId, boolean admin) {
        logger.info("分页获取作业提交列表，作业ID: {}, 页码: {}, 每页大小: {}", assignmentId, page, size);
        PageHelper.startPage(page, size);
        List<Submission> submissions = submissionMapper.selectStaffSubmissions(assignmentId, actorId, admin);
        PageInfo<Submission> pageInfo = new PageInfo<>(submissions);
        // 计数与分页使用同一权限条件和快照。只有总数为零时才需区分空作业与无权访问。
        if (pageInfo.getTotal() == 0 && !submissionMapper.canReadSubmissionList(assignmentId, actorId, admin)) {
            throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        }
        return PageResult.of(pageInfo.getList(), page, size, pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    public PageResult<Map<String, Object>> getStudentGrades(Long studentId, Integer page, Integer size) {
        logger.info("分页获取学生成绩列表，学生ID: {}, 页码: {}, 每页大小: {}", studentId, page, size);
        PageHelper.startPage(page, size);
        List<Map<String, Object>> grades = submissionMapper.selectStudentGrades(studentId);
        PageInfo<Map<String, Object>> pageInfo = new PageInfo<>(grades);
        return PageResult.of(pageInfo.getList(), page, size, pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    public Map<String, Object> getOwnSubmissionGrade(Long submissionId, Long studentId) {
        return gradeDetails(submissionMapper.selectOwnSubmissionGrade(submissionId, studentId));
    }

    @Override
    public Map<String, Object> getSubmissionGrade(Long submissionId, Long actorId) {
        logger.info("获取提交成绩详情，提交ID: {}", submissionId);
        Map<String, Object> grade = submissionMapper.selectSubmissionGrade(submissionId, actorId, false);
        if (grade == null) throw new BusinessException(ErrorCode.PERMISSION_DENIED);
        return gradeDetails(grade);
    }

    private Map<String, Object> gradeDetails(Map<String, Object> grade) {
        if (grade == null) {
            throw new BusinessException(ErrorCode.GRADE_NOT_FOUND);
        }
        // 追加班级平均分与排名（后续可迁到SQL层窗口函数实现）
        try {
            Object avg = grade.get("avg_score");
            if (avg != null) {
                grade.put("averageScore", avg);
            }
            Object total = grade.get("total_students");
            if (total != null) {
                grade.put("totalStudents", total);
            }
            Object rank = grade.get("student_rank");
            if (rank != null) {
                grade.put("rank", rank);
            }
        } catch (Exception ignore) {}
        return grade;
    }

    @Override
    public void updateSubmissionStatus(Long submissionId, String status) {
        logger.info("更新提交状态，ID: {}, 状态: {}", submissionId, status);
        int result = submissionMapper.updateSubmissionStatus(submissionId, status);
        if (result == 0) {
            throw new BusinessException(ErrorCode.OPERATION_FAILED, "更新提交状态失败");
        }
    }

    @Override
    public void deleteSubmission(Long submissionId) {
        logger.info("删除提交记录，ID: {}", submissionId);
        // 先清理该提交的附件
        try {
            fileStorageService.cleanupRelatedFiles("submission", submissionId);
        } catch (Exception e) {
            logger.warn("清理提交附件失败 submissionId={}", submissionId, e);
        }
        int result = submissionMapper.deleteSubmission(submissionId);
        if (result == 0) {
            throw new BusinessException(ErrorCode.OPERATION_FAILED, "删除提交失败");
        }
    }

    @Override
    public boolean hasSubmitted(Long assignmentId, Long studentId) {
        logger.info("检查学生是否已提交作业，作业ID: {}, 学生ID: {}", assignmentId, studentId);
        long count = submissionMapper.countByAssignmentAndStudent(assignmentId, studentId);
        return count > 0;
    }

    @Override
    public Map<String, Object> getSubmissionStatistics(Long assignmentId) {
        logger.info("获取作业提交统计，作业ID: {}", assignmentId);
        return submissionMapper.getSubmissionStatistics(assignmentId);
    }

    @Override
    public byte[] exportSubmissionZip(Long submissionId, Long actorId, boolean admin) {
        logger.info("导出提交为ZIP，提交ID: {}", submissionId);
        Submission submission = getSubmissionById(submissionId, actorId, admin);
        // 评分：优先从 grades 表取完整字段（含 strengths/improvements 等）
        Grade gradeEntity = null;
        try {
            if (submission.getStudentId() != null && submission.getAssignmentId() != null) {
                gradeEntity = gradeMapper.selectSubmissionExportGrade(submission.getStudentId(),
                        submission.getAssignmentId(), submissionId, submission.getSubmissionCount());
            }
        } catch (Exception e) {
            logger.warn("获取成绩实体失败，继续导出提交内容。submissionId={}", submissionId, e);
        }

        // 只导出当前提交的报告，避免重交后回填旧作业。
        AbilityReport aiReport = null;
        try {
            if (submission.getStudentId() != null && submission.getAssignmentId() != null) {
                aiReport = abilityReportMapper.selectLatestReportByContext(Map.of(
                        "studentId", submission.getStudentId(), "assignmentId", submission.getAssignmentId(),
                        "submissionId", submissionId));
            }
        } catch (Exception e) {
            logger.warn("获取AI报告失败，继续仅导出提交/附件/评分。submissionId={}", submissionId, e);
        }

        try (ByteArrayOutputStream baos = new ByteArrayOutputStream(); ZipOutputStream zos = new ZipOutputStream(baos)) {
            // 小工具：安全的 zip entry 文件名（防止 ../ 与绝对路径）
            java.util.function.Function<String, String> safeName = (raw) -> {
                String s = raw == null ? "" : raw.trim();
                if (s.isEmpty()) return "unknown";
                // 只保留文件名，不允许路径
                try { s = Paths.get(s).getFileName().toString(); } catch (Exception ignored) {}
                s = s.replace('\\', '_').replace('/', '_');
                while (s.contains("..")) s = s.replace("..", "_");
                return s.isEmpty() ? "unknown" : s;
            };

            // 元数据
            String metaJson = "{" +
                    "\"submissionId\":" + submission.getId() + "," +
                    "\"assignmentId\":" + submission.getAssignmentId() + "," +
                    "\"studentId\":" + submission.getStudentId() + "," +
                    "\"assignmentTitle\":\"" + (submission.getAssignmentTitle() == null ? "" : submission.getAssignmentTitle().replace("\"", "\\\"")) + "\"," +
                    "\"studentName\":\"" + (submission.getStudentName() == null ? "" : submission.getStudentName().replace("\"", "\\\"")) + "\"," +
                    "\"courseName\":\"" + (submission.getCourseName() == null ? "" : submission.getCourseName().replace("\"", "\\\"")) + "\"," +
                    "\"submittedAt\":\"" + (submission.getSubmittedAt() == null ? "" : submission.getSubmittedAt()) + "\"," +
                    "\"status\":\"" + (submission.getStatus() == null ? "" : submission.getStatus()) + "\"" +
                    "}";
            zos.putNextEntry(new ZipEntry("meta.json"));
            zos.write(metaJson.getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();

            // 提交文本
            String content = submission.getContent() == null ? "" : submission.getContent();
            zos.putNextEntry(new ZipEntry("submission.txt"));
            zos.write(content.getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();

            // 评分结果（如存在记录且有内容）
            if (gradeEntity != null) {
                String fb = gradeEntity.getFeedback() == null ? "" : gradeEntity.getFeedback();
                String stg = gradeEntity.getStrengths() == null ? "" : gradeEntity.getStrengths();
                String imp = gradeEntity.getImprovements() == null ? "" : gradeEntity.getImprovements();
                boolean hasAny = (gradeEntity.getScore() != null)
                        || !fb.isBlank()
                        || !stg.isBlank()
                        || !imp.isBlank()
                        || (gradeEntity.getGradeLevel() != null && !gradeEntity.getGradeLevel().isBlank());
                if (hasAny) {
                    StringBuilder sb = new StringBuilder();
                    sb.append("分数：").append(gradeEntity.getScore() == null ? "" : gradeEntity.getScore()).append('\n');
                    sb.append("满分：").append(gradeEntity.getMaxScore() == null ? "" : gradeEntity.getMaxScore()).append('\n');
                    sb.append("得分率：").append(gradeEntity.getPercentage() == null ? "" : gradeEntity.getPercentage()).append('\n');
                    sb.append("等级：").append(gradeEntity.getGradeLevel() == null ? "" : gradeEntity.getGradeLevel()).append('\n');
                    sb.append("状态：").append(gradeEntity.getStatus() == null ? "" : gradeEntity.getStatus()).append('\n');
                    sb.append("批改时间：").append(gradeEntity.getPublishedAt() != null ? gradeEntity.getPublishedAt() : (gradeEntity.getUpdatedAt() != null ? gradeEntity.getUpdatedAt() : "")).append('\n');
                    sb.append("\n评语：\n").append(fb).append('\n');
                    if (!stg.isBlank()) sb.append("\n优点：\n").append(stg).append('\n');
                    if (!imp.isBlank()) sb.append("\n改进建议：\n").append(imp).append('\n');
                    zos.putNextEntry(new ZipEntry("grade_result.txt"));
                    zos.write(sb.toString().getBytes(StandardCharsets.UTF_8));
                    zos.closeEntry();
                }
            }

            // AI 报告（如存在）
            if (aiReport != null) {
                String raw = aiReport.getTrendsAnalysis();
                if (raw == null || raw.isBlank()) raw = aiReport.getRecommendations();
                if (raw == null) raw = "";
                // 尝试格式化为更易读的 JSON（失败则原样输出）
                String out = raw;
                try {
                    Object obj = new com.fasterxml.jackson.databind.ObjectMapper().readValue(raw, Object.class);
                    out = new com.fasterxml.jackson.databind.ObjectMapper().writerWithDefaultPrettyPrinter().writeValueAsString(obj);
                } catch (Exception ignored) {}
                zos.putNextEntry(new ZipEntry("ai_report.json"));
                zos.write(out.getBytes(StandardCharsets.UTF_8));
                zos.closeEntry();
            }

            // 附件：打包提交关联的所有文件（file_records: purpose=submission, relatedId=submissionId）
            try {
                List<FileRecord> files = fileStorageService.getRelatedFiles("submission", submissionId);
                java.util.Map<String, Integer> used = new java.util.HashMap<>();
                if (files != null) {
                    for (FileRecord f : files) {
                        if (f == null || f.getFilePath() == null) continue;
                        String name = safeName.apply(f.getOriginalName());
                        // 去重：同名文件追加序号
                        int idx = used.getOrDefault(name, 0);
                        used.put(name, idx + 1);
                        String finalName = (idx <= 0) ? name : (name + "(" + idx + ")");
                        Path fp = Paths.get(f.getFilePath());
                        if (!Files.exists(fp)) continue;
                        zos.putNextEntry(new ZipEntry("files/" + finalName));
                        zos.write(Files.readAllBytes(fp));
                        zos.closeEntry();
                    }
                }
            } catch (Exception e) {
                logger.warn("打包提交附件失败，继续导出其他内容。submissionId={}", submissionId, e);
            }

            // 兼容旧字段：submissions.file_path 单文件（若存在且未被关联文件覆盖）
            try {
                if (submission.getFilePath() != null && !submission.getFilePath().isBlank()) {
                    Path fp = Paths.get(submission.getFilePath());
                    if (Files.exists(fp)) {
                        String name = safeName.apply(submission.getFileName() != null ? submission.getFileName() : fp.getFileName().toString());
                        zos.putNextEntry(new ZipEntry("files/" + name));
                        zos.write(Files.readAllBytes(fp));
                        zos.closeEntry();
                    }
                }
            } catch (Exception ignored) {}

            zos.finish();
            return baos.toByteArray();
        } catch (Exception e) {
            logger.error("导出ZIP失败，submissionId={}", submissionId, e);
            throw new BusinessException(ErrorCode.OPERATION_FAILED, "导出失败");
        }
    }
} 
