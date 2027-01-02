<template>
  <div class="p-6">
    <div v-if="metadataLoading" class="text-center py-12">
      <p>{{ t('teacher.courseDetail.loading') }}</p>
    </div>
    <div v-else-if="course" class="space-y-6">
      <!-- 面包屑导航（与学生管理界面风格一致） -->
      <nav class="flex items-center space-x-2 text-sm text-gray-500 dark:text-gray-400 mb-2">
        <span class="hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer" @click="router.push('/teacher/courses')">
          {{ t('teacher.courseDetail.breadcrumb.courses') }}
        </span>
        <chevron-right-icon class="w-4 h-4" />
        <span>{{ course.title }}</span>
      </nav>

<page-header :title="course.title" :subtitle="localizeCategory2(course.category)">
        <template #actions>
          <div class="flex items-center gap-2">
            <Button variant="teal" @click="router.push(`/teacher/courses/${course.id}/students`)">
              <user-group-icon class="w-4 h-4 mr-2" />
              {{ t('teacher.courseDetail.buttons.students') }}
            </Button>
            <Button variant="secondary" @click="router.push({ name: 'TeacherAssignments' })">
              <clipboard-document-list-icon class="w-4 h-4 mr-2" />
              {{ t('teacher.courseDetail.buttons.assignments') }}
            </Button>
            <Button variant="primary" @click="router.push(`/teacher/analytics?courseId=${course.id}`)">
              <presentation-chart-bar-icon class="w-4 h-4 mr-2" />
              {{ t('teacher.courseDetail.buttons.analytics') }}
            </Button>
          </div>
        </template>
      </page-header>
      <div class="w-full h-56 bg-gray-200 rounded-2xl overflow-hidden" v-if="course.coverImage">
        <img v-if="coverSrc" :src="coverSrc" :alt="t('teacher.courses.card.coverAlt')" class="w-full h-full object-cover rounded-2xl" @error="clearCoverSrc()" />
      </div>
      <card :hoverable="true" :hoverScale="false" padding="md" class="relative overflow-hidden rounded-2xl" tint="info">
        <h2 class="text-xl font-semibold mb-4">{{ t('teacher.courseDetail.sections.description') }}</h2>
        <p class="whitespace-pre-line">{{ course.description }}</p>
      </card>
      <!-- 按需求：移除冗余的课程内容板块，仅保留描述与节次编辑 -->

      <!-- Lessons Editor: inline per-lesson editing for weight/video/materials/assignment binding -->
      <card :hoverable="true" :hoverScale="false" padding="md" class="relative overflow-hidden rounded-2xl" tint="secondary">
        <div class="flex items-center justify-between mb-4">
          <h2 class="text-xl font-semibold">{{ t('teacher.courseDetail.sections.lessons') || '课程节次' }}</h2>
          <Button size="sm" variant="outline" @click="loadLessonList">
            <arrow-path-icon class="w-4 h-4 mr-1" />
            {{ t('teacher.courseDetail.actions.reloadLessons') || '刷新' }}
          </Button>
        </div>
        <!-- Chapters Toolbar -->
        <card padding="md" tint="secondary" class="mb-6">
          <!-- 新章节：输入分组容器（更聚合、更好看） -->
          <div class="rounded-2xl p-3" v-glass="{ strength: 'ultraThin', interactive: false }">
            <div class="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label class="block text-sm mb-1">{{ t('teacher.courseDetail.sections.newChapterTitle') }}</label>
                <glass-input class="input-sm w-full" v-model="newChapterTitle" :placeholder="t('teacher.courseDetail.sections.newChapterTitlePh') as string" />
              </div>
              <div class="md:col-span-2">
                <label class="block text-sm mb-1">{{ t('teacher.courseDetail.sections.chapterDesc') }}</label>
                <glass-input class="input-sm w-full" v-model="newChapterDesc" :placeholder="t('teacher.courseDetail.sections.chapterDescPh') as string" />
              </div>
            </div>
          </div>
          <div class="mt-3 flex items-center gap-2">
            <Button size="sm" variant="primary" @click="createChapter">
              <plus-icon class="w-4 h-4 mr-1" />
              {{ t('teacher.courseDetail.actions.addChapter') }}
            </Button>
          </div>
          <div class="mt-4">
            <div class="text-sm mb-2">{{ t('teacher.courseDetail.sections.chapterList') }}</div>
            <ErrorState v-if="chapterState === 'error'" :title="chapterUnavailable" :retry-label="t('common.retry')" @retry="retryChapters" />
            <p v-else-if="chapterState === 'loading'" role="status" class="text-sm text-gray-500">{{ t('common.loading') }}</p>
            <!-- 外层容器圆角更大；内层章节项圆角略小，避免“内层像药丸、外层像矩形”的不协调 -->
            <ul
              class="rounded-2xl border p-2 space-y-2"
              style="background-color: color-mix(in oklab, var(--color-secondary) 14%, transparent); border-color: color-mix(in oklab, var(--color-secondary) 24%, transparent);"
            >
              <li v-for="c in chapters" :key="c.id"
                  class="p-3 flex items-center justify-between cursor-move relative rounded-xl"
                  v-glass
                  :draggable="chapterState === 'ready'" @dragstart="onChapterDragStart(c)" @dragover.prevent @drop="chapterState === 'ready' && onChapterDrop(c)">
                <div class="min-w-0 relative">
                  <div class="text-sm font-medium truncate">{{ c.title }}</div>
                  <div class="text-xs text-gray-500 truncate">{{ c.description }}</div>
                </div>
                <div class="relative inline-flex items-center gap-2">
                  <span class="text-xs text-gray-400">#{{ c.orderIndex }}</span>
                  <Button size="xs" variant="danger" icon="delete" :disabled="chapterState !== 'ready'" @click.stop="deleteChapterRow(c)">
                    {{ t('teacher.courseDetail.actions.deleteChapter') || '删除章节' }}
                  </Button>
                </div>
              </li>
              <li v-if="chapterState === 'ready' && !chapters.length" class="p-3 text-center text-xs text-gray-500">{{ t('teacher.courseDetail.sections.noChapters') }}</li>
            </ul>
          </div>
        </card>
        <!-- 章节区（蓝）与新节次区（黄）之间的“独立空白”间隔 -->
        <div class="h-6"></div>
        <div class="space-y-4">
          <!-- New lesson inline form -->
          <!-- 与“新增章节(secondary)”区分：新节次使用 accent 色系 -->
          <card padding="md" tint="accent">
            <!-- 新节次：输入分组容器（更聚合、更好看） -->
            <div class="rounded-2xl p-3" v-glass="{ strength: 'ultraThin', interactive: false }">
              <div class="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div>
                  <label class="block text-sm mb-1">{{ t('teacher.courseDetail.sections.newLessonTitle') }}</label>
                  <glass-input class="input-sm w-full" v-model="newLessonTitle" :placeholder="t('teacher.courseDetail.sections.newLessonTitlePh') as string" />
                </div>
                <div class="md:col-span-2">
                  <label class="block text-sm mb-1">{{ t('teacher.courseDetail.sections.lessonIntro') }}</label>
                  <!-- 本节说明：与“新节标题”输入同高度（单行），避免视觉不齐 -->
                  <glass-textarea
                    class="w-full !h-9 !py-1.5 !leading-5 resize-none"
                    :rows="1"
                    v-model="newLessonIntro"
                    :placeholder="t('teacher.courseDetail.sections.lessonIntroPh') as string"
                  />
                </div>
              </div>
            </div>
            <div class="mt-3">
              <Button size="sm" variant="primary" @click="createLesson">
                <plus-icon class="w-4 h-4 mr-1" />
                {{ t('teacher.courseDetail.actions.addLesson') }}
              </Button>
            </div>
          </card>
          <ErrorState v-if="assignmentState === 'error'" :title="assignmentUnavailable" :retry-label="t('common.retry')" @retry="retryAssignments" />
          <ErrorState v-if="lessonListState === 'error'" :title="lessonListUnavailable" :retry-label="t('common.retry')" @retry="retryLessonList" />
          <p v-else-if="lessonListState === 'loading'" role="status" class="text-sm text-gray-500">{{ t('common.loading') }}</p>
          <card v-for="l in lessons" :key="l.id" padding="md" tint="accent" class="border border-transparent relative overflow-hidden group" draggable="true" @dragstart="onDragStart(l)" @dragover.prevent @drop="onDrop(l)">
            <div class="flex items-center gap-3">
              <div class="font-medium flex-1 truncate">{{ l.title }}</div>
              <Button size="xs" variant="danger" @click="deleteLessonRow(l)">
                <trash-icon class="w-4 h-4 mr-1" />
                {{ t('teacher.courseDetail.actions.deleteLesson') || '删除' }}
              </Button>
              <div class="w-full md:w-1/2 flex items-center justify-end gap-3">
                <div class="flex items-center gap-2 whitespace-nowrap">
                  <label class="text-sm whitespace-nowrap">{{ t('teacher.courseDetail.sections.chapterSelect') }}</label>
                  <div class="w-56">
                    <span v-if="chapterState !== 'ready'" class="text-sm">{{ l._chapterId ? '#' + l._chapterId : (chapterState === 'loading' ? t('common.loading') : chapterUnavailable) }}</span>
                    <glass-popover-select v-else
                      :options="chapterOptions"
                      size="sm"
                      :label="undefined"
                      v-model="l._chapterId"
                      @change="() => saveChapter(l)"
                    />
                  </div>
                </div>
                <div class="flex items-center gap-2 whitespace-nowrap">
                  <label class="text-sm whitespace-nowrap">{{ t('teacher.courseDetail.sections.weight') }}</label>
                  <glass-input class="input-sm w-20" :fullWidth="false" type="number" step="0.1" v-model="(l._weight as any)" @change="() => onWeightChange(l)" />
                </div>
              </div>
            </div>
            <div class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div class="flex items-center gap-2 whitespace-nowrap">
                  <label class="text-sm whitespace-nowrap">{{ t('teacher.courseDetail.sections.video') }}</label>
                  <glass-input class="w-80 md:w-96 flex-1 min-w-0 h-9 text-sm" :fullWidth="false" v-model="l._videoUrl" :placeholder="t('teacher.courseDetail.sections.videoUrlPh') as string" @change="() => saveVideoUrl(l)" />
                  <Button size="sm" variant="primary" icon="search" class="whitespace-nowrap" :disabled="videoState !== 'ready'" @click="openVideoPicker(l)">{{ t('teacher.courseDetail.actions.selectVideoShort') }}</Button>
                </div>
                <!-- 资料选择（独立一行，位于视频下方） -->
                <div class="mt-3 flex items-center gap-2 whitespace-nowrap min-w-0">
                  <label class="text-sm whitespace-nowrap">{{ t('teacher.courseDetail.sections.materials') }}</label>
                  <div class="w-[28rem] max-w-full">
                    <span v-if="l._materialState === 'loading'" role="status" class="text-sm">{{ t('common.loading') }}</span>
                    <div v-else-if="l._materialState === 'error'" class="flex items-center gap-2">
                      <span role="alert" class="text-sm">{{ materialUnavailable }}</span>
                      <Button size="sm" variant="outline" @click="retryLessonMaterials(l)">{{ t('common.retry') }}</Button>
                    </div>
                    <span v-else-if="materialState !== 'ready'" class="text-sm">{{ materialNamesFor(l) || (materialState === 'loading' ? t('common.loading') : materialLibraryUnavailable) }}</span>
                    <glass-multi-select v-else
                      :options="materialSelectOptions"
                      :model-value="(l._materialFileIds || []).map((v:any)=>String(v))"
                      @update:modelValue="(vals:any[]) => onMaterialMultiChange(l, vals)"
                      :placeholder="t('teacher.courseDetail.actions.selectMaterialShort') || '选资料'"
                    />
                  </div>
                </div>
              </div>
              <div>
                <div class="flex items-center gap-2">
                  <label class="text-sm">{{ t('teacher.courseDetail.sections.bindAssignment') }}</label>
                  <div class="w-56">
                    <span v-if="assignmentState !== 'ready'" class="text-sm">{{ assignmentState === 'loading' ? t('common.loading') : bindingUnknown }}</span>
                    <glass-popover-select v-else
                      :options="assignmentOptions"
                      size="sm"
                      :label="undefined"
                      v-model="l._assignmentId"
                      @change="() => bindAssignment(l)"
                    />
                  </div>
                </div>
              </div>
              <div class="md:col-span-2">
                <div class="mt-2">
                  <label class="block text-sm mb-1">{{ t('teacher.courseDetail.sections.lessonIntro') }}</label>
                  <glass-textarea class="w-full" :rows="2" v-model="l._content" :placeholder="t('teacher.courseDetail.sections.lessonIntroPh') as string" @update:modelValue="() => onContentInput(l)" />
                </div>
                <!-- 播放设置：独立一行，右对齐，位于“绑定作业”下面且资料行之后 -->
                <div class="mt-3 flex items-center gap-6 justify-end">
                  <div class="inline-flex items-center gap-2 text-sm">
                    <span>{{ t('teacher.courseDetail.sections.allowScrubbing') || '允许拖动进度条' }}</span>
                    <glass-switch v-model="(l._allowScrubbing as any)" size="sm" @update:modelValue="() => schedulePlaybackSave(l)" />
                  </div>
                  <div class="inline-flex items-center gap-2 text-sm">
                    <span>{{ t('teacher.courseDetail.sections.allowSpeed') || '允许倍速' }}</span>
                    <glass-switch v-model="(l._allowSpeedChange as any)" size="sm" @update:modelValue="() => schedulePlaybackSave(l)" />
                  </div>
                </div>
              </div>
            </div>
          </card>
          <div v-if="lessonListState === 'ready' && !lessons.length" class="text-sm text-gray-500">{{ t('teacher.courseDetail.sections.noLessons') }}</div>
        </div>
      </card>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        <card padding="md" :hoverScale="false" class="order-2 sm:order-1 h-full relative overflow-hidden rounded-2xl" tint="accent">
          <div class="flex items-center justify-between mb-4">
            <h2 class="text-xl font-semibold leading-tight break-all">{{ t('teacher.courseDetail.sections.materials') }}</h2>
            <file-upload
              ref="materialUploader"
              :multiple="true"
              :autoUpload="true"
              :accept="'.pdf,.doc,.docx,.ppt,.pptx,.zip'"
              :upload-url="`${baseURL}/files/upload`"
              :upload-headers="uploadHeaders"
              :upload-data="{ purpose: 'course_material', relatedId: course.id }"
              @upload-success="loadMaterials"
              :compact="true"
              :dense="true"
            />
          </div>
          <div class="mb-3">
            <glass-search-input v-model="materialQuery" :placeholder="t('teacher.courseDetail.sections.searchMaterial') as string" size="sm" />
          </div>
          <ul class="divide-y divide-gray-200">
            <li v-for="f in paginatedMaterials" :key="f.id" class="py-2 flex items-center justify-between">
              <div class="flex items-center min-w-0 mr-3 gap-2">
                <component :is="fileIcon(f)" class="w-5 h-5 text-gray-500" />
                <div class="min-w-0">
                  <div class="text-sm truncate">{{ f.originalName || f.fileName || t('teacher.courseDetail.sections.file', { id: f.id }) }}</div>
                  <div class="text-xs text-gray-500">{{ t('teacher.courseDetail.sections.size', { size: formatSize(f.fileSize) }) }}</div>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <Button size="sm" variant="success" icon="download" class="whitespace-nowrap" @click="downloadById(f.id, f)">{{ t('teacher.courseDetail.sections.download') }}</Button>
                <Button size="sm" variant="danger" icon="delete" @click="confirmDelete(f.id, 'material')">{{ t('teacher.courseDetail.sections.delete') }}</Button>
              </div>
            </li>
            <li v-if="materialState === 'loading'" role="status" class="py-6 text-center text-sm">{{ t('common.loading') }}</li>
            <li v-else-if="materialState === 'error'">
              <ErrorState :title="materialLibraryUnavailable" :retry-label="t('common.retry')" @retry="retryMaterials" />
            </li>
            <li v-else-if="!materials.length" class="py-6 text-center text-sm text-gray-500">{{ t('teacher.courseDetail.sections.noMaterials') }}</li>
          </ul>
          <pagination-bar
            class="mt-3"
            v-if="materialState === 'ready'"
            :page="materialsPage"
            :page-size="materialsPageSize"
            :total-pages="materialsTotalPages"
            :total-items="filteredMaterials.length"
            :page-size-options="[10, 20, 50]"
            @update:page="(p:number)=> materialsPage = p"
            @update:pageSize="onMaterialsPageSizeChange"
          />
        </card>
        <card padding="md" :hoverScale="false" class="order-1 sm:order-2 h-full relative overflow-hidden rounded-2xl" tint="warning">
          <div class="flex items-center justify-between mb-4">
            <h2 class="text-xl font-semibold leading-tight break-all">{{ t('teacher.courseDetail.sections.videos') }}</h2>
            <file-upload
              ref="videoUploader"
              :multiple="true"
              :autoUpload="true"
              :accept="'video/*'"
              :upload-url="`${baseURL}/files/upload`"
              :upload-headers="uploadHeaders"
              :upload-data="{ purpose: 'course_video', relatedId: course.id }"
              @upload-success="loadVideos"
              :compact="true"
              :dense="true"
            />
          </div>
          <div class="mb-3">
            <glass-search-input v-model="videoQuery" :placeholder="t('teacher.courseDetail.sections.searchVideo') as string" size="sm" />
          </div>
          <ul class="divide-y divide-gray-200">
            <li v-for="f in paginatedVideos" :key="f.id" class="py-2 flex items-center justify-between">
              <div class="flex items-center min-w-0 mr-3 gap-2">
                <component :is="fileIcon(f)" class="w-5 h-5 text-gray-500" />
                <div class="min-w-0">
                  <div class="text-sm truncate">{{ f.originalName || f.fileName || t('teacher.courseDetail.sections.file', { id: f.id }) }}</div>
                  <div class="text-xs text-gray-500">{{ t('teacher.courseDetail.sections.size', { size: formatSize(f.fileSize) }) }}</div>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <Button size="sm" variant="success" icon="download" class="whitespace-nowrap" @click="downloadById(f.id, f)">{{ t('teacher.courseDetail.sections.download') }}</Button>
                <Button size="sm" variant="danger" icon="delete" @click="confirmDelete(f.id, 'video')">{{ t('teacher.courseDetail.sections.delete') }}</Button>
              </div>
            </li>
            <li v-if="videoState === 'loading'" role="status" class="py-6 text-center text-sm">{{ t('common.loading') }}</li>
            <li v-else-if="videoState === 'error'">
              <ErrorState :title="videoLibraryUnavailable" :retry-label="t('common.retry')" @retry="retryVideos" />
            </li>
            <li v-else-if="!videos.length" class="py-6 text-center text-sm text-gray-500">{{ t('teacher.courseDetail.sections.noVideos') }}</li>
          </ul>
          <pagination-bar
            class="mt-3"
            v-if="videoState === 'ready'"
            :page="videosPage"
            :page-size="videosPageSize"
            :total-pages="videosTotalPages"
            :total-items="filteredVideos.length"
            :page-size-options="[10, 20, 50]"
            @update:page="(p:number)=> videosPage = p"
            @update:pageSize="onVideosPageSizeChange"
          />
        </card>
      </div>
    </div>
    <div v-else class="text-center py-12">
      <h2 class="text-2xl font-bold">{{ t('teacher.courseDetail.notFound.title') }}</h2>
      <p class="text-gray-500">{{ t('teacher.courseDetail.notFound.desc') }}</p>
    </div>
  </div>

  <!-- Video Picker Modal (GlassModal) -->
  <glass-modal v-if="videoPickerVisible" :title="t('teacher.courseDetail.actions.selectVideoTitle') as string" size="sm" heightVariant="normal" @close="videoPickerVisible = false">
    <div>
      <glass-search-input v-model="videoQuery" :placeholder="t('teacher.courseDetail.sections.searchVideo') as string" size="sm" />
      <ul class="divide-y divide-gray-200 overflow-y-auto" style="max-height: 55vh;">
        <li v-for="f in paginatedVideos" :key="f.id" class="py-2 flex items-center justify-between">
          <div class="flex items-center min-w-0 mr-3 gap-2">
            <component :is="fileIcon(f)" class="w-5 h-5 text-gray-500" />
            <div class="min-w-0">
              <div class="text-sm truncate">{{ f.originalName || f.fileName || t('teacher.courseDetail.sections.file', { id: f.id }) }}</div>
              <div class="text-xs text-gray-500">{{ t('teacher.courseDetail.sections.size', { size: formatSize(f.fileSize) }) }}</div>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <Button size="sm" variant="primary" icon="confirm" class="whitespace-nowrap" @click="chooseVideo(f)">{{ t('teacher.courseDetail.actions.useThisVideo') }}</Button>
            <Button size="sm" variant="success" icon="download" class="whitespace-nowrap" @click="downloadById(f.id, f)">{{ t('teacher.courseDetail.sections.download') }}</Button>
            <Button size="sm" variant="success" icon="download" class="whitespace-nowrap" @click="downloadById(f.id, f)">{{ t('teacher.courseDetail.sections.download') }}</Button>
          </div>
        </li>
        <li v-if="videoState === 'loading'" role="status" class="py-6 text-center text-sm">{{ t('common.loading') }}</li>
        <li v-else-if="videoState === 'error'">
          <ErrorState :title="videoLibraryUnavailable" :retry-label="t('common.retry')" @retry="retryVideos" />
        </li>
        <li v-else-if="!videos.length" class="py-6 text-center text-sm text-gray-500">{{ t('teacher.courseDetail.sections.noVideos') }}</li>
      </ul>
      <pagination-bar
        class="mt-3"
        v-if="videoState === 'ready'"
            :page="videosPage"
        :page-size="videosPageSize"
        :total-pages="videosTotalPages"
        :total-items="filteredVideos.length"
        :page-size-options="[10, 20, 50]"
        @update:page="(p:number)=> videosPage = p"
        @update:pageSize="onVideosPageSizeChange"
      />
    </div>
    <template #footer>
      <Button size="sm" variant="outline" @click="videoPickerVisible = false">{{ t('teacher.courseDetail.actions.close') }}</Button>
    </template>
  </glass-modal>
  
  <!-- Material Picker Modal (GlassModal) -->
  <glass-modal v-if="materialPickerVisible" :title="t('teacher.courseDetail.sections.materials') as string" size="lg" heightVariant="compact" @close="materialPickerVisible = false">
    <div>
      <glass-search-input v-model="materialQuery" :placeholder="t('teacher.courseDetail.sections.searchMaterial') as string" size="sm" />
      <ul class="divide-y divide-gray-200 overflow-y-auto" style="max-height: 55vh;">
        <li v-for="f in paginatedMaterials" :key="f.id" class="py-2 flex items-center justify-between">
          <div class="flex items-center min-w-0 mr-3 gap-2">
            <component :is="fileIcon(f)" class="w-5 h-5 text-gray-500" />
            <div class="min-w-0">
              <div class="text-sm truncate">{{ f.originalName || f.fileName || t('teacher.courseDetail.sections.file', { id: f.id }) }}</div>
              <div class="text-xs text-gray-500">{{ t('teacher.courseDetail.sections.size', { size: formatSize(f.fileSize) }) }}</div>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <Button
              size="sm"
              :variant="isMaterialSelectedForTarget(f) ? 'success' : 'primary'"
              class="whitespace-nowrap shrink-0 min-w-max"
              @click="chooseMaterial(f)"
            >
              {{ t('teacher.courseDetail.actions.selectMaterialShort') }}
            </Button>
            <Button size="sm" variant="outline" @click="downloadById(f.id, f)">{{ t('teacher.courseDetail.sections.download') }}</Button>
          </div>
        </li>
        <li v-if="materialState === 'loading'" role="status" class="py-6 text-center text-sm">{{ t('common.loading') }}</li>
        <li v-else-if="materialState === 'error'">
          <ErrorState :title="materialLibraryUnavailable" :retry-label="t('common.retry')" @retry="retryMaterials" />
        </li>
        <li v-else-if="!materials.length" class="py-6 text-center text-sm text-gray-500">{{ t('teacher.courseDetail.sections.noMaterials') }}</li>
      </ul>
      <pagination-bar
        class="mt-3"
        v-if="materialState === 'ready'"
            :page="materialsPage"
        :page-size="materialsPageSize"
        :total-pages="materialsTotalPages"
        :total-items="filteredMaterials.length"
        :page-size-options="[10, 20, 50]"
        @update:page="(p:number)=> materialsPage = p"
        @update:pageSize="onMaterialsPageSizeChange"
      />
    </div>
    <template #footer>
      <Button size="sm" variant="outline" @click="materialPickerVisible = false">{{ t('teacher.courseDetail.actions.close') }}</Button>
    </template>
  </glass-modal>

  <confirm-dialog
    :open="confirmOpen"
    :title="confirmDialog.state.title"
    :message="confirmDialog.state.message"
    :confirm-text="confirmDialog.state.confirmText || ((t('common.confirm') as string) || '确定')"
    :cancel-text="confirmDialog.state.cancelText || ((t('common.cancel') as string) || '取消')"
    :confirm-variant="confirmDialog.state.confirmVariant"
    @confirm="confirmDialog.onConfirm"
    @cancel="confirmDialog.onCancel"
  />
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, onUnmounted, computed, ref, watch } from 'vue';
import { useCourseStore } from '@/stores/course';
import { courseApi } from '@/api/course.api';
import { lessonApi } from '@/api/lesson.api';
import { createLessonMaterialReader } from '../utils/lessonMaterialReader';
import { useCourseLibrary } from '../utils/courseLibrary';
import ErrorState from '@/components/ui/ErrorState.vue';
import { assignmentApi } from '@/api/assignment.api';
import { useRoute, useRouter } from 'vue-router';
import apiClient, { baseURL } from '@/api/config';
import FileUpload from '@/components/forms/FileUpload.vue';
import { fileApi } from '@/api/file.api';
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { chapterApi } from '@/api/chapter.api'
import { DocumentIcon, PhotoIcon, FilmIcon, ArchiveBoxIcon, ChevronRightIcon, UserGroupIcon, ClipboardDocumentListIcon, PresentationChartBarIcon, ArrowPathIcon, PlusIcon, TrashIcon, ArrowDownTrayIcon } from '@heroicons/vue/24/outline'
// @ts-ignore shim for vue-i18n types in this project
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { useConfirmDialog } from '@/shared/composables/useConfirmDialog'
import { useUIStore } from '@/stores/ui'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import GlassMultiSelect from '@/components/ui/filters/GlassMultiSelect.vue'
import PageHeader from '@/components/ui/PageHeader.vue'
import GlassInput from '@/components/ui/inputs/GlassInput.vue'
import GlassTextarea from '@/components/ui/inputs/GlassTextarea.vue'
import GlassSearchInput from '@/components/ui/inputs/GlassSearchInput.vue'
import GlassSwitch from '@/components/ui/inputs/GlassSwitch.vue'
import GlassModal from '@/components/ui/GlassModal.vue'
import PaginationBar from '@/components/ui/PaginationBar.vue'

