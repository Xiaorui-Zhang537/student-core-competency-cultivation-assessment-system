-- Disposable fixture for H2 MySQL mode or isolated MySQL: only columns read/written by the exercised mappers.
CREATE TABLE users (
  id BIGINT PRIMARY KEY, nickname VARCHAR(100), username VARCHAR(100), avatar VARCHAR(500),
  email VARCHAR(255), password VARCHAR(255), role VARCHAR(30), status VARCHAR(30),
  first_name VARCHAR(100), last_name VARCHAR(100), student_no VARCHAR(50), teacher_no VARCHAR(50),
  gender VARCHAR(30), mbti VARCHAR(10), bio TEXT, birthday DATE, country VARCHAR(100),
  province VARCHAR(100), city VARCHAR(100), phone VARCHAR(50), school VARCHAR(255), subject VARCHAR(100),
  grade VARCHAR(50), email_verified BOOLEAN DEFAULT FALSE, deleted BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP, updated_at TIMESTAMP
);
CREATE TABLE courses (id BIGINT PRIMARY KEY, title VARCHAR(200), teacher_id BIGINT, deleted BOOLEAN DEFAULT FALSE);
CREATE TABLE assignments (
  id BIGINT PRIMARY KEY, course_id BIGINT NOT NULL, teacher_id BIGINT NOT NULL, title VARCHAR(200) NOT NULL,
  description TEXT, requirements TEXT, max_score DECIMAL(5,2), due_date TIMESTAMP, allow_late BOOLEAN,
  max_attempts INT, file_types VARCHAR(200), status VARCHAR(20) NOT NULL, assignment_type VARCHAR(20), lesson_id BIGINT,
  submission_count INT DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, deleted BOOLEAN DEFAULT FALSE
);
CREATE TABLE submissions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY, assignment_id BIGINT NOT NULL, student_id BIGINT NOT NULL,
  content TEXT, file_name VARCHAR(200), file_path VARCHAR(500), attachment_ids TEXT, submission_count INT, status VARCHAR(20) NOT NULL,
  submitted_at TIMESTAMP, is_late BOOLEAN, created_at TIMESTAMP, updated_at TIMESTAMP,
  UNIQUE (assignment_id, student_id), FOREIGN KEY (assignment_id) REFERENCES assignments(id)
);
CREATE TABLE file_records (
  id BIGINT AUTO_INCREMENT PRIMARY KEY, original_name VARCHAR(255) NOT NULL, saved_name VARCHAR(255) NOT NULL,
  file_path VARCHAR(500) NOT NULL, file_size BIGINT NOT NULL, file_type VARCHAR(100), mime_type VARCHAR(100),
  uploader_id BIGINT NOT NULL, related_type VARCHAR(50), related_id BIGINT, download_count INT DEFAULT 0,
  created_at TIMESTAMP, FOREIGN KEY (uploader_id) REFERENCES users(id)
);
CREATE TABLE grades (
  id BIGINT AUTO_INCREMENT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT, submission_id BIGINT, grader_id BIGINT,
  score DECIMAL(5,2), max_score DECIMAL(5,2), percentage DECIMAL(5,2), grade_level VARCHAR(10), feedback TEXT,
  status VARCHAR(20), strengths TEXT, improvements TEXT, allow_resubmit BOOLEAN, resubmit_until TIMESTAMP,
  reviewed_submission_count INT, rubric_json TEXT, regrade_reason TEXT, created_at TIMESTAMP, updated_at TIMESTAMP, published_at TIMESTAMP, deleted BOOLEAN
);
CREATE TABLE enrollments (course_id BIGINT NOT NULL, student_id BIGINT NOT NULL, status VARCHAR(20));
INSERT INTO users (id, username) VALUES (9, 'synthetic teacher'), (2001, 'synthetic student'), (2002, 'synthetic graded student');
INSERT INTO enrollments (course_id, student_id, status) VALUES (7, 2002, 'active');
INSERT INTO courses (id, title, teacher_id) VALUES (7, 'synthetic course', 9);
INSERT INTO assignments (id, course_id, teacher_id, title, allow_late, status, assignment_type) VALUES
  (1, 7, 9, 'serial assertions', FALSE, 'published', 'normal'),
  (2, 7, 9, 'draft promotion rollback', FALSE, 'published', 'normal'),
  (50, 7, 9, '50 students', FALSE, 'published', 'normal'),
  (100, 7, 9, '100 students', FALSE, 'published', 'normal'),
  (200, 7, 9, '200 students', FALSE, 'published', 'normal'),
  (1024, 7, 9, 'HTTP warmup', FALSE, 'published', 'normal'),
  (1050, 7, 9, '50 HTTP students', FALSE, 'published', 'normal'),
  (1051, 7, 9, 'HTTP retry and readback', FALSE, 'published', 'normal'),
  (1052, 7, 9, 'HTTP JSON draft promotion', FALSE, 'published', 'normal'),
  (1053, 7, 9, 'HTTP form draft promotion', FALSE, 'published', 'normal'),
  (1054, 7, 9, 'HTTP overlapping draft retry', FALSE, 'published', 'normal'),
  (1055, 7, 9, 'HTTP attachment upload and readback', FALSE, 'published', 'normal'),
  (1056, 7, 9, 'HTTP multipart attachment', FALSE, 'published', 'normal'),
  (1057, 7, 9, 'HTTP attachment rejection and retry', FALSE, 'published', 'normal'),
  (1058, 7, 9, 'HTTP normal role login and submission', FALSE, 'published', 'normal'),
  (1071, 7, 9, 'HTTP manual grade draft and publish', FALSE, 'published', 'normal'),
  (1072, 7, 9, 'HTTP manual grade immediate publish', FALSE, 'published', 'normal'),
  (1100, 7, 9, '100 HTTP students', FALSE, 'published', 'normal'),
  (1200, 7, 9, '200 HTTP students', FALSE, 'published', 'normal'),
  (1300, 7, 9, 'HTTP comparison 1300', FALSE, 'published', 'normal'),
  (1301, 7, 9, 'HTTP comparison 1301', FALSE, 'published', 'normal'),
  (1302, 7, 9, 'HTTP comparison 1302', FALSE, 'published', 'normal'),
  (1303, 7, 9, 'HTTP comparison 1303', FALSE, 'published', 'normal'),
  (1304, 7, 9, 'HTTP comparison 1304', FALSE, 'published', 'normal'),
  (1310, 7, 9, 'HTTP comparison 1310', FALSE, 'published', 'normal'),
  (1311, 7, 9, 'HTTP comparison 1311', FALSE, 'published', 'normal'),
  (1312, 7, 9, 'HTTP comparison 1312', FALSE, 'published', 'normal'),
  (1313, 7, 9, 'HTTP comparison 1313', FALSE, 'published', 'normal'),
  (1314, 7, 9, 'HTTP comparison 1314', FALSE, 'published', 'normal');
UPDATE users SET role='student', status='active' WHERE id IN (2001,2002);
UPDATE users SET role='teacher', status='active' WHERE id=9;
INSERT INTO enrollments (course_id, student_id, status) VALUES (7, 2001, 'active');
