package com.noncore.assessment.service.impl;

import com.github.pagehelper.PageHelper;
import com.github.pagehelper.PageInfo;
import com.noncore.assessment.entity.*;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.service.CommunityService;
import com.noncore.assessment.util.PageResult;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;
import java.util.function.BiFunction;
import java.util.stream.Collectors;

/**
 * 社区服务实现类
 *
 * @author Assessment System
 */
@Service
public class CommunityServiceImpl implements CommunityService {

    private static final int PAGE_LOOKUP_BATCH_SIZE = 500;

    private final PostMapper postMapper;
    private final PostCommentMapper postCommentMapper;
    private final PostLikeMapper postLikeMapper;
    private final TagMapper tagMapper;
    private final CommentLikeMapper commentLikeMapper;
    private final PostTagMapper postTagMapper;
    private final FileRecordMapper fileRecordMapper;
    private final com.noncore.assessment.service.NotificationService notificationService;

    public CommunityServiceImpl(PostMapper postMapper, PostCommentMapper postCommentMapper,
                                PostLikeMapper postLikeMapper, TagMapper tagMapper,
                                CommentLikeMapper commentLikeMapper, PostTagMapper postTagMapper,
                                FileRecordMapper fileRecordMapper,
                                com.noncore.assessment.service.NotificationService notificationService) {
        this.postMapper = postMapper;
        this.postCommentMapper = postCommentMapper;
        this.postLikeMapper = postLikeMapper;
        this.tagMapper = tagMapper;
        this.commentLikeMapper = commentLikeMapper;
        this.postTagMapper = postTagMapper;
        this.fileRecordMapper = fileRecordMapper;
        this.notificationService = notificationService;
    }

    @Override
    @Transactional
    public Post createPost(Post post, List<String> tags) {
        // 插入帖子
        postMapper.insert(post);

        // 处理标签
        if (tags != null && !tags.isEmpty()) {
            handlePostTags(post.getId(), tags);
        }

        return post;
    }

    @Override
    public Post getPostDetail(Long id, Long userId) {
        // 增加浏览量
        postMapper.incrementViews(id);

        // 获取帖子详情
        Post post = postMapper.selectDetailById(id);
        if (post == null) {
            return null;
        }

        // 获取标签
        List<Tag> postTags = tagMapper.selectByPostId(id);
        post.setTags(postTags);

        // 获取最新评论
        List<PostComment> recentComments = postCommentMapper.selectRecentByPostId(id, 3);
        post.setRecentComments(recentComments);

        // 获取最后回复
        PostComment lastReply = postCommentMapper.selectLastByPostId(id);
        post.setLastReply(lastReply);

        // 检查用户是否已点赞
        if (userId != null) {
            PostLike like = postLikeMapper.selectByPostIdAndUserId(id, userId);
            post.setLiked(like != null);
        }

        return post;
    }