const courseStore = useCourseStore();
const uiStore = useUIStore()
const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n()
const assignmentUnavailable = computed(() => String(locale.value).startsWith('zh') ? '未能读取课节与作业的绑定关系。' : 'Assignment bindings could not be loaded.')
const bindingUnknown = computed(() => String(locale.value).startsWith('zh') ? '绑定状态未知' : 'Binding unavailable')
const lessonListUnavailable = computed(() => String(locale.value).startsWith('zh') ? '未能读取课节列表。' : 'Lessons could not be loaded.')
const chapterUnavailable = computed(() => String(locale.value).startsWith('zh') ? '未能读取章节列表。' : 'Chapters could not be loaded.')
const materialLibraryUnavailable = computed(() => String(locale.value).startsWith('zh') ? '未能读取课程资料。' : 'Could not load course materials.')
const videoLibraryUnavailable = computed(() => String(locale.value).startsWith('zh') ? '未能读取课程视频。' : 'Could not load course videos.')
const materialUnavailable = computed(() => String(locale.value).startsWith('zh') ? '未能读取此节次的资料。' : 'Could not load lesson materials.')

const confirmDialog = useConfirmDialog({
  confirmText: (t('common.confirm') as string) || '确定',
  cancelText: (t('common.cancel') as string) || '取消',
  confirmVariant: 'danger',
})
const confirmOpen = computed(() => confirmDialog.open.value)
async function downloadById(id: string | number, f?: any) {
  try {
    await fileApi.downloadFile(String(id), f?.originalName || f?.fileName || `file_${id}`)
  } catch (e) {
    try {
      const a = document.createElement('a')
      a.href = `${baseURL}/files/${encodeURIComponent(String(id))}/download`
      a.download = f?.originalName || f?.fileName || `file_${id}`
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch {}
  }
}
function localizeCategory(cat?: string): string {
  const key = String(cat || '').toLowerCase()
  const map: Record<string, string> = {
    programming: t('teacher.courseEdit.form.categoryOptions.programming') as string,
    design: t('teacher.courseEdit.form.categoryOptions.design') as string,
    business: t('teacher.courseEdit.form.categoryOptions.business') as string,
    marketing: t('teacher.courseEdit.form.categoryOptions.marketing') as string,
    language: t('teacher.courseEdit.form.categoryOptions.language') as string,
    science: t('teacher.courseEdit.form.categoryOptions.science') as string,
    art: t('teacher.courseEdit.form.categoryOptions.art') as string,
    'liberal-arts': t('teacher.courses.category.liberalArts') as string,
    engineering: t('teacher.courses.category.engineering') as string,
    'science-college': t('teacher.courses.category.science') as string,
    other: t('teacher.courses.category.other') as string
  }
  return map[key] || (cat || '')
}

// 接收路由 props: id（用于避免 extraneous non-props attributes 警告）
const props = withDefaults(defineProps<{ id?: string | number }>(), {});

const metadataLoading = ref(false);
const course = computed(() => {
  const cached = courseStore.currentCourse;
  return cached && String(cached.id) === getCourseId() ? cached : null;
});
const lessons = ref<any[]>([]);
const lessonListState = ref<'loading' | 'ready' | 'error'>('loading');
const newLessonTitle = ref('');
const newLessonIntro = ref('');
const courseAssignments = ref<any[]>([]);
const assignmentState = ref<'loading' | 'ready' | 'error'>('loading');
let assignmentReadVersion = 0;
let unmounted = false;
const libraryCourseId = () => unmounted ? undefined : course.value?.id;
const { files: materials, state: materialState, refresh: refreshMaterials, load: loadMaterials, retry: retryMaterials } = useCourseLibrary('course_material', libraryCourseId);
const { files: videos, state: videoState, load: loadVideos, retry: retryVideos } = useCourseLibrary('course_video', libraryCourseId);
const materialQuery = ref('');
const videoQuery = ref('');
const materialsPageSize = ref(10);
const videosPageSize = ref(10);
const materialsPage = ref(1);
const videosPage = ref(1);
const chapters = ref<any[]>([]);
const chapterState = ref<'loading' | 'ready' | 'error'>('loading');
let chapterReadVersion = 0;
const newChapterTitle = ref('');
const newChapterDesc = ref('');
const videoPickerVisible = ref(false);
const videoPickerFor = ref<any>(null);
const materialPickerVisible = ref(false);
const materialPickerFor = ref<any>(null);
const filteredMaterials = computed(() => {
  if (!materialQuery.value) return materials.value;
  const q = materialQuery.value.toLowerCase();
  return materials.value.filter((f: any) => (f.originalName || f.fileName || '').toLowerCase().includes(q));
});
const filteredVideos = computed(() => {
  if (!videoQuery.value) return videos.value;
  const q = videoQuery.value.toLowerCase();
  return videos.value.filter((f: any) => (f.originalName || f.fileName || '').toLowerCase().includes(q));
});
const materialsTotalPages = computed(() => Math.max(1, Math.ceil(filteredMaterials.value.length / materialsPageSize.value)));
const videosTotalPages = computed(() => Math.max(1, Math.ceil(filteredVideos.value.length / videosPageSize.value)));
const paginatedMaterials = computed(() => {
  if (materialState.value !== 'ready') return [];
  const start = (materialsPage.value - 1) * materialsPageSize.value;
  return filteredMaterials.value.slice(start, start + materialsPageSize.value);
});
const paginatedVideos = computed(() => {
  if (videoState.value !== 'ready') return [];
  const start = (videosPage.value - 1) * videosPageSize.value;
  return filteredVideos.value.slice(start, start + videosPageSize.value);
});

// Multi-select options for lesson materials
const materialSelectOptions = computed(() => (materials.value || []).map((f:any) => {
  const value = String(f.id)
  return { label: String(f.originalName || f.fileName || `#${value}`), value }
}))

// 选择器已经生成标准化 ID；多项保存时只索引到本次需要的位置。
const findSaveMaterial = computed(() => {
  const options = materialSelectOptions.value
  const files = materials.value
  const first = new Map<string, number>()
  let next = 0
  return (key: string) => {
    let position = first.get(key)
    while (position === undefined && next < options.length) {
      const i = next++
      const id = options[i].value
      if (!first.has(id)) first.set(id, i)
      if (id === key) position = i
    }
    return position === undefined ? undefined : files[position]
  }
})

// Glass select options
const chapterOptions = computed(() => [
  { label: t('teacher.courseDetail.sections.unset') as string, value: '' },
  ...chapters.value.map((c: any) => ({ label: String(c.title || c.id), value: String(c.id) }))
]);
const assignmentOptions = computed(() => {
  const filtered = (courseAssignments.value || []).filter((a: any) => String(a.assignmentType||'').toLowerCase()==='course_bound')
  return [
    { label: t('teacher.courseDetail.sections.unbound') as string, value: '' },
    ...filtered.map((a: any) => ({ label: String(a.title || a.id), value: String(a.id) }))
  ]
});

// 分类本地化（中英文切换）
function localizeCategory2(cat?: string): string {
  const key = String(cat || '').toLowerCase()
  const map: Record<string, string> = {
    programming: t('teacher.courseEdit.form.categoryOptions.programming') as string,
    design: t('teacher.courseEdit.form.categoryOptions.design') as string,
    business: t('teacher.courseEdit.form.categoryOptions.business') as string,
    marketing: t('teacher.courseEdit.form.categoryOptions.marketing') as string,
    language: t('teacher.courseEdit.form.categoryOptions.language') as string,
    science: t('teacher.courseEdit.form.categoryOptions.science') as string,
    art: t('teacher.courseEdit.form.categoryOptions.art') as string,
    'liberal-arts': t('teacher.courses.category.liberalArts') as string,
    engineering: t('teacher.courses.category.engineering') as string,
    'science-college': t('teacher.courses.category.science') as string,
    other: t('teacher.courses.category.other') as string
  }
  return map[key] || (cat || '')
}

const fileIcon = (f: any) => {
  const name = (f.originalName || f.fileName || '').toLowerCase();
  const ext = (f.extension || name.split('.').pop() || '').toLowerCase();
  const mime = (f.mimeType || f.contentType || '').toLowerCase();
  if (mime.startsWith('image/') || ['png','jpg','jpeg','webp','gif'].includes(ext)) return PhotoIcon
  if (mime.startsWith('video/') || ['mp4','mov','avi','mkv'].includes(ext)) return FilmIcon
  if (['zip','rar','7z'].includes(ext)) return ArchiveBoxIcon
  return DocumentIcon
}
const uploadHeaders = {
  Authorization: localStorage.getItem('token') ? `Bearer ${localStorage.getItem('token')}` : ''
};
const coverSrc = ref('');
let coverGeneration = 0
let coverObjectUrl: string | null = null
const isHttpUrl = (v?: string) => !!v && /^(http|https):\/\//i.test(v);
const clearCoverSrc = () => {
  try {
    if (coverObjectUrl) URL.revokeObjectURL(coverObjectUrl)
  } catch {}
  coverObjectUrl = null
  coverSrc.value = ''
}
const loadCover = async () => {
  const generation = ++coverGeneration
  const v: any = course.value?.coverImage;
  if (!v) { clearCoverSrc(); return; }
  // 外链在本地网络环境可能被拦截，直接不加载，由占位显示
  if (isHttpUrl(v)) { clearCoverSrc(); return; }
  try {
    const blob: any = await apiClient.get(`/files/${encodeURIComponent(String(v))}/preview`, { responseType: 'blob' });
    if (generation !== coverGeneration) return
    clearCoverSrc()
    coverObjectUrl = URL.createObjectURL(blob)
    coverSrc.value = coverObjectUrl
  } catch {
    if (generation === coverGeneration) clearCoverSrc()
  }
};
watch(() => course.value?.coverImage, () => loadCover(), { immediate: true });

onUnmounted(() => {
  ++coverGeneration
  clearCoverSrc()
})

const formatSize = (bytes?: number) => {
  if (!bytes || bytes <= 0) return t('teacher.analytics.charts.unknown') as string;
  const units = ['B','KB','MB','GB'];
  let i = 0; let n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(1)} ${units[i]}`;
};

const confirmDelete = async (fileId: string | number, kind: 'material'|'video') => {
  const ok = await confirmDialog.confirm({
    title: (t('common.confirm') as string) || '确定',
    message: (t('teacher.courseDetail.confirm.deleteFile') as string) || '确认删除该文件？'
  })
  if (!ok || unmounted) return
  const before = getCourseId()
  await fileApi.deleteFile(String(fileId));
  if (unmounted || getCourseId() !== before) return
  if (kind === 'material') {
    try { if (!await refreshMaterials()) return } catch { return }
    // 若课程库文件被删除，同时移除所有节次已绑定的该文件并同步到后端
    try {
      const idNum = Number(fileId)
      for (const l of lessons.value) {
        if (!Array.isArray(l._materialFileIds)) continue
        const idx = l._materialFileIds.indexOf(idNum)
        if (idx >= 0) {
          l._materialFileIds.splice(idx, 1)
          await saveMaterials(l)
        }
      }
    } catch {}
  } else {
    await loadVideos();
  }
};

// 只停止离开页面后尚未发出的首屏读取，保留刷新与写入后重载的原有流程。
onBeforeUnmount(() => { unmounted = true; });

onMounted(async () => {
  const courseId = getCourseId();
  if (courseId) {
    // 加载状态属于当前详情页；离开后返回的旧课程不能覆盖新的课程或提示。
    metadataLoading.value = true;
    try {
      const response = await courseApi.getCourseById(courseId);
      if (unmounted || getCourseId() !== courseId) return;
      if (response) {
        const wrapped = response as typeof response & { data?: typeof response };
        courseStore.currentCourse = wrapped.data !== undefined ? wrapped.data : response;
      }
    } catch (e: any) {
      if (unmounted || getCourseId() !== courseId) return;
      uiStore.showNotification({
        type: 'error',
        title: t('app.notifications.error.title'),
        message: e?.response?.data?.message || e?.message || '获取课程详情失败'
      });
    } finally {
      metadataLoading.value = false;
    }
  }
  // 课程资料与视频各自确认/失败；并行加载，两者结束后再启动节次和绑定。
  await Promise.all([loadMaterials(), loadVideos()]);
  if (unmounted || getCourseId() !== courseId) return;
  // 手动刷新已成功则复用；尚在读取时先加载绑定，若该请求失败再补一次首屏读取。
  if (lessonReadState === 'loading') initialLessonFallback = true;
  else if (lessonReadState === 'idle') await loadInitialLessonList();
  if (unmounted || getCourseId() !== courseId) return;
  await reloadAssignments();
  if (unmounted || getCourseId() !== courseId) return;
  await loadChapters();
});

let lessonReadVersion = 0;
let lessonReadState: 'idle' | 'loading' | 'ready' = 'idle';
let initialLessonFallback = false;
// Only replacing the confirmed lesson rows invalidates material reads.
let materialVisit = 0;
const readLessonMaterials = createLessonMaterialReader(lessonApi.getLessonMaterials, row =>
  !unmounted && row._materialVisit === materialVisit && row._materialCourse === getCourseId());
const canEditLessonMaterials = (row: any) => !unmounted && materialState.value === 'ready' && row?._materialState === 'ready' &&
  row._materialVisit === materialVisit && row._materialCourse === getCourseId();
const retryLessonMaterials = (row: any) => {
  if (row._materialState === 'error') void readLessonMaterials(row);
};
const reloadLessons = async (waitForMaterials = true): Promise<void> => {
  const courseId = getCourseId();
  if (!courseId || unmounted) return;
  const version = ++lessonReadVersion;
  lessonReadState = 'loading';
  lessonListState.value = 'loading';
  const isCurrent = () => !unmounted && getCourseId() === courseId && version === lessonReadVersion;
  try {
    const res: any = await lessonApi.getLessonsByCourse(courseId);
    if (!isCurrent()) return;
    const items = res?.data ?? res;
    if (!Array.isArray(items) || items.some(x => !x || x.id == null)) throw new Error('Invalid lesson list');
    const nextVisit = materialVisit + 1;
    const rows = items.map((x: any) => ({
      ...x,
      _weight: x.weight ?? 1.0,
      _videoUrl: x.videoUrl || '',
      _assignmentId: assignmentIdByLesson.value.get(String(x.id)) ?? '',
      _chapterId: x.chapterId ? String(x.chapterId) : '',
      _content: x.content || x.description || '',
      _allowScrubbing: x.allowScrubbing !== false,
      _allowSpeedChange: x.allowSpeedChange !== false,
      _materialVisit: nextVisit,
      _materialCourse: courseId,
      _materialState: 'loading',
      _materialFileIds: [] as number[],
      _materialFiles: [] as any[]
    }));
    materialVisit = nextVisit;
    lessonReadState = 'ready';
    lessonListState.value = 'ready';
    initialLessonFallback = false;
    lessons.value = rows;
  } catch (error) {
    if (!isCurrent()) return;
    lessonReadState = 'idle';
    lessonListState.value = 'error';
    if (initialLessonFallback) {
      initialLessonFallback = false;
      return reloadLessons(waitForMaterials);
    }
    throw error;
  }
  const pendingMaterials = Promise.all(lessons.value.map(readLessonMaterials));
  if (waitForMaterials) await pendingMaterials;
  else void pendingMaterials.catch(() => {});
};
const loadInitialLessonList = async () => {
  // 节次确认后即可加载作业绑定、章节；独立的每节资料仍由队列和行级状态管理。
  try { await reloadLessons(false); } catch { /* section provides explicit retry */ }
};
const loadLessonList = async () => {
  try { await reloadLessons(); } catch { /* section provides explicit retry */ }
};
const retryLessonList = () => {
  if (lessonListState.value === 'error') void loadLessonList();
};

// Lesson rows and assignment bindings are fetched separately. Either read can finish last.
const assignmentIdByLesson = computed(() => {
  const bindings = new Map<string, string>();
  for (const a of Array.isArray(courseAssignments.value) ? courseAssignments.value : []) {
    const lessonId = a?.lessonId ?? a?.lesson_id;
    if (lessonId != null && String(lessonId) !== '') {
      bindings.set(String(lessonId), String(a.id ?? a.assignmentId ?? ''));
    }
  }
  return bindings;
});

const reloadAssignments = async () => {
  const courseId = getCourseId();
  if (!courseId || unmounted) return;
  const version = ++assignmentReadVersion;
  const isCurrent = () => !unmounted && getCourseId() === courseId && version === assignmentReadVersion;
  assignmentState.value = 'loading';
  try {
    const res: any = await assignmentApi.getAssignmentsByCourse(courseId, { page: 1, size: 100 });
    if (!isCurrent()) return;
    const items = res?.items ?? res?.data?.items ?? res?.data ?? res;
    if (!Array.isArray(items) || items.some(a => !a || (a.id == null && a.assignmentId == null))) throw new Error('Invalid assignment list');
    courseAssignments.value = items;
    for (const l of lessons.value) {
      l._assignmentId = assignmentIdByLesson.value.get(String(l.id)) ?? '';
    }
    assignmentState.value = 'ready';
  } catch {
    if (isCurrent()) assignmentState.value = 'error';
  }
};
const retryAssignments = () => {
  if (assignmentState.value === 'error') void reloadAssignments();
};

const saveWeight = async (l: any) => {
  await lessonApi.updateLesson(String(l.id), { weight: Number(l._weight || 1.0) } as any);
};

const saveContent = async (l: any) => {
  await lessonApi.updateLessonContent(String(l.id), { videoUrl: l._videoUrl });
  if (typeof l._content === 'string') {
    await lessonApi.updateLesson(String(l.id), { content: l._content, description: l._content } as any);
  }
};

const savePlaybackFlags = async (l: any) => {
  await lessonApi.updateLessonContent(String(l.id), { allowScrubbing: Boolean(l._allowScrubbing), allowSpeedChange: Boolean(l._allowSpeedChange) });
};

// 非末次读取必须覆盖所选项；末次保留服务端顺序，并在末尾补上仍未返回的项。
function confirmedMaterialIds(fetched: number[], selected: number[], lastAttempt: boolean): number[] | undefined {
  let ordered: Set<number> | undefined
  if (!lastAttempt) {
    if (selected.length > fetched.length) return
    // 少量或靠前的命中无需建索引；累计扫描一遍列表后用 Set，同时保留服务端顺序。
    let budget = fetched.length
    for (const id of selected) {
      if (budget > 0) {
        const i = fetched.indexOf(id)
        if (i < 0) return
        budget -= i + 1
      } else {
        ordered ??= new Set(fetched)
        if (!ordered.has(id)) return
      }
    }
  }
  ordered ??= new Set(fetched)
  if (lastAttempt) for (const id of selected) ordered.add(id)
  return Array.from(ordered)
}

const saveMaterials = async (l: any) => {
  if (!canEditLessonMaterials(l)) return;
  // 防抖与竞态保护：确保只以最后一次提交为准
  const key = String(l.id)
  if (!(saveMaterials as any)._seqMap) { (saveMaterials as any)._seqMap = new Map<string, number>() }
  const seqMap: Map<string, number> = (saveMaterials as any)._seqMap
  const mySeq = (seqMap.get(key) || 0) + 1
  seqMap.set(key, mySeq)

  const ids = Array.isArray(l._materialFileIds) ? l._materialFileIds : []
  // 去重并过滤非法值
  const uniq: number[] = Array.from(new Set(ids.map((x:any)=>Number(x)).filter((x:any)=>!isNaN(x) && x>0)))

  // 多项绑定复用当前资料库的首个匹配；重试时仍读取最新快照。
  const findLibraryFile = (id: number) => {
    const key = String(id)
    return uniq.length > 1
      ? findSaveMaterial.value(key)
      : materials.value.find((m: any) => String(m.id) === key)
  }

  // 乐观更新：先本地生效，避免“选中后立刻消失”的错觉
  l._materialFileIds = [...uniq]
  try {
    const mapped: any[] = []
    for (const id of uniq) {
      const found = findLibraryFile(id)
      if (found) mapped.push(found)
    }
    l._materialFiles = mapped
  } catch { /* ignore */ }

  // 提交后端
  try {
    await lessonApi.updateLessonContent(String(l.id), { materialFileIds: uniq as any })
  } catch (e) {
    console.error('保存资料失败', e)
    return
  }

  // 读取并合并（带重试），避免后端写入与读取存在短暂延迟导致“回滚”
  const sleep = (ms:number) => new Promise(res => setTimeout(res, ms))
  const maxAttempts = 3
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (seqMap.get(key) !== mySeq) return // 等待保存或重试期间，可能已有新提交
    try {
      const files: any = await lessonApi.getLessonMaterials(String(l.id))
      if (seqMap.get(key) !== mySeq) return // 有新提交产生，丢弃旧响应
      const list = (files?.data || files || []) as any[]
      const fetchedIds: number[] = list.map((f: any) => Number(f.id)).filter((v: any) => !isNaN(v))
      const unionIds = confirmedMaterialIds(fetchedIds, uniq, attempt === maxAttempts)
      if (unionIds) {
        l._materialFileIds = unionIds
        const mapById = new Map<string, any>()
        for (const it of list) mapById.set(String(it.id), it)
        for (const id of unionIds) {
          const k = String(id)
          if (!mapById.has(k)) {
            const found = findLibraryFile(id)
            if (found) mapById.set(k, found)
          }
        }
        l._materialFiles = unionIds.map(id => mapById.get(String(id))).filter(Boolean)
        break
      }
      await sleep(220)
    } catch {
      if (seqMap.get(key) !== mySeq) return // 旧读取失败时也不能覆盖新提交
      if (attempt === maxAttempts) {
        const mapped: any[] = []
        for (const id of uniq) {
          const found = findLibraryFile(id)
          if (found) mapped.push(found)
        }
        l._materialFiles = mapped
      } else {
        await sleep(220)
      }
    }
  }
};

// ---- Auto save helpers (debounced) ----
const debounceTimers = new Map<string, number>();
function debounceLesson(key: string, fn: () => void, delay = 600) {
  const t = debounceTimers.get(key);
  if (t) window.clearTimeout(t);
  const nt = window.setTimeout(() => { fn(); debounceTimers.delete(key); }, delay);
  debounceTimers.set(key, nt);
}

function onWeightChange(l: any) {
  debounceLesson(`w_${l.id}`, () => saveWeight(l));
}

function saveVideoUrl(l: any) {
  debounceLesson(`v_${l.id}`, () => lessonApi.updateLessonContent(String(l.id), { videoUrl: l._videoUrl }));
}

function schedulePlaybackSave(l: any) {
  debounceLesson(`p_${l.id}`, () => savePlaybackFlags(l));
}

function onContentInput(l: any) {
  debounceLesson(`c_${l.id}`, () => saveContent(l));
}

// 资料库未就绪时显示已确认的节次绑定；重复键沿用原列表首次命中。
function firstMaterialById(files: any[]) {
  const index = new Map<string, any>()
  for (const file of files) {
    const key = String(file.id)
    if (!index.has(key)) index.set(key, file)
  }
  return index
}
const libraryMaterialById = computed(() => firstMaterialById(materials.value))

function materialNamesFor(l: any): string {
  const ids = l._materialFileIds
  if (!Array.isArray(ids) || !ids.length) return ''
  const files = Array.isArray(l._materialFiles) ? l._materialFiles : []
  // 单个绑定保持早停；多个绑定只遍历一次本节资料。
  const local = ids.length > 1 ? firstMaterialById(files) : undefined
  return ids.map((id: any) => {
    const key = String(id)
    const fromLesson = local ? local.get(key) : files.find((f: any) => String(f.id) === key)
    const file = fromLesson || libraryMaterialById.value.get(key)
    return file?.originalName || file?.fileName || `#${id}`
  }).join(', ')
}
function materialNamesTitle(l: any): string {
  return materialNamesFor(l)
}

