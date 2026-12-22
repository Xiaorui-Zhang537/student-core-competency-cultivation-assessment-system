package com.noncore.assessment.mapper.projection;

import java.math.BigDecimal;

/** 一个报表作业分批中某学生的非空分值合计和全部匹配行数。 */
public record ReportGradeTotals(Long studentId, BigDecimal scoreSum, Long rowCount) {
}
