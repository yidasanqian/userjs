# X Sidebar Toggle

X/Twitter 页面右上角的「隐藏侧栏 / 显示侧栏」按钮：一键隐藏左侧导航菜单与右侧边栏（搜索框、相关用户、趋势、页脚），让时间线居中。

- 脚本：[x-sidebar-toggle.user.js](x-sidebar-toggle.user.js)
- 安装（GitHub raw）：<https://raw.githubusercontent.com/yidasanqian/userjs/main/x-sidebar-toggle.user.js>
- 安装（jsDelivr 镜像，国内直连可用）：<https://cdn.jsdelivr.net/gh/yidasanqian/userjs@18ddc7a/x-sidebar-toggle.user.js>
- 支持站点：`https://x.com/*`、`https://twitter.com/*`
- 环境：Tampermonkey、Violentmonkey 等支持 `GM_getValue` / `GM_setValue` 的脚本管理器

> 实测 `raw.githubusercontent.com` 在国内直连会被重置（本机需代理才能 200）；`cdn.jsdelivr.net` 直连正常。脚本头部的 `@updateURL` / `@downloadURL` 仍指向 raw，镜像链接仅用于首次安装。
>
> 镜像用 **commit SHA 固定**（示例 `@3cc473f`）：raw 的 CDN 缓存约 5 分钟刷新，jsDelivr 的 `@main` 分支缓存可达 12 小时，发版后短时间内拿不到新代码；每次发版把哈希换成新的提交即可立刻生效。

## 安装

1. 安装用户脚本管理器（Tampermonkey / Violentmonkey）。
2. 打开上面的 raw 安装链接，管理器弹出确认框后点「安装」。
3. 刷新 x.com，页面右上角出现按钮。

## 使用

- 页面右上角是一个胶囊形按钮组：左边图标切换侧栏，右边图标跳转 GitHub 源码仓库；悬停显示深色提示（隐藏侧栏 / 显示侧栏 / GitHub 源码）。
- 点左侧图标「隐藏侧栏」：隐藏左侧导航菜单和右侧边栏（含搜索框、相关用户、有什么新鲜事、页脚），时间线自动居中；按下态以蓝色底高亮。
- 再点一次「显示侧栏」：恢复原布局。
- 状态写入 `x_sidebar_hidden`（`GM_setValue`，不可用时退回 `localStorage`），刷新和 SPA 内路由切换后保持。
- 左侧导航的隐藏带 900px 最小宽度限制；窄屏下 X 本身就是收起布局，脚本不介入。

## 已知限制

- X 的 Web 客户端有两套布局在跑。容器布局（`x-web`，实测 1874px 视口）：`main` 是 1859px 的全宽容器，主列 `[data-testid="primaryColumn"]`（600）和右栏 `[data-testid="sidebarColumn"]`（350）都在 `main` **内部**、彼此同级。列布局（实测 `x.com/home`，1874px）：`main` 自己就是 600px 主列，左栏是 `main` 祖父层里 256px 的 div（这套布局没有 `header[role="banner"]`），右栏是 424px 的 aside，两侧栏与主列不在同一层。
- v1.6.2 起先定主列（testid 优先；没有 testid 时取 `main` 内第一个 420~760px 宽的可见列），再沿主列的祖先逐层找几何贴边的兄弟：右边缘贴主列左侧的是左栏，左边缘贴主列右侧的是右栏。容器布局走到 `main` 收口，列布局要等左右两栏都找到才收口 —— 只等右栏会让循环在浅层提前退出，左栏就永远定位不到（表现是右侧能隐藏、左侧不能）。右栏也不再要求「贴在 `main` 右侧」，容器布局里它在 `main` 内部，该判据恒不成立。
- 容器布局（`main` 全宽、主列在它内部）下，主列外面套着几层定宽容器，隐藏后不会自己居中：脚本把主列祖先逐层放开为 `width: 100%`，并把 grid 轨道折叠成 `minmax(0, 1fr)` 后居中。老布局（`main` 就是 600px 主列、两侧栏是 grid 轨道）不走这套：X 在列隐藏后会自己重排居中（实测左栏隐藏后主列从 758~1358 移到 630~1230），折叠轨道反而会把主列压成 1fr 的一条（实测 600 → 350px）。
- 隐藏状态下被隐藏的列量出来是 0×0，重新解析会误判成「没有侧栏」并清掉标记。脚本在解析期间临时摘掉隐藏类、同一任务内再挂回去（不产生中间帧）；解析仍漏掉某一列时沿用上一次的引用，所以隐藏状态里切路由、重渲染不会让侧栏自己冒出来。
- 右栏常晚于时间线渲染，未命中时按 400ms 节流重试，不缓存半成品布局；只有左右两栏都定位到时才改容器宽度。
- 控制台执行 `__xSidebarToggle.debug()` 可查看当前定位结果（`main` / `left` / `right` / 已标记元素）；页面再变结构时先看这个输出。
- 验证范围：x.com 登录态主页（1874px 桌面宽、`x-web` 布局）上实测过主列/左右栏定位、右栏 `display:none` 与主列居中（主列 630~1230，视口 1872 的中心 937）；老 `testid` 布局只做了静态推演，没有自动化回归，结构再变以浏览器实际 DOM 为准（控制台 `__xSidebarToggle.debug()` 可看当前定位）。

## 发版

1. 改脚本并递增头部 `@version`（`x.y.z`）。
2. 提交并推送：已安装用户由 `@updateURL` / `@downloadURL` 指向本仓库 raw 文件，管理器按版本号自动更新。
3. Greasy Fork（可选）：在脚本页开启「从 URL 同步」，源地址填本仓库 raw 链接；同步到 Greasy Fork 后由站点自行追加 `update.greasyfork.org` 更新地址。

## 许可

MIT，见 [LICENSE](LICENSE)。