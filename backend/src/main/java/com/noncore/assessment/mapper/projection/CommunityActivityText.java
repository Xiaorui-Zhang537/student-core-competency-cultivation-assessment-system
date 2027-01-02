package com.noncore.assessment.mapper.projection;

import java.time.LocalDateTime;

/** Latest community event before the timeline applies its time window and Java text truncation. */
public record CommunityActivityText(String eventText, LocalDateTime createdAt) {}
