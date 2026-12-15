# api/
> L2 | Parent: ../AGENTS.md

client.ts: 提供 `/fonts/system` 与 `/books/font/{import,delete}` 字体读写接口。study 按单集 ID 调用精听操作。 用单集 ID 与快照标识请求恢复。转发缓存统计、分类清理和单集转写控制。提供节目分页、分组排序和独立模型选择。 将 TSX 请求转给 SipEngine。选文翻译与词典查询使用独立请求。收藏生词时携带出处。暴露 X 书签状态、CLI 检测与一键安装、JSON 导入、官方 OAuth 同步及删除/恢复接口。

[PROTOCOL]: Update this header on change, then check AGENTS.md
