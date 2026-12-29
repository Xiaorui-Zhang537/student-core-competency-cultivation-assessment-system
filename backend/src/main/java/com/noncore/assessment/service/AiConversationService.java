package com.noncore.assessment.service;

import com.noncore.assessment.entity.AiConversation;
import com.noncore.assessment.entity.AiMessage;
import com.noncore.assessment.util.PageResult;

import java.util.List;
import java.time.LocalDateTime;

public interface AiConversationService {
    AiConversation createConversation(Long userId, String title, String model, String provider);
    PageResult<AiConversation> listConversations(Long userId, String q, Boolean pinned, Boolean archived, Integer page, Integer size);
    /** 活动流沿用会话列表的第一页顺序（含置顶），但不需要总条数。 */
    AiConversation findFirstConversationForActivity(Long userId);
    /** 已校验所有权的消息第一页；活动摘要只使用这 100 条，不需要总条数。 */
    List<AiMessage> listFirstMessagesForActivity(Long userId, Long conversationId);
    AiConversation getConversation(Long userId, Long conversationId);
    void updateConversationModel(Long userId, Long conversationId, String model);
    void updateConversation(Long userId, Long conversationId, String title, Boolean pinned, Boolean archived);
    void deleteConversation(Long userId, Long conversationId);

    PageResult<AiMessage> listMessages(Long userId, Long conversationId, Integer page, Integer size);
    AiMessage appendMessage(Long userId, Long conversationId, String role, String content, List<Long> attachments);

    String normalizeModel(String model);

    long countAssistantMessagesByModelSince(Long userId, String modelPrefix, LocalDateTime since);

    /**
     * 统计会话消息数（用于判定“首次提问/追问”等行为口径）。
     *
     * @param userId 当前用户ID
     * @param conversationId 会话ID
     * @return 消息条数
     */
    long countMessages(Long userId, Long conversationId);
}


