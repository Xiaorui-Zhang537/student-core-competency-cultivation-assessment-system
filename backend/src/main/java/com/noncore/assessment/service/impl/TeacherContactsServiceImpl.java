package com.noncore.assessment.service.impl;

import com.noncore.assessment.dto.response.TeacherContactsResponse;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.mapper.projection.TeacherContactCourse;
import com.noncore.assessment.mapper.projection.TeacherContactStudent;
import com.noncore.assessment.service.TeacherContactsService;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

@Service
public class TeacherContactsServiceImpl implements TeacherContactsService {

    private final CourseMapper courseMapper;
    private final UserMapper userMapper;

    public TeacherContactsServiceImpl(CourseMapper courseMapper, UserMapper userMapper) {
        this.courseMapper = courseMapper;
        this.userMapper = userMapper;
    }

    @Override
    public TeacherContactsResponse listContactsByCourses(Long teacherId, String keyword) {
        List<TeacherContactCourse> courses = courseMapper.selectTeacherContactCourses(teacherId);
        List<TeacherContactsResponse.Group> groups = new ArrayList<>();
        String kw = (keyword == null || keyword.isBlank()) ? null : ("%" + keyword.trim() + "%");
        for (TeacherContactCourse c : courses) {
            if (!Objects.equals(teacherId, c.teacherId())) continue;
            List<TeacherContactStudent> students = userMapper.selectTeacherContactStudents(c.id(), kw);
            if (students == null || students.isEmpty()) continue;
            List<TeacherContactsResponse.Person> persons = new ArrayList<>();
            for (TeacherContactStudent u : students) {
                final String nick = u.nickname();
                final String guessName = (nick != null && !nick.isBlank()) ? nick : u.username();
                persons.add(TeacherContactsResponse.Person.builder()
                        .id(u.id())
                        .username(u.username())
                        .nickname(nick)
                        .displayName(guessName)
                        .avatar(u.avatar())
                        .build());
            }
            groups.add(TeacherContactsResponse.Group.builder()
                    .courseId(c.id())
                    .courseTitle(c.title())
                    .students(persons)
                    .build());
        }
        return TeacherContactsResponse.builder().groups(groups).build();
    }
}


