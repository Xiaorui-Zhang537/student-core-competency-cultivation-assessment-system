package com.noncore.assessment.service;
import com.noncore.assessment.entity.Grade;
import org.apache.ibatis.annotations.Param;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
public interface ReviewMapperProbe {
    int insertGrade(Grade grade);

    Grade selectGradeById(Long id);

    BigDecimal lockReviewMaxScore(@Param("teacherId") Long teacherId,
                                  @Param("studentId") Long studentId,
                                  @Param("assignmentId") Long assignmentId,
                                  @Param("submissionId") Long submissionId,
                                  @Param("submissionCount") Integer submissionCount);

    List<Grade> lockOwnedGradesForPublish(@Param("ids") List<Long> ids,
                                          @Param("actorId") Long actorId, @Param("admin") boolean admin);

    int updateGrade(Grade grade);

    int replaceReviewedDraft(Grade grade);

    Grade lockGradeForChange(@Param("studentId") Long studentId, @Param("assignmentId") Long assignmentId);

    int publishReviewedDraft(@Param("id") Long id, @Param("reviewedCount") Integer reviewedCount,
                             @Param("publishedAt") LocalDateTime publishedAt);

    int regradeReviewed(@Param("grade") Grade grade, @Param("expectedScore") BigDecimal expectedScore);
}
