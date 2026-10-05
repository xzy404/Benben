# hydro-benben — Hydro 犇犇

洛谷风格的动态功能。用户可以在首页发"犇犇"，支持**全网 / 关注 / 我的**三个 tab、回复、删除、关注用户；个人主页新增一个 tab 显示该用户最近 10 条犇犇。

## 功能

- **首页板块**：首页下方出现"犇犇"卡片，三个 tab 切换全网（所有人）/ 关注（仅我关注的人）/ 我的（我发布的）
- **发布**：登录后在输入框写内容，Ctrl+Enter 或点"发布"发送（≤500 字）
- **条目布局**：左侧头像，左上角用户名 + 发布时间，右上角删除（仅自己的），下方内容 + 最近 3 条回复，右下角"回复"按钮
- **回复**：点"回复"展开输入框，提交后刷新
- **个人主页 tab**：`/user/{uid}#tab-N` 新增"犇犇"tab，显示该用户最近 10 条犇犇，右上角有"关注 / 已关注"按钮（不能关注自己）
- 暗色模式适配

## 安装

在服务器上执行（假设插件目录在 `/root/.hydro/addons`，与 Hydro-Acrylic 同级）：

```bash
# 1. 把 hydro-benben 目录放到 addons 目录下
#    用 scp 传到 /home/ubuntu/ 再 mv，或直接放在服务器可写的位置
cd /root/.hydro/addons
mv /home/ubuntu/hydro-benben ./

# 2. 注册
hydrooj addon add /root/.hydro/addons/hydro-benben

# 3. 重启
pm2 restart hydrooj
```

等二三十秒让前端重新编译，刷新页面。

## 配置：让首页显示犇犇板块

犇犇板块**不会自动出现在首页**，需要在系统设置里把组件加进首页布局。

1. 登录管理账号 → **设置 → 系统设置**（或直接访问 `/setting`）
2. 找到 **首页布局 / homepage**（设置项 `hydrooj.homepage`，是一段 YAML）
3. 在任意一列的列表里加一行 `benben: 10`（`10` 是首页初始显示的条数，可改）

示例，在讨论区那一列下面加：

```yaml
- width: 8
  contest: 5
  discussion: 20
  benben: 10
```

4. 保存，刷新首页即可看到"犇犇"卡片

> 个人主页的犇犇 tab **不需要任何配置**，插件会自动挂载。

## 常用调整

| 想改什么 | 位置 |
|---|---|
| 首页条数 | 系统设置 homepage 里 `benben: 数字` |
| 发布字数上限 | `index.ts` 顶部 `MAX_CONTENT` |
| 个人主页显示条数 | `index.ts` 里 `BenbenUserHandler` 的 `.limit(10)` |
| 回复展示条数 | `templates/partials/benben/list.html` 里 `d.replys.slice(-3)` |

## 数据

- `benben` 集合：犇犇本体（`_id`、`owner`、`content`、`replys[]`、`nReply`、`createAt`）
- `benben.follow` 集合：关注关系（`uid` + `follow_uid`，唯一索引）

卸载：`hydrooj addon remove /root/.hydro/addons/hydro-benben` 然后 `pm2 restart hydrooj`（数据保留，重装可恢复）。

## 安全说明

- 所有渲染在服务端完成，内容经 Hydro 的 markdown 过滤（转义原始 HTML），无 XSS
- 删除仅限本人或超级管理员；发布/回复/关注均需登录
- 插件只读/写自己的两个集合，不碰其他数据
