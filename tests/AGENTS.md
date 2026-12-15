# tests/
> L2 | Parent: ../AGENTS.md

Subscriptions.tsx: 为 App.test.tsx 提供内存订阅和节目。保留原生的搜索与设置接口。
Folders.tsx: 在内存保存分组。 模拟本地文件夹与文章。隔离磁盘读取。
Folders.test.tsx: 验证分组弹窗和设置共用顺序、书房导航与音视频入口。 验证建议、浏览、改名、取消移除与切换来源。

Shelf.tsx: 双书架独立测试窗口。生成大书架，替换网络请求。
Shelf.test.tsx: 验证书籍详情和分章时的全书数量、弹层关闭、大书架、书摘、返回、暂停同步、隐藏与恢复。

Selection.tsx: 合成文章、书籍和字幕。隔离翻译和收藏写入。
Selection.test.tsx: 验证工具位置、笔记、选色、生词、金句去重、原书定位和返回节目。

Walk.tsx: 按单集和起止时间模拟原声。 无浏览器时注入原生图片渲染器。以四类合成内容挂载 SipShell。模拟字幕与词典。
Walk.test.tsx: 验证词卡暂停、原声和续播。 验证点按词卡外部关闭。 验证英文界面字标独立于译文、工具隐藏与恢复、译文选词、生词出处、字幕翻译、换书、译文补全、对照、海报复制、回看、键盘和返回。


Player.tsx: 模拟万句字幕轨和单句校订。 模拟上一版标识。提供离线合成视频节目与精读窗口。

Player.test.tsx: 验证双语搜索、手动翻阅、时间映射、漏译、校订与导出。 验证恢复上一版和切回。验证万行字幕定位和单次重新识别。验证全屏往返、语速分离、逐句控制和引擎选择。
SocialStats.tsx: 提供动态订阅、单篇预览和跨模态学习统计的离线隔离窗口。
SocialStats.test.tsx: 验证动态卡片流、人物搜索、动态开关显隐、公众号/RSS 预览单篇直读与返回，以及跨模态学习统计工作台。
Theme.test.tsx: 验证五套四字界面主题、设置页与侧栏一键明暗切换及默认霜银琥珀配置。
SubscriptionManagement.tsx: 为全类型订阅管理、探索发现预览/Readwise榜单、Cmd+K 搜索及侧栏模块显隐开关提供离线隔离窗口。
SubscriptionManagement.test.tsx: 验证目录与已订阅源分离、探索发现书店式浏览/预览/Readwise榜单/返回、Cmd+K 回车直接搜索、X 书签显隐开关及设置页全类型订阅管理。
SettingsRedesign.tsx: 内存中模拟 Claude Code (3 档) 与 OpenCode (30 档) 本机 Agent 及设置持久化，隔离验证设置重设计交互。
SettingsRedesign.test.tsx: 验证大量 Agent 模型默认折叠与关键词搜索选型、场景路由下拉搜索及设置左栏全局搜索直达。

[PROTOCOL]: Update this header on change, then check AGENTS.md