    @Override
    @Transactional
    public Post updatePost(Post post, List<String> tags, Long userId) {
        // 权限校验：仅作者可编辑
        Post exist = postMapper.selectById(post.getId());
        if (exist == null) {
            throw new BusinessException(ErrorCode.DATA_NOT_FOUND, "帖子不存在");
        }
        if (!Objects.equals(exist.getAuthorId(), userId)) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED_OPERATION, "用户无权编辑此帖子");
        }

        // 更新帖子
        postMapper.updateById(post);

        // 重新处理标签
        if (tags != null) {
            handlePostTags(post.getId(), tags);
        }

        return post;
    }

    @Override
    @Transactional
    public void deletePost(Long id, Long userId) {
        Post post = postMapper.selectById(id);
        if (post == null) {
            // Post not found, can be considered as a successful deletion.
            return;
        }
        if (!post.getAuthorId().equals(userId)) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED_OPERATION, "用户无权删除此帖子");
        }
        // 1) 删除该帖子的评论点赞
        List<PostComment> commentList = postCommentMapper.selectByPostId(id, new java.util.HashMap<>());
        if (commentList != null) {
            for (PostComment c : commentList) {
                // 删除该评论的点赞
                commentLikeMapper.deleteByCommentId(c.getId());
                // 删除评论本身
                postCommentMapper.deleteById(c.getId());
            }
        }
        // 2) 删除帖子点赞
        postLikeMapper.deleteByPostId(id);
        // 3) 删除标签关联
        postTagMapper.deleteByPostId(id);
        // 4) 删除关联文件记录与物理文件
        try {
            List<FileRecord> files = fileRecordMapper.selectByPurposeAndRelatedId("community_post", id);
            if (files != null) {
                for (FileRecord f : files) {
                    // 物理文件删除
                    java.nio.file.Path p = java.nio.file.Paths.get(f.getFilePath());
                    try { java.nio.file.Files.deleteIfExists(p); } catch (Exception ignore) {}
                    // 记录删除
                    fileRecordMapper.deleteFileRecord(f.getId());
                }
            }
        } catch (Exception e) {
            // ignore file cleanup errors
        }
        // 5) 删除帖子
        postMapper.deleteById(id);
    }

    @Override
    public PageResult<Post> getPostList(int page, int size, String category, String keyword, String orderBy, Long userId) {
        PageHelper.startPage(page, size);

        Map<String, Object> params = new HashMap<>();
        params.put("category", category);
        params.put("keyword", keyword);
        params.put("orderBy", orderBy);
        params.put("status", "published");

        List<Post> posts = postMapper.selectDetailList(params);

        var pageIds = posts.stream().map(Post::getId).filter(Objects::nonNull).distinct().toList();
        Set<Long> likedPostIds = userId == null ? Set.of()
                : findLikedPageIds(pageIds, userId, postLikeMapper::selectLikedPostIds);
        Map<Long, List<Tag>> tagsByPost = findPageTags(pageIds);
        Map<Long, PostComment> lastReplies = findPageLastReplies(pageIds);
        // 设置标签和点赞状态
        for (Post post : posts) {
            post.setTags(tagsByPost.getOrDefault(post.getId(), List.of()));

            // 检查用户是否已点赞
            if (userId != null) {
                post.setLiked(likedPostIds.contains(post.getId()));
            }

            // 获取最后回复
            post.setLastReply(lastReplies.get(post.getId()));
        }

        PageInfo<Post> pageInfo = new PageInfo<>(posts);
        return PageResult.of(posts, pageInfo.getPageNum(), pageInfo.getPageSize(), pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    @Transactional
    public boolean likePost(Long postId, Long userId) {
        PostLike existingLike = postLikeMapper.selectByPostIdAndUserId(postId, userId);

        if (existingLike != null) {
            // 取消点赞
            postLikeMapper.delete(postId, userId);
            postMapper.decrementLikes(postId);
            return false;
        } else {
            // 点赞
            PostLike like = new PostLike(postId, userId);
            postLikeMapper.insert(like);
            postMapper.incrementLikes(postId);
            return true;
        }
    }

    @Override
    @Transactional
    public PostComment createComment(PostComment comment) {
        // 插入评论
        postCommentMapper.insert(comment);

        // 增加帖子评论数
        postMapper.incrementComments(comment.getPostId());

        // 发送通知：评论/回复
        try {
            Long commenterId = comment.getAuthorId();
            Long postId = comment.getPostId();
            Post post = postMapper.selectById(postId);
            if (post != null) {
                // 1) 通知帖子作者（如果评论者不是作者本人）
                if (post.getAuthorId() != null && !post.getAuthorId().equals(commenterId)) {
                    String snippet = comment.getContent() != null && comment.getContent().length() > 30
                            ? comment.getContent().substring(0, 30) + "..."
                            : (comment.getContent() != null ? comment.getContent() : "");
                    notificationService.sendNotification(post.getAuthorId(), commenterId,
                        "帖子被评论", "你的帖子收到了新评论：" + snippet,
                        "post", "general", "normal", "post", postId);
                }
                // 2) 如果是回复评论，通知父评论作者（如果不是同一人且不是帖子作者）
                if (comment.getParentId() != null) {
                    PostComment parent = postCommentMapper.selectById(comment.getParentId());
                    if (parent != null && parent.getAuthorId() != null
                            && !parent.getAuthorId().equals(commenterId)
                            && !parent.getAuthorId().equals(post.getAuthorId())) {
                        notificationService.sendNotification(parent.getAuthorId(), commenterId,
                            "评论被回复", "你的评论收到了新回复",
                            "post", "general", "normal", "post", postId);
                    }
                }
            }
        } catch (Exception e) {
            // 通知失败不影响评论创建
        }

        return comment;
    }

    @Override
    public PageResult<PostComment> getCommentList(Long postId, int page, int size, Long userId, Long parentId, String orderBy) {
        PageHelper.startPage(page, size);

        Map<String, Object> params = new HashMap<>();
        params.put("postId", postId);
        params.put("status", "published");
        if (parentId != null) {
            params.put("parentId", parentId);
        }
        // orderBy: time(默认) / hot
        params.put("orderBy", orderBy);

        List<PostComment> comments = parentId == null
                ? postCommentMapper.selectDetailList(params)
                : postCommentMapper.selectByPostId(postId, params);

        // 标记当前用户是否点赞过该评论，避免前端状态与后端不一致导致首次点击出现相反增减
        if (userId != null && comments != null && !comments.isEmpty()) {
            var pageIds = comments.stream().map(PostComment::getId).filter(Objects::nonNull).distinct().toList();
            Set<Long> likedCommentIds = findLikedPageIds(pageIds, userId, commentLikeMapper::selectLikedCommentIds);
            comments.forEach(comment -> comment.setLiked(likedCommentIds.contains(comment.getId())));
        }

        PageInfo<PostComment> pageInfo = new PageInfo<>(comments);
        return PageResult.of(comments, pageInfo.getPageNum(), pageInfo.getPageSize(), pageInfo.getTotal(), pageInfo.getPages());
    }

    private Map<Long, PostComment> findPageLastReplies(List<Long> pageIds) {
        Map<Long, PostComment> replies = new HashMap<>();
        for (int start = 0; start < pageIds.size(); start += PAGE_LOOKUP_BATCH_SIZE) {
            int end = Math.min(start + PAGE_LOOKUP_BATCH_SIZE, pageIds.size());
            for (var reply : postCommentMapper.selectLastByPostIds(pageIds.subList(start, end))) {
                replies.put(reply.getPostId(), reply);
            }
        }
        return replies;
    }

    private Map<Long, List<Tag>> findPageTags(List<Long> pageIds) {
        Map<Long, List<Tag>> tags = new HashMap<>();
        for (int start = 0; start < pageIds.size(); start += PAGE_LOOKUP_BATCH_SIZE) {
            int end = Math.min(start + PAGE_LOOKUP_BATCH_SIZE, pageIds.size());
            for (var row : tagMapper.selectByPostIds(pageIds.subList(start, end))) {
                tags.computeIfAbsent(row.getPostId(), unused -> new ArrayList<>()).add(row.getTag());
            }
        }
        return tags;
    }

    // Callers supply non-null, distinct IDs in page order.
    private static Set<Long> findLikedPageIds(List<Long> pageIds, Long userId,
                                              BiFunction<List<Long>, Long, List<Long>> lookup) {
        Set<Long> liked = new HashSet<>();
        for (int start = 0; start < pageIds.size(); start += PAGE_LOOKUP_BATCH_SIZE) {
            int end = Math.min(start + PAGE_LOOKUP_BATCH_SIZE, pageIds.size());
            liked.addAll(lookup.apply(pageIds.subList(start, end), userId));
        }
        return liked;
    }

    @Override
    @Transactional
    public void deleteComment(Long commentId, Long userId) {
        PostComment comment = postCommentMapper.selectById(commentId);
        if (comment == null) {
            return;
        }
        if (!Objects.equals(comment.getAuthorId(), userId)) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED_OPERATION, "用户无权删除该评论");
        }
        postCommentMapper.softDeleteById(commentId);
        postMapper.decrementComments(comment.getPostId());
    }

    @Override
    @Transactional
    public boolean likeComment(Long commentId, Long userId) {
        Integer existCount = commentLikeMapper.selectByCommentIdAndUserId(commentId, userId);
        if (existCount != null && existCount > 0) {
            // 取消点赞
            commentLikeMapper.delete(commentId, userId);
            postCommentMapper.decrementLikes(commentId);
            return false;
        } else {
            // 点赞
            commentLikeMapper.insert(commentId, userId);
            postCommentMapper.incrementLikes(commentId);
            return true;
        }
    }

    @Override
    public Map<String, Object> getCommunityStats() {
        return postMapper.selectCommunityStats();
    }

    @Override
    public List<Map<String, Object>> getHotTopics(int limit) {
        List<Tag> hotTags = tagMapper.selectHotTags(limit);
        return hotTags.stream().map(tag -> {
            Map<String, Object> topic = new HashMap<>();
            topic.put("id", tag.getId());
            topic.put("name", tag.getName());
            topic.put("postCount", tag.getPostsCount());
            return topic;
        }).collect(Collectors.toList());
    }

    @Override
    public List<Map<String, Object>> getActiveUsers(int limit) {
        return postMapper.selectActiveUsers(limit);
    }

    @Override
    public List<Map<String, Object>> getCategoryStats() {
        return postMapper.selectCategoryStats();
    }

    @Override
    public PageResult<Post> searchPostsByTag(String tagName, int page, int size, Long userId) {
        Tag tag = tagMapper.selectByName(tagName);
        if (tag == null) {
            return PageResult.of(Collections.emptyList(), page, size, 0L, 0);
        }

        PageHelper.startPage(page, size);
        Map<String, Object> params = new HashMap<>();
        List<Post> posts = postMapper.selectByTagId(tag.getId(), params);

        PageInfo<Post> pageInfo = new PageInfo<>(posts);
        return PageResult.of(posts, pageInfo.getPageNum(), pageInfo.getPageSize(), pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    public PageResult<Post> getUserPosts(Long userId, int page, int size) {
        PageHelper.startPage(page, size);
        List<Post> posts = selectPublishedUserPosts(userId);

        PageInfo<Post> pageInfo = new PageInfo<>(posts);
        return PageResult.of(posts, pageInfo.getPageNum(), pageInfo.getPageSize(), pageInfo.getTotal(), pageInfo.getPages());
    }

    @Override
    public Post getLatestPublishedUserPost(Long userId) {
        PageHelper.startPage(1, 1, false);
        List<Post> rows = selectPublishedUserPosts(userId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private List<Post> selectPublishedUserPosts(Long userId) {
        return postMapper.selectByUserId(userId, Map.of("status", "published"));
    }

    @Override
    public List<Tag> searchTags(String keyword, int limit) {
        return tagMapper.searchTags(keyword, limit);
    }

    @Override
    public PageResult<PostComment> getUserComments(Long userId, int page, int size) {
        PageHelper.startPage(page, size);
        List<PostComment> list = selectUserCommentsByTime(userId);
        PageInfo<PostComment> pi = new PageInfo<>(list);
        return PageResult.of(list, pi.getPageNum(), pi.getPageSize(), pi.getTotal(), pi.getPages());
    }

    @Override
    public PostComment getLatestUserComment(Long userId) {
        PageHelper.startPage(1, 1, false);
        List<PostComment> rows = selectUserCommentsByTime(userId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private List<PostComment> selectUserCommentsByTime(Long userId) {
        return postCommentMapper.selectByUserId(userId, Map.of("orderBy", "time"));
    }

    /**
     * 处理帖子标签
     */
    private void handlePostTags(Long postId, List<String> tagNames) {
        // 1. 删除旧的标签关联
        postTagMapper.deleteByPostId(postId);

        if (tagNames == null || tagNames.isEmpty()) {
            return;
        }

        // 2. 找出已存在的标签和需要创建的新标签
        List<Tag> existingTags = tagMapper.selectByNames(tagNames);
        Map<String, Long> existingTagMap = existingTags.stream()
                .collect(Collectors.toMap(Tag::getName, Tag::getId));

        List<Tag> newTagsToCreate = new ArrayList<>();
        for (String tagName : tagNames) {
            if (!existingTagMap.containsKey(tagName)) {
                newTagsToCreate.add(new Tag(tagName));
            }
        }

        // 3. 批量创建新标签
        if (!newTagsToCreate.isEmpty()) {
            tagMapper.batchInsert(newTagsToCreate);
            // 将新创建的标签加入到map中
            for (Tag newTag : newTagsToCreate) {
                existingTagMap.put(newTag.getName(), newTag.getId());
            }
        }

        // 4. 批量创建帖子和标签的关联
        List<PostTag> postTagsToInsert = tagNames.stream()
                .map(tagName -> new PostTag(postId, existingTagMap.get(tagName)))
                .collect(Collectors.toList());

        if (!postTagsToInsert.isEmpty()) {
            postTagMapper.batchInsert(postTagsToInsert);
        }
    }
} 