# store/
> L2 | Parent: ../AGENTS.md

selection.ts: 保存选文工具位置。冻结出处、译文和定位。向金句和生词提供同一份选文。
appStore.ts: 启动时同步扫描本机字体并原生注册已导入字体；管理置顶常用本机字体列表（`pinnedSystemFonts`、`pinSystemFont`、`unpinSystemFont`）与五套界面主题及浅色/深色/跟随系统偏好（`setAppTheme`、`setAppColorMode`、`toggleAppColorMode`、`initSavedAppearance`），按收藏、划线或笔记显示保存结果。按任务更新时间获取译文，核对单集和字幕版本；`openEpisode` 先置 `episodeLoading` 再写入乐观 stub 并同步后端迁移后的规范单集 ID。 恢复后只刷新仍在打开的单集。停止后保留已有字幕。按名称跨五类订阅（乔木精选/RSS/动态/音视频/本地文件夹）统一索引分组成员，维护 `subscriptionOrder` 与侧栏四维排序/分组展开记忆（`reorderFeedFolders`/`saveSubscriptionOrderBucket`/`saveSubscriptionOrderMap`/`setSidebarSortMode`/`setSidebarExpandedFolders`/`moveSubscriptionToFolder`）以及书房「收藏」「知识本」最近激活标签页记忆（`lastSavedTab`/`lastKnowledgeTab`/`openSavedHub`/`openKnowledgeHub`），提供 `subscribedQiaomuSources`/`unsubscribedQiaomuSources` 与单体/批量改名移组退订刷新标已读操作，并提供 `searchLibraryFromCommand` / `openArticleFromCommand` / `openEpisodeFromCommand` / `openDiscoverPreviewFromCommand` / `openDiscoverBookFromCommand` / `pendingDiscoverQuery` / `pendingDiscoverBookQuery` / `pendingDiscoverReturn` 供 Cmd+K 面板检索直达与预览返回还原。混合节目分页。按本次选择发起转写。 启动直接加载信息流。使用指南由关于页打开。导航、文件夹订阅、未读数、文章与节目、全屏灯箱翻页信号 (`lightboxNavTick`)、按需社交登录提示 (`socialLoginPrompt` / `tryPromptSocialLogin`，仅在未登录或明确会话失效时弹出)、静默开关 (`toggleMuteSocialFeed`) 与单篇链接剪藏直读 (`openSingleUrlInReader`)。维护摘录与生词状态。
bookStore.ts: 支持自定义字体导入后即时原生注册与移除（`deleteCustomFont`）。返回原书时用金句位置初始化阅读器。复用原生书籍缓存。详情与书摘共用同一份全书热门榜。分章请求独立。管理本地书架与微信读书状态。按关联书 ID 合并展示两处笔记。
walk.ts: 短暂复用书摘。原生层管理过期时间。与词卡共用生词本。按类型抽取。书摘先选书再选句，避开上本书。保留最近 40 条。

walkTranslation.ts: 提供查词原文、显示语言和摘要翻译请求。保护本地笔记。

transcription.ts: 从模型清单和服务状态生成转写参数。Cohere 使用 Sip 独立偏好。

playback.ts: 转发查找字幕动作。 有序字幕二分定位。乱序时顺序查找。接收 SipShell 的快捷键。区分单双击，跟踪系统窗口模式和全屏控制条。

study.ts: 换算字幕时间，识别漏译，核对引用，解析章节，输出双语字幕。持有搜索、跟读与队列状态。
listening.ts: 接收原生播放进度，调度跟读、循环、定时停止与续播。仅恢复因查词暂停的当前节目。
xBookmarks.ts: 维护 X 书签状态、文件夹筛选、忽略列表与删除确认弹窗，驱动删除与恢复流程。

[PROTOCOL]: Update this header on change, then check AGENTS.md
