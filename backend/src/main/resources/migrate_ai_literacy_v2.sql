-- MySQL 8. Existing deployments run this additive migration before deploying the API.
CREATE TABLE IF NOT EXISTS ai_literacy_reviews (
  submission_id BIGINT NOT NULL,
  revision INT NOT NULL,
  source_digest CHAR(64) NOT NULL,
  teacher_id BIGINT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  rubric VARCHAR(32) NOT NULL,
  items JSON NOT NULL,
  a_score TINYINT NULL,
  b_score TINYINT NULL,
  c_score TINYINT NULL,
  d_score TINYINT NULL,
  e_score TINYINT NULL,
  reviewed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (submission_id, revision, source_digest),
  INDEX idx_literacy_review_time (reviewed_at)
) CHARACTER SET utf8mb4;