function onMaterialMultiChange(l: any, vals: any[]) {
  if (!canEditLessonMaterials(l)) return;
  const ids = Array.isArray(vals) ? vals.map((v:any)=>Number(v)).filter((x:any)=>!isNaN(x) && x>0) : []
  l._materialFileIds = Array.from(new Set(ids))
  saveMaterials(l)
}

const bindAssignment = async (l: any) => {
  if (assignmentState.value !== 'ready' || unmounted || l._materialCourse !== getCourseId() || l._materialVisit !== materialVisit) return;
  const courseId = getCourseId();
  const aId = l._assignmentId;
  // 允许取消绑定：空即清除
  if (!aId) {
    // 如果后端支持解绑接口，可在此调用；当前直接本地清空并返回
    l._assignmentId = ''
    return;
  }
  // 前端保护：仅允许 course_bound 类型
  const found = (courseAssignments.value||[]).find((x:any)=> String(x.id)===String(aId))
  if (!found || String(found.assignmentType||'').toLowerCase()!=='course_bound') {
    uiStore.showNotification({
      type: 'warning',
      title: (t('app.notifications.warning.title') as string) || (t('common.warning') as string) || '提示',
      message: String(t('teacher.courseDetail.sections.bindConstraint') || '仅支持绑定课程绑定-无截止类型的作业')
    })
    l._assignmentId = ''
    return
  }
  await assignmentApi.bindLesson(String(aId), String(l.id));
  // 绑定成功后刷新一次映射，确保回填稳定
  if (!unmounted && getCourseId() === courseId) await reloadAssignments();
};

