import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { communityApi } from '@/api/community.api';
import { confirmedRecordId } from '@/features/shared/postWriteReceipt';
import { handleApiCall } from '@/utils/api-handler';
import { useUIStore } from './ui';
import { i18n } from '@/i18n';
import type {
  Post,
  PostComment,
  CommunityStats,
  HotTopic,
  ActiveUser,
  PostCreationRequest,
} from '@/types/community';
import type { PaginatedResponse } from '@/types/api';

// The client unwraps {code: 200, data: null} to null, but passes a no-data
// envelope through. Do not remove anything on an unrecognised response.
async function confirmVoidWrite(request: Promise<unknown>) {
  const receipt = await request;
  if (receipt === null) return true;
  if (receipt && typeof receipt === 'object' && !Array.isArray(receipt)) {
    if ('code' in receipt && receipt.code === 200) return true;
    if ('message' in receipt && typeof receipt.message === 'string') throw new Error(receipt.message);
  }
  throw new Error(); // handleApiCall displays the action-specific fallback.
}

export const useCommunityStore = defineStore('community', () => {
  const uiStore = useUIStore();

  // State
  const posts = ref<Post[]>([]);
  const totalPosts = ref(0);
  const currentPost = ref<Post | null>(null);
  const comments = ref<PostComment[]>([]);
  const totalComments = ref(0);
  const stats = ref<CommunityStats | null>(null);
  const hotTopics = ref<HotTopic[]>([]);
  const activeUsers = ref<ActiveUser[]>([]);

  const loading = computed(() => uiStore.loading);

  // Actions
  type PostsQuery = Parameters<typeof communityApi.getPosts>[0];
  const postsLoading = ref(false);
  const postsError = ref<string | null>(null);
  let postsRead = 0;
  let lastPostsQuery: PostsQuery = {};
  const fetchPosts = async (params: PostsQuery) => {
    const read = ++postsRead;
    lastPostsQuery = { ...params };
    postsLoading.value = true;
    postsError.value = null;
    // 兼容后端排序参数：将 popular 映射为 hot
    const orderBy = params?.orderBy === 'popular' ? 'hot' : params?.orderBy;
    try {
      const response = await communityApi.getPosts({ ...params, orderBy });
      if (read !== postsRead) return;
      const data = response as unknown as PaginatedResponse<any>;
      // 字段兼容映射
      const normalizeAuthor = (obj: any) => {
        if (!obj) return undefined
        if (obj.author && (obj.author.avatar || obj.author.username || obj.author.nickname)) {
          // 内部已有 author 对象，兜底填充 avatar
          const av = obj.author.avatar || obj.authorAvatar || obj.author_avatar || obj.avatar || obj.avatarUrl || obj.author_avatar_url
          return { ...obj.author, avatar: av }
        }
        if (obj.authorUsername || obj.author_display_name || obj.authorNickname || obj.author_nickname) {
          return {
            username: obj.authorUsername || obj.author_username,
            nickname: obj.authorNickname || obj.author_nickname,
            avatar: obj.authorAvatar || obj.author_avatar || obj.avatar || obj.avatarUrl || obj.author_avatar_url,
          }
        }
        return undefined
      }

      posts.value = (data.items || []).map((p: any) => {
        const author = normalizeAuthor(p)
        return {
          ...p,
          viewCount: p.viewCount ?? p.views ?? 0,
          likeCount: p.likeCount ?? p.likesCount ?? 0,
          commentCount: p.commentCount ?? p.commentsCount ?? 0,
          isLiked: p.isLiked ?? p.liked ?? false,
          author,
        } as Post
      });
      totalPosts.value = data.total;
    } catch (e: any) {
      if (read === postsRead) postsError.value = e?.response?.data?.message || e?.message || '获取帖子列表失败';
    } finally {
      if (read === postsRead) postsLoading.value = false;
    }
  };

  // 详情读请求只属于发起它的访问；不让已离开的页面改动新帖或提示错误。
  const postDetailLoading = ref(false);
  const failedDetailId = ref<number | null>(null);
  let postDetailRead = 0;
  const fetchPostById = async (id: number, isCurrentVisit: () => boolean) => {
    const read = ++postDetailRead;
    const isCurrent = () => read === postDetailRead && isCurrentVisit();
    postDetailLoading.value = true;
    failedDetailId.value = null;
    try {
      const response = await communityApi.getPostById(id);
      const r: any = response && typeof response === 'object' && 'data' in response ? (response as any).data : response;
      if (!isCurrent()) return false;
      // 缺失记录返回 success(null)；non_null 序列化时只剩 code 和 message。
      if (r === null || (r?.code === 200 && typeof r.message === 'string'
          && Object.keys(r).every(key => key === 'code' || key === 'message'))) return false;
      if ([401, 403, 404].includes(r?.code)) return false;
      if (!['number', 'string'].includes(typeof r?.id) || Number(r.id) !== id) {
        failedDetailId.value = id;
        return false;
      }
      const normalizeAuthor = (obj: any) => {
        if (!obj) return undefined
        if (obj.author && (obj.author.avatar || obj.author.username || obj.author.nickname)) {
          const av = obj.author.avatar || obj.authorAvatar || obj.author_avatar || obj.avatar || obj.avatarUrl || obj.author_avatar_url
          return { ...obj.author, avatar: av }
        }
        if (obj.authorUsername || obj.author_display_name || obj.authorNickname || obj.author_nickname) {
          return {
            username: obj.authorUsername || obj.author_username,
            nickname: obj.authorNickname || obj.author_nickname,
            avatar: obj.authorAvatar || obj.author_avatar || obj.avatar || obj.avatarUrl || obj.author_avatar_url,
          }
        }
        return undefined
      }

      currentPost.value = {
        ...(r as any),
        viewCount: r.viewCount ?? r.views ?? 0,
        likeCount: r.likeCount ?? r.likesCount ?? r.likes ?? 0,
        commentCount: r.commentCount ?? r.commentsCount ?? r.comment_count ?? 0,
        isLiked: r.isLiked ?? r.liked ?? false,
        author: normalizeAuthor(r),
      } as unknown as Post;
      return true;
    } catch (e: any) {
      if (!isCurrent()) return false;
      if (![401, 403, 404].includes(e?.code)) {
        failedDetailId.value = id;
        return false;
      }
      uiStore.showNotification({
        type: 'error', title: i18n.global.t('app.notifications.error.title') as string,
        message: e?.message || '获取帖子详情失败',
      });
      return false;
    } finally {
      if (read === postDetailRead) postDetailLoading.value = false;
    }
  };

  // 创建与列表刷新分别确认；读取失败不能触发再次发帖。
  // A stale visit must not report a write failure in a different post's view.
  const writeForVisit = async <T>(request: () => Promise<T>, isCurrent: () => boolean) => {
    try { return await request(); }
    catch (error) {
      if (isCurrent()) throw error;
      return null;
    }
  };
  const createPost = (data: PostCreationRequest, isCurrent: () => boolean) =>
    handleApiCall(() => writeForVisit(() => communityApi.createPost(data), isCurrent), uiStore, '发布帖子失败');

  const toggleLikePost = async (id: number) => {
    const response = await handleApiCall(
      () => communityApi.likePost(id),
      uiStore,
      '操作失败'
    );
    if (response) {
      const liked = (response as any).liked as boolean;
      // Update post in the list
      const postInList = posts.value.find(p => p.id === id);
      if (postInList) {
        postInList.isLiked = liked;
        const current = Number((postInList as any).likeCount) || 0;
        (postInList as any).likeCount = current + (liked ? 1 : -1);
      }
      // Update current post if it's the one
      if (currentPost.value && currentPost.value.id === id) {
        currentPost.value.isLiked = liked;
        const current = Number((currentPost.value as any).likeCount) || 0;
        (currentPost.value as any).likeCount = current + (liked ? 1 : -1);
      }
    }
  };

  const deletePost = async (postId: number, isCurrent = () => true) => {
    const deleted = await handleApiCall(
      () => confirmVoidWrite(communityApi.deletePost(postId)), uiStore, '删除帖子失败'
    );
    if (!deleted || !isCurrent()) return null;
    const remaining = posts.value.filter(p => p.id !== postId);
    const removedFromPage = remaining.length < posts.value.length;
    if (removedFromPage) {
      posts.value = remaining;
      totalPosts.value = Math.max(0, totalPosts.value - 1);
    }
    if (currentPost.value?.id === postId) currentPost.value = null;
    return { removedFromPage };
  }

  const updatePost = async (id: number, data: Partial<PostCreationRequest>, isCurrent: () => boolean) => {
    const response = await handleApiCall(
      () => writeForVisit(() => communityApi.updatePost(id, data), isCurrent),
      uiStore,
      '编辑帖子失败'
    );
    // A PUT receipt is not a complete post or list row; refresh only after it matches.
    const returned = confirmedRecordId(response);
    return returned !== undefined && String(returned) === String(id);
  }

  const fetchComments = async (postId: number, params: { page?: number; size?: number; orderBy?: 'time' | 'hot'; parentId?: number }, isCurrent = () => true) => {
    const response = await handleApiCall(
      () => communityApi.getCommentsByPostId(postId, params),
      uiStore,
      '获取评论失败'
    );
    if (response && isCurrent()) {
      const data = response as unknown as PaginatedResponse<any>;
      const toBool = (v: any) => v === true || v === 1 || v === '1' || v === 'true';
      const toNum = (v: any) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(0, n) : 0;
      };
      // 规范字段：likesCount/liked -> likeCount/isLiked；作者映射
      comments.value = (data.items || []).map((c: any) => ({
        ...c,
        likeCount: toNum(c.likeCount ?? c.likesCount ?? 0),
        isLiked: toBool(c.isLiked ?? c.liked ?? false),
        author: c.author || (c.authorUsername || c.author_display_name
          ? { username: c.authorUsername || c.author_username, nickname: c.authorNickname || c.author_nickname, avatar: c.authorAvatar || c.author_avatar }
          : undefined),
      })) as PostComment[];
      totalComments.value = data.total;
      return comments.value;
    }
    return null;
  };

  const toggleLikeComment = async (commentId: number) => {
    const response = await handleApiCall(
      () => communityApi.likeComment(commentId),
      uiStore,
      '操作失败'
    );
    if (response) {
      const liked = (response as any).liked as boolean;
      return liked
    }
    return undefined
  }

  const postComment = async (postId: number, content: string, parentId?: number, isCurrent = () => true) => {
    const response = await handleApiCall(
        async () => {
          const created: unknown = await communityApi.createComment(postId, content, parentId);
          if (created && typeof created === 'object' && !Array.isArray(created)) {
            if ('id' in created && (
              (typeof created.id === 'number' && Number.isInteger(created.id) && created.id > 0) ||
              (typeof created.id === 'string' && /^[1-9]\d*$/.test(created.id))
            )) return true;
            if ('message' in created && typeof created.message === 'string') throw new Error(created.message);
          }
          throw new Error();
        },
        uiStore,
        '发表评论失败'
    );
    if (!response) return false;
    // 顶层编辑器会按当前排序刷新；回复另行刷新该节点和帖子计数。
    if (parentId != null && isCurrent()) await fetchComments(postId, {}, isCurrent);
    return true;
  };

  const deleteComment = async (commentId: number, postId: number, isCurrent = () => true) => {
    const deleted = await handleApiCall(
      () => confirmVoidWrite(communityApi.deleteComment(commentId)), uiStore, '删除评论失败'
    );
    if (!deleted) return false;
    if (isCurrent()) await fetchComments(postId, {}, isCurrent);
    return true;
  }

  const fetchCommunityStats = async () => {
      const response = await handleApiCall(() => communityApi.getCommunityStats(), uiStore, '获取社区统计数据失败');
      if(response) {
        const r: any = response;
        stats.value = {
          totalPosts: r.totalPosts ?? r.total_posts ?? 0,
          totalUsers: r.totalUsers ?? r.active_members ?? r.activeUsers ?? 0,
          totalComments: r.totalComments ?? r.total_comments ?? 0,
          activeUsersToday: r.activeUsersToday ?? r.today_active_users ?? r.active_users_today ?? r.today_posts ?? 0,
        } as CommunityStats;
      }
  };

  const fetchHotTopics = async () => {
    const response = await handleApiCall(() => communityApi.getHotTopics(), uiStore, '获取热门话题失败');
    if(response) {
      const arr = (response as any[]) || [];
      hotTopics.value = arr.map((t: any) => ({
        topic: t.topic ?? t.name ?? t.tag ?? '',
        postCount: t.postCount ?? t.count ?? 0,
      }));
    }
  };
  
  const fetchActiveUsers = async () => {
    const response = await handleApiCall(() => communityApi.getActiveUsers(), uiStore, '获取活跃用户失败');
    if(response) {
      const arr = (response as any[]) || [];
      activeUsers.value = arr.map((u: any) => ({
        userId: u.userId ?? u.id,
        username: u.username ?? u.name,
        nickname: u.nickname ?? u.name ?? u.username,
        avatarUrl: u.avatarUrl ?? u.avatar,
        postCount: u.postCount ?? u.post_count ?? 0,
      }));
    }
  };


  return {
    posts,
    totalPosts,
    currentPost,
    comments,
    totalComments,
    stats,
    hotTopics,
    activeUsers,
    loading,
    fetchPosts,
    postsLoading,
    postsError,
    retryPosts: () => fetchPosts(lastPostsQuery),
    refreshPostsPage: (page: number) => fetchPosts({ ...lastPostsQuery, page }),
    fetchPostById,
    postDetailLoading,
    failedDetailId,
    createPost,
    toggleLikePost,
    deletePost,
    updatePost,
    fetchComments,
    postComment,
    toggleLikeComment,
    deleteComment,
    fetchCommunityStats,
    fetchHotTopics,
    fetchActiveUsers,
  };
});
