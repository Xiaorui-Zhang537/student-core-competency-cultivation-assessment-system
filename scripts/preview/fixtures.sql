UPDATE courses SET start_date = CURRENT_DATE - 30, end_date = CURRENT_DATE + 90;
UPDATE assignments SET due_date = CURRENT_TIMESTAMP + 14;
UPDATE assignments SET title='English writing • AI feedback',file_types='txt,pdf,docx', requirements='Discuss a benefit and a limitation of AI feedback. Explain how you checked one suggestion.',description='Write about using AI for peer feedback.' WHERE id=1002;
INSERT INTO submissions (id,assignment_id,student_id,content,submission_count,status,submitted_at,is_late,created_at,updated_at)
VALUES(5100,1002,11,'AI feedback helped me notice that my opening claim was too broad. The assistant suggested that all learners improve with instant feedback, but our class survey only covered volunteers. I checked the survey and changed all learners to the students in our sample. I kept my original example because it described a classroom discussion that the assistant had never seen.',1,'submitted',NOW(),0,NOW(),NOW());
UPDATE users SET password=(SELECT password FROM users WHERE username='student_lin') WHERE username='admin';
CREATE ALIAS IF NOT EXISTS SHA2 FOR "PreviewSql.sha2";
