# X Toolkit

X/Twitter 用户脚本：一个文件，两套功能。

| 功能 | 入口 |
| --- | --- |
| 侧栏显示隐藏 | 页面右上角的胶囊按钮组 |
| 评论预览 | 每条推文操作栏里、「浏览量」和「书签」之间的气泡图标 |

- 脚本：[x-toolkit.user.js](x-toolkit.user.js)
- 安装（GitHub raw）：<https://raw.githubusercontent.com/yidasanqian/userjs/main/x-toolkit.user.js>
- 安装（jsDelivr 镜像，国内直连可用）：<https://cdn.jsdelivr.net/gh/yidasanqian/userjs@6d9864a/x-toolkit.user.js>
- 支持站点：`https://x.com/*`、`https://twitter.com/*`
- 环境：Tampermonkey、Violentmonkey 等支持 `GM_getValue` / `GM_setValue` / `unsafeWindow` 的脚本管理器

> **1.7.0 起 `x-sidebar-toggle.user.js` 更名为 `x-toolkit.user.js`**，并入评论预览。装过旧脚本的重新安装一次：旧文件已删除，`@updateURL` 指向新路径，旧链接不会再更新。

> 实测 `raw.githubusercontent.com` 在国内直连会被重置（本机需代理才能 200）；`cdn.jsdelivr.net` 直连正常。脚本头部的 `@updateURL` / `@downloadURL` 仍指向 raw，镜像链接仅用于首次安装。
>
> 镜像用 **commit SHA 固定**（示例 `@3cc473f`）：raw 的 CDN 缓存约 5 分钟刷新，jsDelivr 的 `@main` 分支缓存可达 12 小时，发版后短时间内拿不到新代码；每次发版把哈希换成新的提交即可立刻生效。

## 安装

1. 安装用户脚本管理器（Tampermonkey / Violentmonkey）。
2. 打开上面的 raw 安装链接，管理器弹出确认框后点「安装」。
3. 刷新 x.com，页面右上角出现胶囊按钮，推文操作栏出现气泡图标。

## 功能一：侧栏显示隐藏

页面右上角的「隐藏侧栏 / 显示侧栏」按钮：一键隐藏左侧导航菜单与右侧边栏（搜索框、相关用户、趋势、页脚），让时间线居中。

- 胶囊按钮组：左边图标切换侧栏，右边图标跳转 GitHub 源码仓库；悬停显示深色提示（隐藏侧栏 / 显示侧栏 / GitHub 源码）。
- 点左侧图标「隐藏侧栏」：隐藏左侧导航菜单和右侧边栏（含搜索框、相关用户、有什么新鲜事、页脚），时间线自动居中；按下态以蓝色底高亮。
- 再点一次「显示侧栏」：恢复原布局。
- 状态写入 `x_sidebar_hidden`（`GM_setValue`，不可用时退回页面 `localStorage`），刷新和 SPA 内路由切换后保持。
- 左侧导航的隐藏带 900px 最小宽度限制；窄屏下 X 本身就是收起布局，脚本不介入。

### 已知限制

- X 的 Web 客户端有两套布局在跑。容器布局（`x-web`，实测 1874px 视口）：`main` 是 1859px 的全宽容器，主列 `[data-testid="primaryColumn"]`（600）和右栏 `[data-testid="sidebarColumn"]`（350）都在 `main` **内部**、彼此同级。列布局（实测 `x.com/home`，1874px）：`main` 自己就是 600px 主列，左栏是 `main` 祖父层里 256px 的 div（这套布局没有 `header[role="banner"]`），右栏是 424px 的 aside，两侧栏与主列不在同一层。
- v1.6.2 起先定主列（testid 优先；没有 testid 时取 `main` 内第一个 420~760px 宽的可见列），再沿主列的祖先逐层找几何贴边的兄弟：右边缘贴主列左侧的是左栏，左边缘贴主列右侧的是右栏。容器布局走到 `main` 收口，列布局要等左右两栏都找到才收口 —— 只等右栏会让循环在浅层提前退出，左栏就永远定位不到（表现是右侧能隐藏、左侧不能）。右栏也不再要求「贴在 `main` 右侧」，容器布局里它在 `main` 内部，该判据恒不成立。
- 容器布局（`main` 全宽、主列在它内部）下，主列外面套着几层定宽容器，隐藏后不会自己居中：脚本把主列祖先逐层放开为 `width: 100%`，并把 grid 轨道折叠成 `minmax(0, 1fr)` 后居中。老布局（`main` 就是 600px 主列、两侧栏是 grid 轨道）不走这套：X 在列隐藏后会自己重排居中（实测左栏隐藏后主列从 758~1358 移到 630~1230），折叠轨道反而会把主列压成 1fr 的一条（实测 600 → 350px）。
- 隐藏状态下被隐藏的列量出来是 0×0，重新解析会误判成「没有侧栏」并清掉标记。脚本在解析期间临时摘掉隐藏类、同一任务内再挂回去（不产生中间帧）；解析仍漏掉某一列时沿用上一次的引用，所以隐藏状态里切路由、重渲染不会让侧栏自己冒出来。
- 右栏常晚于时间线渲染，未命中时按 400ms 节流重试，不缓存半成品布局；只有左右两栏都定位到时才改容器宽度。
- 控制台执行 `__xSidebarToggle.debug()` 可查看当前定位结果（`main` / `left` / `right` / 已标记元素）；页面再变结构时先看这个输出。
- 验证范围：x.com 登录态主页（1874px 桌面宽、`x-web` 布局）上实测过主列/左右栏定位、右栏 `display:none` 与主列居中（主列 630~1230，视口 1872 的中心 937）；老 `testid` 布局只做了静态推演，没有自动化回归，结构再变以浏览器实际 DOM 为准。

