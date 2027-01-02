INSERT INTO users (id,username,email,password,role,status,email_verified) VALUES
 (9,'fixtureteacher','teacher@example.test','$2a$10$IBrre.lEwALGnlI3OBjHjuh34309YZwb952G4nTwv7Jag3kTe1UYy','teacher','active',TRUE),
 (2001,'fixturestudent','student@example.test','$2a$10$IBrre.lEwALGnlI3OBjHjuh34309YZwb952G4nTwv7Jag3kTe1UYy','student','active',TRUE);
INSERT INTO courses (id,title,teacher_id,status) VALUES (7,'Synthetic test course',9,'published');
INSERT INTO enrollments (course_id,student_id,status) VALUES (7,2001,'active');
INSERT INTO assignments (id,course_id,teacher_id,title,status,assignment_type) VALUES (1058,7,9,'Synthetic full app run','published','normal');
INSERT INTO users (id,username,email,password,role,status,email_verified) VALUES (101,'fixtureadmin','admin@example.test','$2a$10$IBrre.lEwALGnlI3OBjHjuh34309YZwb952G4nTwv7Jag3kTe1UYy','admin','active',TRUE);
INSERT INTO ai_model_visibility (surface,audience,model_id,visible,default_model)
VALUES ('assistant','student','volc/doubao-seed-2.0-lite',TRUE,TRUE);
INSERT INTO ai_model_visibility (surface,audience,model_id,visible,default_model)
VALUES ('assistant','student','volc/doubao-seed-2.0-mini',TRUE,FALSE),
       ('assistant','teacher','volc/doubao-seed-2.0-pro',TRUE,TRUE),
       ('voice','student','volc/voice-realtime',FALSE,TRUE),
       ('voice','teacher','volc/voice-realtime',TRUE,TRUE),
       ('grading','teacher','volc/doubao-seed-2.0-pro',TRUE,TRUE);
