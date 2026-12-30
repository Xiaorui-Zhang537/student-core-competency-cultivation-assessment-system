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
    // 详情读取只由当前详情管理，不占用其他页面的全局 loading。
    let response: unknown;
    try {
      response = await communityApi.getCommentsByPostId(postId, params);
      if (!isCurrent()) return null;
      if (!response || typeof response !== 'object' || Array.isArray(response)) throw new Error('Invalid comment page');
      const data = response as Partial<PaginatedResponse<any>>;
      const total = typeof data.total === 'string' && /^\d+$/.test(data.total) ? Number(data.total) : data.total;
      if (!Array.isArray(data.items) || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0
          || data.items.some(row => !row || typeof row !== 'object' || Array.isArray(row)
            || confirmedRecordId(row) === undefined
            || (row.postId != null && String(row.postId) !== String(postId)))) throw new Error('Invalid comment page');
      const toBool = (v: any) => v === true || v === 1 || v === '1' || v === 'true';
      const toNum = (v: any) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(0, n) : 0;
      };
      // 规范字段：likesCount/liked -> likeCount/isLiked；作者映射
      comments.value = data.items.map((c: any) => ({
        ...c,
        likeCount: toNum(c.likeCount ?? c.likesCount ?? 0),
        isLiked: toBool(c.isLiked ?? c.liked ?? false),
        author: c.author || (c.authorUsername || c.author_display_name
          ? { username: c.authorUsername || c.author_username, nickname: c.authorNickname || c.author_nickname, avatar: c.authorAvatar || c.author_avatar }
          : undefined),
      })) as PostComment[];
      totalComments.value = total;
      return comments.value;
    } catch (e: any) {
      if (isCurrent()) uiStore.showNotification({
        type: 'error', title: i18n.global.t('app.notifications.error.title'),
        message: e?.response?.data?.message || e?.message || '获取评论失败',
      });
      return null;
    }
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
        () => writeForVisit(async () => {
          const created: unknown = await communityApi.createComment(postId, content, parentId);
          if (created && typeof created === 'object' && !Array.isArray(created)) {
            if ('id' in created && (
              (typeof created.id === 'number' && Number.isInteger(created.id) && created.id > 0) ||
              (typeof created.id === 'string' && /^[1-9]\d*$/.test(created.id))
            )) return true;
            if ('message' in created && typeof created.message === 'string') throw new Error(created.message);
          }
          throw new Error();
        }, isCurrent),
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
      () => writeForVisit(() => confirmVoidWrite(communityApi.deleteComment(commentId)), isCurrent), uiStore, '删除评论失败'
    );
    if (!deleted) return false;
    if (isCurrent()) await fetchComments(postId, {}, isCurrent);
    return true;
  }

  // 统计属于当前页面；不通过全局 loading 或通知改变帖子列表的状态。
  const fetchCommunityStats = async (): Promise<CommunityStats> => {
    const raw = await communityApi.getCommunityStats();
    const count = (...keys: string[]): number | null => {
      for (const key of keys) {
        const value = raw?.[key];
        const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
        if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) return n;
      }
      return null;
    };
    return {
      totalPosts: count('totalPosts', 'total_posts'),
      totalUsers: count('totalUsers', 'active_members', 'activeUsers'),
      totalComments: count('totalComments', 'total_comments'),
      // today_posts 是帖子数，不是发帖及评论的独立用户数。
      activeUsersToday: count('activeUsersToday', 'today_active_users', 'active_users_today'),
    };
  };

  // 侧栏按服务器给出的顺序展示；只有经过校验的空数组才代表没有记录。
  function sidebarRows(raw: unknown): Record<string, unknown>[] {
    if (!Array.isArray(raw) || !raw.every(r => r !== null && typeof r === 'object' && !Array.isArray(r))) {
      throw new Error('Invalid community sidebar response');
    }
    return raw;
  }
  function sidebarCount(raw: unknown): number {
    const n = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new Error('Invalid sidebar count');
    return n;
  }
  const fetchHotTopics = async (): Promise<HotTopic[]> =>
    sidebarRows(await communityApi.getHotTopics()).map(t => {
      const topic = t.topic ?? t.name ?? t.tag;
      if (typeof topic !== 'string' || !topic.trim()) throw new Error('Invalid topic');
      return { topic, postCount: sidebarCount(t.postCount ?? t.count) };
    });

  const fetchActiveUsers = async (): Promise<ActiveUser[]> =>
    sidebarRows(await communityApi.getActiveUsers()).map(u => {
      const userId = u.userId ?? u.id;
      const username = u.username ?? u.name ?? u.nickname;
      const nickname = u.nickname ?? u.name ?? u.username;
      const avatar = u.avatarUrl ?? u.avatar;
      if (!((typeof userId === 'number' && Number.isSafeInteger(userId) && userId > 0) ||
            (typeof userId === 'string' && /^[1-9]\d*$/.test(userId))) ||
          typeof username !== 'string' || typeof nickname !== 'string' ||
          (avatar != null && typeof avatar !== 'string')) throw new Error('Invalid active user');
      return { userId, username, nickname, avatarUrl: typeof avatar === 'string' ? avatar : undefined,
        postCount: sidebarCount(u.postCount ?? u.post_count) };
    });

  return {
    posts,
    totalPosts,
    currentPost,
    comments,
    totalComments,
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