// Chapters CRUD & ordering
const reloadChapters = async () => {
  const courseId = getCourseId();
  if (!courseId || unmounted) return;
  const version = ++chapterReadVersion;
  const isCurrent = () => !unmounted && getCourseId() === courseId && version === chapterReadVersion;
  chapterState.value = 'loading';
  try {
    const res: any = await chapterApi.listByCourse(courseId);
    if (!isCurrent()) return;
    const items = res?.data ?? res;
    if (!Array.isArray(items) || items.some(c => c?.id == null)) throw new Error('Invalid chapter list');
    chapters.value = items;
    chapterState.value = 'ready';
  } catch (error) {
    if (!isCurrent()) return;
    chapterState.value = 'error';
    throw error;
  }
};
const loadChapters = async () => {
  try { await reloadChapters(); } catch { /* section provides explicit retry */ }
};
const retryChapters = () => {
  if (chapterState.value === 'error') void loadChapters();
};

const createChapter = async () => {
  const courseId = getCourseId();
  if (!courseId || !newChapterTitle.value.trim()) return;
  await chapterApi.create({ courseId: Number(courseId), title: newChapterTitle.value.trim(), description: newChapterDesc.value.trim() });
  newChapterTitle.value = '';
  newChapterDesc.value = '';
  await loadChapters();
};

