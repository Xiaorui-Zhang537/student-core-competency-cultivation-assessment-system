package com.noncore.assessment.mapper.projection;

/** Identity fallback used by the course ZIP export, not a full user profile. */
public record CourseExportIdentity(Long id, String username, String nickname, String studentNo) {
    public String displayName() {
        return nickname == null || nickname.isBlank() ? username : nickname;
    }
}
