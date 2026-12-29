package com.noncore.assessment.service.impl;

import com.noncore.assessment.dto.response.TeacherContactsResponse;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.mapper.projection.TeacherContactCourse;
import com.noncore.assessment.mapper.projection.TeacherContactEnrollment;
import com.noncore.assessment.service.TeacherContactsService;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

@Service
public class TeacherContactsServiceImpl implements TeacherContactsService {

    private static final int CONTACT_COURSES_PER_BATCH = 200;

    private final CourseMapper courseMapper;
    private final UserMapper userMapper;

    public TeacherContactsServiceImpl(CourseMapper courseMapper, UserMapper userMapper) {
        this.courseMapper = courseMapper;
        this.userMapper = userMapper;
    }

    @Override
    public TeacherContactsResponse listContactsByCourses(Long teacherId, String keyword) {
        List<TeacherContactCourse> courses = courseMapper.selectTeacherContactCourses(teacherId).stream()
                .filter(c -> Objects.equals(teacherId, c.teacherId())).toList();
        List<TeacherContactsResponse.Group> groups = new ArrayList<>();
        String kw = (keyword == null || keyword.isBlank()) ? null : ("%" + keyword.trim() + "%");
        for (int start = 0; start < courses.size(); start += CONTACT_COURSES_PER_BATCH) {
            var batch = courses.subList(start, Math.min(start + CONTACT_COURSES_PER_BATCH, courses.size()));
            var courseIds = batch.stream().map(TeacherContactCourse::id).toList();
            Map<Long, List<TeacherContactsResponse.Person>> byCourse = new HashMap<>();
            for (var row : userMapper.selectTeacherContactEnrollments(courseIds, kw)) {
                byCourse.computeIfAbsent(row.courseId(), ignored -> new ArrayList<>()).add(toPerson(row));
            }
            // Retain header order (course creation time), not the IN query's course-ID order.
            for (var course : batch) {
                var students = byCourse.get(course.id());
                if (students != null) {
                    groups.add(TeacherContactsResponse.Group.builder().courseId(course.id())
                            .courseTitle(course.title()).students(students).build());
                }
            }
        }
        return TeacherContactsResponse.builder().groups(groups).build();
    }

    private static TeacherContactsResponse.Person toPerson(TeacherContactEnrollment row) {
        String nick = row.nickname();
        return TeacherContactsResponse.Person.builder().id(row.id()).username(row.username()).nickname(nick)
                .displayName(nick != null && !nick.isBlank() ? nick : row.username()).avatar(row.avatar()).build();
    }
}
