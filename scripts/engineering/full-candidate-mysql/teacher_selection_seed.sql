-- Only the owned restore fixture uses these synthetic course/learner rows.
INSERT INTO courses (id,title,teacher_id,status) VALUES (20,'Second analytics fixture',9,'published');
INSERT INTO users (id,username,email,password,role,status,email_verified)
VALUES (2995,'fixture-selection-learner','fixture-selection-learner@example.test','unused','student','active',TRUE);
INSERT INTO enrollments (course_id,student_id,status) VALUES (20,2995,'active');
INSERT INTO assignments (id,course_id,teacher_id,title,status,assignment_type)
VALUES (2010,20,9,'Second course assignment','published','normal');
