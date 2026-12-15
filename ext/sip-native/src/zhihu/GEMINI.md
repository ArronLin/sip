# zhihu/
> L2 | Parent: ../GEMINI.md

Member list
mod.rs: 知乎引擎门面与基础设施（`ZhihuAccountInfo`、`ZhihuSingleTarget`、请求头与风控识别、`normalize_zhihu_html` 懒图/防盗链/`link.zhihu.com` 归一、单篇链接解析与 WKWebView 执行器）。
feeds.rs: 知乎答主回答/专栏文章/想法混合时间线拉取（`fetch_zhihu_person`）、专栏元信息与多作者抓取（`fetch_zhihu_column`）、单篇回答/文章/想法直读剪藏与预览缓存（`clip_zhihu_single_post`）。
social.rs: 知乎 `/api/v4/me`（含 `#js-initialData` 回退）真实登录态校验、5 分钟关注缓存与分页关注答主/专栏批量导入（`list_zhihu_following`）及全站答主/专栏并发搜索（`search_zhihu_live`）。

[PROTOCOL]: Update this header on change, then check ../GEMINI.md