## 功能二：评论预览

点推文操作栏里的气泡图标，弹一个 560×760 的窄窗口，里面是**这条推文在 X 上的详情页本身**。

- 窗口不是 iframe：X 的 document 带 `x-frame-options: DENY`，连 x.com 同源页面都嵌不了，而独立窗口不受这个限制。回复、点赞、展开楼层、继续加载全都是 X 的原生能力，脚本不重造任何互动控件。
- 窗口名固定 `xcp-thread-view`，重复点击复用同一个窗口并导航到新推文，不会越点越多。被弹窗拦截时自动退回新标签页打开。
- 位置贴屏幕**右缘**：右边留 16px 间隙、垂直居中；宽度固定 560，高度取 `760` 与「可用高度 − 80」的较小值（不低于 480），矮屏不会超出。多屏时按当前窗口所在那块屏幕定位（`screen.availLeft` / `availTop`）。窗口可自由缩放和移动。
- 1.8.0 之前的那套自绘浮层不再是按钮入口，代码仍保留在 `__xCommentPreview.open('<tweetId>')` 里，需要时可在控制台直接调；气泡按钮不走它。
- 依赖登录态：窗口加载的是 X 自己的页面，未登录会看到登录墙。
- 控制台 `__xCommentPreview.debug()` 查看当前生效的 queryId、已注入按钮数、是否正在预览。
- 下面这些（滚到底加载下一页、`Esc` 关闭、深色跟随）属于浮层 API 自身的行为，气泡按钮已经不走这条路。

### 工作原理

- **按钮直通窗口**：气泡图标只做一件事 —— 从所在 `article` 里读出 `/user/status/<id>`，然后 `window.open('/{handle}/status/{id}', 'xcp-thread-view', …)`。读不到 status 链接就静默不动作。
- 以下 GraphQL 部分只服务浮层 API（`__xCommentPreview.open()`），气泡按钮不经过它。
- 首选数据源：`/i/api/graphql/<queryId>/TweetDetail`，和网页端点「评论」进详情页发的是同一个请求；脚本自己拼 `ct0` + bearer。
- `queryId` 和 `featureSwitches` 每次前端发版都会变。脚本在 `document-start` 包了一层 `fetch`，只观察不改写：只要页面自己发出过 `TweetDetail`（打开任意推文详情、点一次评论图标即可），就把整条请求的参数抄进 `localStorage`（`xcp_learn_v1`，7 天过期），后续预览直接用这套实况参数。
- 从没学到过参数时，用内置兜底 queryId + 从首屏 HTML 里解析出的 feature 默认值发一次请求。
- 服务端 400 时会把缺失的开关名写在错误消息里（`The following features cannot be null: ...`），脚本按名字补成 `true` 再重试，最多 4 轮；这条路径给「开关清单又变了」兜底。404 视为 queryId 过期：清掉学习缓存、退回兜底值再试一次。
- **回退通道一（2026-12 复核：已失效）**：GraphQL 报 403/404 时改抓同源的 `/{handle}/status/{id}`。2026-12 抓 HAR 复核，这份 document 只是 SPA 外壳 —— 318 KB 里 `<article>` 数量 **0**，也没有 `tweet_results`，SSR 根本不再渲染回复。脚本保留这段选择器逻辑，但会直接判「空壳」跳过，不再白下载 300 KB。
- **回退通道二**：上面两步都空手时，临时开一个详情页窗口（`window.open`，点击手势内调用不会被拦），让它把页面真正渲染出来，从渲染后的 DOM 读回复再 `postMessage` 回主窗口，窗口随即关闭。这是唯一不依赖接口、又拿得到客户端渲染结果的路径。

