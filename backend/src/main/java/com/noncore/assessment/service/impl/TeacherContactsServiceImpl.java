package com.noncore.assessment.service.impl;

import com.noncore.assessment.dto.response.TeacherContactsResponse;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.mapper.TeacherContactEnrollmentMapper;
import com.noncore.assessment.mapper.projection.TeacherContactCourse;
import com.noncore.assessment.mapper.projection.TeacherContactEnrollmentRow;
import com.noncore.assessment.mapper.projection.TeacherContactStudent;
import com.noncore.assessment.service.TeacherContactsService;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class TeacherContactsServiceImpl implements TeacherContactsService {

    private static final int COURSES_PER_BATCH = 200;
    private final CourseMapper courseMapper;
    private final UserMapper userMapper;
    private final TeacherContactEnrollmentMapper enrollmentMapper;

    public TeacherContactsServiceImpl(CourseMapper courseMapper, UserMapper userMapper,
                                      TeacherContactEnrollmentMapper enrollmentMapper) {
        this.courseMapper = courseMapper;
        this.userMapper = userMapper;
        this.enrollmentMapper = enrollmentMapper;
    }

    @Override
    public TeacherContactsResponse listContactsByCourses(Long teacherId, String keyword) {
        List<TeacherContactCourse> courses = courseMapper.selectTeacherContactCourses(teacherId).stream()
                .filter(c -> Objects.equals(teacherId, c.teacherId())).toList();
        List<TeacherContactsResponse.Group> groups = new ArrayList<>();
        String kw = (keyword == null || keyword.isBlank()) ? null : ("%" + keyword.trim() + "%");
        for (int start = 0; start < courses.size(); start += COURSES_PER_BATCH) {
            List<TeacherContactCourse> batch = courses.subList(start, Math.min(start + COURSES_PER_BATCH, courses.size()));
            List<Long> ids = batch.stream().map(TeacherContactCourse::id).toList();
            Map<Long, List<TeacherContactEnrollmentRow>> byCourse = new HashMap<>();
            boolean batchReadable = true;
            try {
                for (TeacherContactEnrollmentRow row : enrollmentMapper.selectByCourses(ids, kw)) {
                    byCourse.computeIfAbsent(row.courseId(), ignored -> new ArrayList<>()).add(row);
                }
            } catch (Exception unavailable) {
                // Preserve the established per-course read behavior if the batched query is unavailable.
                batchReadable = false;
            }
            for (TeacherContactCourse c : batch) {
                List<TeacherContactEnrollmentRow> rows = byCourse.getOrDefault(c.id(), List.of());
                List<TeacherContactsResponse.Person> persons = new ArrayList<>();
                if (!batchReadable || hasTiedEnrollmentTimes(rows)) {
                    // The old query has no tie-breaker. Preserve its actual per-course order.
                    List<TeacherContactStudent> old = userMapper.selectTeacherContactStudents(c.id(), kw);
                    if (old != null) for (TeacherContactStudent u : old) {
                        persons.add(person(u.id(), u.username(), u.nickname(), u.avatar()));
                    }
                } else {
                    for (TeacherContactEnrollmentRow u : rows) {
                        persons.add(person(u.id(), u.username(), u.nickname(), u.avatar()));
                    }
                }
                if (!persons.isEmpty()) {
                    groups.add(TeacherContactsResponse.Group.builder()
                            .courseId(c.id()).courseTitle(c.title()).students(persons).build());
                }
            }
        }
        return TeacherContactsResponse.builder().groups(groups).build();
    }

    private static boolean hasTiedEnrollmentTimes(List<TeacherContactEnrollmentRow> rows) {
        Set<LocalDateTime> seen = new HashSet<>();
        for (TeacherContactEnrollmentRow row : rows) if (!seen.add(row.enrolledAt())) return true;
        return false;
    }

    private static TeacherContactsResponse.Person person(Long id, String username, String nick, String avatar) {
        return TeacherContactsResponse.Person.builder().id(id).username(username).nickname(nick)
                .displayName(nick != null && !nick.isBlank() ? nick : username).avatar(avatar).build();
    }
}
