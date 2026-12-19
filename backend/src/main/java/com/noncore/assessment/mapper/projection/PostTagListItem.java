package com.noncore.assessment.mapper.projection;

import com.noncore.assessment.entity.Tag;
import lombok.Data;

/** 保留原标签映射的帖子标签查询结果。 */
@Data
public class PostTagListItem {
    private Long linkId;
    private Long postId;
    private Tag tag;
}