const saveChapter = async (l: any) => {
  if (chapterState.value !== 'ready' || unmounted || l._materialCourse !== getCourseId() || l._materialVisit !== materialVisit) return;
  await lessonApi.updateLesson(String(l.id), { chapterId: l._chapterId ? Number(l._chapterId) : null } as any);
};

// Create lesson
const createLesson = async () => {
  const courseId = getCourseId();
  if (!courseId || !newLessonTitle.value) return;
  const intro = (newLessonIntro.value || '').trim();
  await lessonApi.createLesson({ courseId: Number(courseId), title: newLessonTitle.value, content: intro, description: intro, weight: 1.0 } as any);
  newLessonTitle.value = '';
  newLessonIntro.value = '';
  await loadLessonList();
};

// Drag sort
let dragItem: any = null;
const onDragStart = (l: any) => { dragItem = l; };
const onDrop = async (target: any) => {
  if (!dragItem || dragItem.id === target.id) return;
  // 简单前端重排：将 dragItem 放到 target 前面
  const arr = [...lessons.value];
  const from = arr.findIndex(x => x.id === dragItem.id);
  const to = arr.findIndex(x => x.id === target.id);
  if (from < 0 || to < 0) return;
  arr.splice(to, 0, arr.splice(from, 1)[0]);
  lessons.value = arr;
  // 依次更新 order_index（从1开始）
  for (let i = 0; i < lessons.value.length; i++) {
    const it = lessons.value[i];
    await lessonApi.updateLessonOrder(String(it.id), i + 1);
  }
  dragItem = null;
};

