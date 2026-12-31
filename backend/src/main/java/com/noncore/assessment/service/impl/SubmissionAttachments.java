package com.noncore.assessment.service.impl;

import com.noncore.assessment.entity.FileRecord;
import java.util.HashSet;
import java.util.List;
import java.util.stream.Collectors;

final class SubmissionAttachments {
    private SubmissionAttachments() {}

    static String encode(List<Long> ids) {
        return ids.stream().map(String::valueOf).collect(Collectors.joining(","));
    }

    static List<FileRecord> selected(String snapshot, Long owner, List<FileRecord> files) {
        if (snapshot == null) return files;
        if (owner == null || files == null || snapshot.isEmpty()) return List.of();
        var ids = new HashSet<>(List.of(snapshot.split(",")));
        return files.stream().filter(f -> f != null && owner.equals(f.getUploaderId())
                && f.getId() != null && ids.contains(f.getId().toString())).toList();
    }
}
