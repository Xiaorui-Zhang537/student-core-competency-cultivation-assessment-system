import { defineStore } from 'pinia';
import { ref, computed, nextTick } from 'vue';
import { authApi } from '@/api/auth.api';
import { userApi } from '@/api/user.api';
import type { User, LoginRequest, RegisterRequest, AuthResponse } from '@/types/auth';
import type { UpdateProfileRequest } from '@/types/user';
import { useUIStore } from './ui';
import router from '@/router';
import { i18n } from '@/i18n'

export const useAuthStore = defineStore('auth', () => {
  const uiStore = useUIStore();
  
  const user = ref<User | null>(null);
  const token = ref<string | null>(localStorage.getItem('token'));
  const loading = ref(false);
  const error = ref<string | null>(null);

  const isAuthenticated = computed(() => !!token.value && !!user.value);
  const userRole = computed(() => user.value?.role);

  const handleApiCall = async <T>(apiCall: () => Promise<T>): Promise<T | null> => {
    loading.value = true;
    error.value = null;
    try {
      return await apiCall();
    } catch (e: any) {
      const errorMessage = e.message || (i18n.global.t('app.notifications.error.unknown') as string);
      error.value = errorMessage;
      uiStore.showNotification({ type: 'error', title: i18n.global.t('app.notifications.error.title') as string, message: errorMessage });
      return null;
    } finally {
      loading.value = false;
    }
  };

  const setAuthData = (data: AuthResponse) => {
    if (data?.user?.id == null || !data.accessToken) {
      throw new Error(String(i18n.global.t('auth.login.error.generic')));
    }
    const userData: User = { ...data.user, id: String(data.user.id) };
    userData.role = (data.user.role || 'STUDENT').toUpperCase() as 'STUDENT' | 'TEACHER' | 'ADMIN';
    user.value = userData;
    token.value = data.accessToken;
    localStorage.setItem('token', data.accessToken);
    if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
    else localStorage.removeItem('refreshToken');
    return userData;
  };

  const clearAuthData = () => {
    user.value = null;
    token.value = null;
    localStorage.removeItem('token');
    localStorage.removeItem('refreshToken');
  };

  // ◇ Utility to handle possible AxiosResponse wrappers
  function unwrap<T>(res: any): T {
    return res && res.data !== undefined ? res.data : res;
  }

  const login = async (credentials: LoginRequest, opts?: { notify?: boolean }) => {
    loading.value = true;
    error.value = null;
    try {
      const response = await authApi.login(credentials);
      const data = unwrap<AuthResponse>(response);
      const signedIn = setAuthData(data);
      if (opts?.notify !== false) {
        uiStore.showNotification({
          type: 'success',
          title: i18n.global.t('app.auth.loginSuccess.title') as string,
          message: i18n.global.t('app.auth.loginSuccess.msg', { name: signedIn.username }) as string
        });
      }
      await nextTick();
      // 支持 redirect 参数，默认学生到 /student/dashboard，教师到 /teacher/dashboard
      const queryRedirect = (router.currentRoute.value.query?.redirect as string) || '';
      if (queryRedirect) {
        await router.push(queryRedirect);
        return;
      }
      const role = signedIn.role
      const target = role === 'TEACHER' ? '/teacher/dashboard' : role === 'ADMIN' ? '/admin/dashboard' : '/student/dashboard';
      await router.push(target);
    } catch (e: any) {
      // 不在 store 内弹错误提示，交由调用方决定，避免重复弹窗
      error.value = e?.message || (i18n.global.t('auth.login.error.generic') as string);
      throw e;
    } finally {
      loading.value = false;
    }
  };

  const register = async (details: RegisterRequest) => {
    const response = await handleApiCall(() => authApi.register(details));
    if (!response) return;
    uiStore.showNotification({
      type: 'success',
      title: i18n.global.t('app.auth.registerSuccess.title') as string,
      message: i18n.global.t('app.auth.registerSuccess.msg') as string
    });
    await nextTick();
    await router.push('/auth/check-email');
  };

  const logout = async () => {
    await handleApiCall(authApi.logout);
    clearAuthData();
    await router.push('/auth/login');
  };

  const fetchUser = async () => {
    if (!token.value) return;
    const response = await handleApiCall(userApi.getProfile);
    if (response) {
      const data = unwrap<User>(response);
      const userData: User = { ...data, id: String(data.id) };
      userData.role = (data.role || 'STUDENT').toUpperCase() as 'STUDENT' | 'TEACHER' | 'ADMIN';
      user.value = userData;
    } else {
      clearAuthData();
    }
  };

  const updateUserProfile = async (data: UpdateProfileRequest) => {
      const response = await handleApiCall(() => userApi.updateProfile(data));
      if (response && user.value) {
          const resData = unwrap<UpdateProfileRequest & { avatar: string; nickname: string }>(response);
          user.value.nickname = resData.nickname;
          user.value.avatar = resData.avatar;
          uiStore.showNotification({
            type: 'success',
            title: '个人资料已更新',
            message: '您的信息已成功保存。'
          });
      }
  }

  return {
    user,
    token,
    loading,
    error,
    isAuthenticated,
    userRole,
    login,
    register,
    logout,
    fetchUser,
    updateUserProfile,
  };
});