### 已知限制

- 兜底 queryId 采自 2026-01 的网页端；2026-12 复核时线上仍是 `_8aYOgEDz35BrBcBal1-_w`，兜底值配合首屏 HTML 的 feature 覆盖可以直接拿到 200 和完整评论列表。
- 浮层用 `popover="manual"` 进 top layer。X 的模态自己吃 `z-index: 2147483647`，普通 `position: fixed` 层会被压在下面，表现为「请求发了、数据也有了，屏幕上却什么都没有」。`showPopover()` 失败时会摘掉 `popover` 属性退回普通层。
- 回退通道没有 `cursor`，翻不了页；通道一在 2026-12 之后已是空壳，实际只剩「临时窗口」一条。
- 回退通道二会在点击后闪一个 560×760 的窗口，1~2 秒后自动关闭；如果浏览器拦弹窗，会直接报错。
- 失败时 `__xCommentPreview.debug().lastTrace` 会给出上一轮抓取的 `status` / `htmlLength` / `articles` / `shell` / `challenge`，用来区分「页面是空壳」「被挑战页顶掉」还是「选择器没匹配上」。
- 只列一级回复（`conversationthread-*` 模块里的条目会平铺展开），不做楼层折叠，也不显示「回复的回复」的完整树。
- 推广推文、被删除或受限的推文可能返回空列表；脚本会给出提示而不是空白浮层。
- 界面文案固定中文，未做 i18n。
- 2026-11 实测：x.com 的 DOM 已换成 Tailwind 版本，`data-testid` 基本清空。脚本两套结构同时认 —— 新版靠 `article` + `/analytics` 链接定位操作栏、`[lang]` 读正文；旧版靠 `testid` 兜底。X 再改版时先看 `__xCommentPreview.debug()`。
- 2026-12 HAR 复核（推文 `2127299945359388897`）：脚本自建的 TweetDetail 返回 **200**、解压 96 KB、可解析出 17 条评论，请求头 `x-twitter-client-language: zh` 与 32 个 feature 开关可确认请求出自脚本而非页面；同期用户字段从 `user.core` 退回到 `user.legacy`（`name` / `screen_name` / `profile_image_url_https`），只读 `core` 会让每条评论渲染成「未知用户」。两套结构现在都认。
- 验证范围：DOM 注入位置、列表解析（含 `TimelineTimelineModule` 嵌套与 `TweetWithVisibilityResults` 包装）、t.co 替换、跨页去重、参数学习、400 自愈、403→HTML 回退、HTML 空手→预览窗口回传，均在 jsdom 用构造响应跑过；浮层在 Chrome headless 下浅色/深色各截过一张。真机（登录态、2026-11）实测了三件事：一是新版 DOM 结构（`article` + `role=group` 五格 + `/analytics` 链接）；二是自建 GraphQL 请求被拒（403 空 body）；三是详情页的两条数据路径 —— `fetch` 到的 SSR HTML 有 334 KB / 7 个 `article`，整页渲染后的 DOM 有 12 个 `article`，用脚本同款选择器能解析出 id、显示名、正文。**真机点击到列表渲染的完整链路仍未复测**；2026-12 的 HAR 只证明了接口与解析两段（见上一条）。1.7.2 起在 jsdom 里用真实 HAR 响应跑了端到端：`open()` → 单条 GraphQL 请求 → 17 条渲染（名字/handle/头像齐全、「未知用户」0 次）→ 点整行关浮层并导航 → 点「回复」打开 `intent/post?in_reply_to=`。popover 与真实手势拦截只能在真浏览器验证。

## 发版

1. 改脚本并递增头部 `@version`（`x.y.z`）。
2. 提交并推送：已安装用户由 `@updateURL` / `@downloadURL` 指向本仓库 raw 文件，管理器按版本号自动更新。
3. Greasy Fork（可选）：在脚本页开启「从 URL 同步」，源地址填本仓库 raw 链接；同步到 Greasy Fork 后由站点自行追加 `update.greasyfork.org` 更新地址。

## 许可

MIT，见 [LICENSE](LICENSE)。