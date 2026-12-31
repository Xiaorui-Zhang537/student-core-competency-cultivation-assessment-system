-- MySQL 8/InnoDB. Run in a dedicated session during low traffic, after checking
-- free space and long transactions. Refuse a table copy or a blocking rebuild.
-- On failure close the session and inspect the error before retrying.
-- Roll back only if this run created the index:
-- ALTER TABLE grades DROP INDEX idx_grade_student_assignment, ALGORITHM=INPLACE, LOCK=NONE;
SET @grade_previous_wait = @@SESSION.lock_wait_timeout;
SET SESSION lock_wait_timeout = 5;
SET @grade_index_ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'grades'
      AND index_type = 'BTREE' AND is_visible = 'YES' AND seq_in_index <= 2
    GROUP BY index_name
    HAVING COUNT(*) = 2 AND COUNT(sub_part) = 0
       AND COUNT(DISTINCT column_name) = 2
       AND SUM(column_name IN ('student_id', 'assignment_id')) = 2
), 'SELECT 1',
   'ALTER TABLE grades ADD INDEX idx_grade_student_assignment (student_id, assignment_id), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE grade_index_change FROM @grade_index_ddl;
EXECUTE grade_index_change;
DEALLOCATE PREPARE grade_index_change;
SET SESSION lock_wait_timeout = @grade_previous_wait;