// Drag & save order for chapters
let chapterDragItem: any = null;
const onChapterDragStart = (c: any) => { chapterDragItem = c; };
const onChapterDrop = async (target: any) => {
  if (chapterState.value !== 'ready' || unmounted || !chapterDragItem || chapterDragItem.id === target.id) return;
  const arr = [...chapters.value];
  const from = arr.findIndex(x => x.id === chapterDragItem.id);
  const to = arr.findIndex(x => x.id === target.id);
  if (from < 0 || to < 0) return;
  arr.splice(to, 0, arr.splice(from, 1)[0]);
  chapters.value = arr;
  for (let i = 0; i < chapters.value.length; i++) {
    const it = chapters.value[i];
    await chapterApi.update(it.id, { orderIndex: i + 1 } as any);
  }
  chapterDragItem = null;
};
const deleteLessonRow = async (l: any) => {
  const ok = await confirmDialog.confirm({
    title: (t('common.confirm') as string) || '确定',
    message: String(t('teacher.courseDetail.confirm.deleteLesson') || '确认删除该节次？')
  })
  if (!ok) return
  try {
    await lessonApi.deleteLesson(String(l.id))
    lessons.value = lessons.value.filter(x => x.id !== l.id)
  } catch (e) {
    console.error('删除节次失败', e)
  }
}

