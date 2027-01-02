package com.noncore.assessment.mapper.projection;

/** An existing post can have no known author; replies can still notify their parent author. */
public record PostNotificationTarget(Long id, Long authorId) {}
