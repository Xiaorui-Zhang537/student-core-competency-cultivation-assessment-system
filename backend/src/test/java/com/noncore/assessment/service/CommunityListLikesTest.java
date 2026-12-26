package com.noncore.assessment.service;

import com.github.pagehelper.PageHelper;
import com.noncore.assessment.entity.Post;
import com.noncore.assessment.entity.PostComment;
import com.noncore.assessment.mapper.CommentLikeMapper;
import com.noncore.assessment.mapper.PostCommentMapper;
import com.noncore.assessment.mapper.PostLikeMapper;
import com.noncore.assessment.mapper.PostMapper;
import com.noncore.assessment.mapper.TagMapper;
import com.noncore.assessment.service.impl.CommunityServiceImpl;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.fail;

class CommunityListLikesTest {
    @AfterEach
    void clearFixturePage() {
        // The fixture uses mapper proxies rather than the PageHelper SQL interceptor.
        PageHelper.clearPage();
    }

    @Test
    void onlyLooksUpVisiblePageIdsAndKeepsOrdering() {
        var rows = LongStream.rangeClosed(1, 501).mapToObj(CommunityListLikesTest::post).toList();
        List<Integer> batchSizes = new ArrayList<>();
        var likes = stub(PostLikeMapper.class, "selectLikedPostIds", args -> {
            var ids = (List<?>) args[0];
            assertEquals(19L, args[1]);
            batchSizes.add(ids.size());
            return ids.contains(501L) ? List.of(501L) : List.of(2L);
        });
        var service = fixture(rows, List.of(), likes, null);
        var result = service.getPostList(1, 501, null, null, "latest", 19L);
        assertEquals(rows, result.getItems());
        assertEquals(List.of(500, 1), batchSizes);
        assertEquals(List.of(2L, 501L), rows.stream().filter(p -> Boolean.TRUE.equals(p.getLiked()))
                .map(Post::getId).toList());
    }

    @Test
    void keepsTheReplyOrderAndSkipsLikesWithoutAnAccountOrRows() {
        var comments = List.of(comment(10), comment(11), comment(12));
        var likes = stub(CommentLikeMapper.class, "selectLikedCommentIds", args -> {
            assertEquals(List.of(10L, 11L, 12L), args[0]);
            assertEquals(19L, args[1]);
            return List.of(10L, 12L);
        });
        var service = fixture(List.of(post(1)), comments, null, likes);
        assertEquals(1, service.getPostList(1, 20, null, null, "latest", null).getItems().size());
        var result = service.getCommentList(1L, 1, 20, 19L, 10L, "hot");
        assertEquals(comments, result.getItems());
        assertEquals(List.of(true, false, true), comments.stream().map(PostComment::getLiked).toList());
        var empty = fixture(List.of(), List.of(),
                stub(PostLikeMapper.class, "selectLikedPostIds", args -> fail("empty page")),
                stub(CommentLikeMapper.class, "selectLikedCommentIds", args -> fail("empty page")));
        assertEquals(List.of(), empty.getPostList(1, 20, null, null, "latest", 19L).getItems());
        assertEquals(List.of(), empty.getCommentList(1L, 1, 20, 19L, null, "time").getItems());
    }

    @Test
    void onlyNormalizesLookupKeysAndKeepsEveryRow() {
        var posts = List.of(post(12), new Post(), post(10), post(12));
        var comments = List.of(comment(12), new PostComment(), comment(10), comment(12));
        Function<Object[], Object> lookup = args -> {
            assertEquals(List.of(12L, 10L), args[0]);
            return List.of(12L);
        };
        var service = fixture(posts, comments, stub(PostLikeMapper.class, "selectLikedPostIds", lookup),
                stub(CommentLikeMapper.class, "selectLikedCommentIds", lookup));
        var postResult = service.getPostList(1, 20, null, null, "latest", 19L);
        var commentResult = service.getCommentList(1L, 1, 20, 19L, null, "time");
        assertEquals(List.of(true, false, false, true), postResult.getItems().stream().map(Post::getLiked).toList());
        assertEquals(List.of(true, false, false, true), commentResult.getItems().stream().map(PostComment::getLiked).toList());
    }

    private static CommunityService fixture(List<Post> posts, List<PostComment> comments,
                                            PostLikeMapper likes, CommentLikeMapper commentLikes) {
        var postMapper = stub(PostMapper.class, "selectDetailList", args -> posts);
        var commentMapper = stub(PostCommentMapper.class, null, args -> switch ((String) args[0]) {
            case "selectByPostId", "selectDetailList" -> comments;
            case "selectLastByPostIds" -> List.of();
            default -> fail("Unexpected comment mapper call: " + args[0]);
        });
        var tagMapper = stub(TagMapper.class, "selectByPostIds", args -> List.of());
        return new CommunityServiceImpl(postMapper, commentMapper, likes, tagMapper, commentLikes,
                null, null, null);
    }

    private static <T> T stub(Class<T> type, String methodName, Function<Object[], Object> f) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> {
                    if (methodName == null) return f.apply(new Object[]{method.getName()});
                    assertEquals(methodName, method.getName());
                    return f.apply(args);
                }));
    }

    private static Post post(long id) {
        var post = new Post();
        post.setId(id);
        return post;
    }

    private static PostComment comment(long id) {
        var comment = new PostComment();
        comment.setId(id);
        return comment;
    }
}