// 删除章节
const deleteChapterRow = async (c: any) => {
  if (chapterState.value !== 'ready' || unmounted) return;
  const ok = await confirmDialog.confirm({
    title: (t('common.confirm') as string) || '确定',
    message: String(t('teacher.courseDetail.confirm.deleteChapter') || '确认删除该章节？')
  })
  if (!ok) return
  try {
    await chapterApi.remove(String(c.id))
    chapters.value = chapters.value.filter(x => x.id !== c.id)
    // 若有节次指向该章节，前端同时清空其 chapterId 并保存（与后端一致性）
    try {
      const affected = lessons.value.filter((l:any)=> String(l._chapterId||'') === String(c.id))
      for (const l of affected) {
        l._chapterId = ''
        await lessonApi.updateLesson(String(l.id), { chapterId: null } as any)
      }
    } catch {}
  } catch (e) {
    console.error('删除章节失败', e)
  }
}

// Video picker helpers
const openVideoPicker = (l: any) => { if (unmounted || videoState.value !== 'ready') return; videoPickerFor.value = l; videoPickerVisible.value = true; };
const chooseVideo = (file: any) => {
  if (unmounted || videoState.value !== 'ready') return;
  if (!videoPickerFor.value) return;
  const downloadUrl = `${baseURL}/files/${file.id}/download`;
  videoPickerFor.value._videoUrl = downloadUrl;
  videoPickerVisible.value = false;
  saveVideoUrl(videoPickerFor.value);
};
const openMaterialPicker = (l: any) => { if (!canEditLessonMaterials(l)) return; materialPickerFor.value = l; materialPickerVisible.value = true; };
const isMaterialSelectedForTarget = (file: any): boolean => {
  const target = materialPickerFor.value
  if (!target || !Array.isArray(target._materialFileIds)) return false
  const id = Number(file.id)
  return target._materialFileIds.includes(id)
}
const chooseMaterial = (file: any) => {
  const target = materialPickerFor.value
  if (!canEditLessonMaterials(target)) return
  if (!Array.isArray(target._materialFileIds)) target._materialFileIds = []
  const id = Number(file.id)
  if (!target._materialFileIds.includes(id)) target._materialFileIds.push(id)
  // 立刻保存并关闭选择器
  saveMaterials(target)
  materialPickerVisible.value = false
};

function onMaterialsPageSizeChange(size: number) {
  const n = Math.max(1, Math.floor(Number(size || 10)))
  if (n === materialsPageSize.value) return
  materialsPageSize.value = n
  materialsPage.value = 1
}

function onVideosPageSizeChange(size: number) {
  const n = Math.max(1, Math.floor(Number(size || 10)))
  if (n === videosPageSize.value) return
  videosPageSize.value = n
  videosPage.value = 1
}

watch(materialQuery, () => { materialsPage.value = 1 })
watch(videoQuery, () => { videosPage.value = 1 })
watch(materialsTotalPages, (tp) => { if (materialsPage.value > tp) materialsPage.value = tp })
watch(videosTotalPages, (tp) => { if (videosPage.value > tp) videosPage.value = tp })

// helpers
function getCourseId(): string {
  const fromRoute = route.params.id as string | undefined;
  const fromProp = props.id != null ? String(props.id) : '';
  return String(fromRoute || fromProp || '');
}
</script>
