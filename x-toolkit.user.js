// ==UserScript==
// @name         X Toolkit
// @name:zh-CN   X 工具箱
// @namespace    https://github.com/yidasanqian/userjs
// @version      1.8.1
// @description  Hide the sidebar on X/Twitter and preview a post's replies in a lightbox.
// @description:zh-CN 在 X/Twitter 上一键隐藏左侧菜单与右侧边栏，并在推文操作栏里预览评论列表。
// @author       yidasanqian
// @license      MIT
// @homepageURL  https://github.com/yidasanqian/userjs
// @supportURL   https://github.com/yidasanqian/userjs/issues
// @downloadURL  https://raw.githubusercontent.com/yidasanqian/userjs/main/x-toolkit.user.js
// @updateURL    https://raw.githubusercontent.com/yidasanqian/userjs/main/x-toolkit.user.js
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @noframes
// ==/UserScript==

// 一个文件两套功能，各自一个 IIFE，互不引用：
//   1. 侧栏显示隐藏 —— 右上角胶囊按钮；
//   2. 评论预览     —— 推文操作栏的按钮 + 浮层。
// 评论预览要在 document-start 包 fetch 学接口参数，所以整个脚本提前到
// document-start 跑；侧栏那套本来就会轮询等 body/head，不受影响。

/* ------------------------------ 侧栏显示隐藏 ------------------------------ */

(function () {
  'use strict';

  // 有 @grant 时脚本跑在沙箱，window 只是代理；存储和调试入口都走页面本体。
  const PAGE = (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;

  const STORAGE_KEY = 'x_sidebar_hidden';
  const HIDDEN_CLASS = 'x-sidebar-hidden';
  const ROLE_ATTR = 'data-x-toggle-role';
  const WIDGET_ID = 'x-sidebar-toggle-widget';
  const STYLE_ID = 'x-sidebar-toggle-style';
  const REPO_URL = 'https://github.com/yidasanqian/userjs';
  const MIN_DESKTOP_WIDTH = 900;
  const RESOLVE_MIN_INTERVAL = 400;
  const MAX_WALK_DEPTH = 6;
  const CONTAINER_MIN_WIDTH = 1000;
  const PRIMARY_MIN_WIDTH = 420;
  const PRIMARY_MAX_WIDTH = 760;
  const COLUMN_MIN_HEIGHT = 200;

  const ICONS = {
    sidebar:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16a1.5 1.5 0 0 1 0 3H4a1.5 1.5 0 0 1 0-3Zm0 4.75h10a1.5 1.5 0 0 1 0 3H4a1.5 1.5 0 0 1 0-3Zm0 4.75h16a1.5 1.5 0 0 1 0 3H4a1.5 1.5 0 0 1 0-3Z"/></svg>',
    github:
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>',
  };

  // 脚本管理器提供 GM 存储时用它，缺权限或换成原生用户脚本时退回 localStorage，
  // 否则读写都会抛错，点击按钮永远只会在 false/true 之间空转。
  function readHiddenState() {
    try {
      if (typeof GM_getValue === 'function') {
        return Boolean(GM_getValue(STORAGE_KEY, false));
      }
    } catch (_) {
      /* fallthrough */
    }

    try {
      return PAGE.localStorage.getItem(STORAGE_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function writeHiddenState(hidden) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(STORAGE_KEY, Boolean(hidden));
      }
    } catch (_) {
      /* fallthrough */
    }

    try {
      PAGE.localStorage.setItem(STORAGE_KEY, hidden ? '1' : '0');
    } catch (_) {
      return;
    }
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) {
      return;
    }

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
body.${HIDDEN_CLASS} [${ROLE_ATTR}="left"],
body.${HIDDEN_CLASS} [${ROLE_ATTR}="right"] {
  display: none !important;
}

@media (min-width: ${MIN_DESKTOP_WIDTH}px) {
  /* 主列到外层行容器逐层放开宽度；X 现在用 grid 定位主列（父容器是 600px 定宽轨道），
     光给 main 加自动外边距不会动，得把轨道折叠成单列再居中 */
  body.${HIDDEN_CLASS} [${ROLE_ATTR}="expand"] {
    width: 100% !important;
    justify-content: center !important;
    justify-items: center !important;
    grid-template-columns: minmax(0, 1fr) !important;
  }

  body.${HIDDEN_CLASS} [${ROLE_ATTR}="primary"] {
    margin-inline: auto !important;
  }
}

#${WIDGET_ID} {
  position: fixed;
  right: max(16px, env(safe-area-inset-right, 0px));
  top: calc(16px + env(safe-area-inset-top, 0px));
  z-index: 2147483647;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border: 1px solid rgba(15, 20, 25, 0.1);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.92);
  box-shadow: 0 4px 16px rgba(15, 20, 25, 0.16);
  backdrop-filter: blur(10px);
}

#${WIDGET_ID} .x-sidebar-toggle-item {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: rgb(15, 20, 25);
  cursor: pointer;
  text-decoration: none;
  transition: background-color 120ms ease, color 120ms ease;
}

#${WIDGET_ID} .x-sidebar-toggle-item:hover {
  background: rgba(15, 20, 25, 0.08);
}

#${WIDGET_ID} .x-sidebar-toggle-item:focus-visible {
  outline: 2px solid rgb(29, 155, 240);
  outline-offset: 1px;
}

#${WIDGET_ID} .x-sidebar-toggle-item[aria-pressed="true"] {
  background: rgba(29, 155, 240, 0.14);
  color: rgb(29, 155, 240);
}

#${WIDGET_ID} .x-sidebar-toggle-item svg {
  width: 20px;
  height: 20px;
  fill: currentColor;
  pointer-events: none;
}

/* 悬停提示，深色胶囊样式参照 X 自带 tooltip */
#${WIDGET_ID} .x-sidebar-toggle-item::after {
  content: attr(data-tip);
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  padding: 5px 9px;
  border-radius: 8px;
  background: rgba(24, 24, 27, 0.95);
  color: rgb(250, 250, 252);
  font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  white-space: nowrap;
  opacity: 0;
  transform: translateY(-3px);
  transition: opacity 120ms ease, transform 120ms ease;
  pointer-events: none;
}

#${WIDGET_ID} .x-sidebar-toggle-item:hover::after,
#${WIDGET_ID} .x-sidebar-toggle-item:focus-visible::after {
  opacity: 1;
  transform: translateY(0);
}

@media (prefers-color-scheme: dark) {
  #${WIDGET_ID} {
    border-color: rgba(239, 243, 244, 0.16);
    background: rgba(22, 24, 28, 0.92);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  }

  #${WIDGET_ID} .x-sidebar-toggle-item {
    color: rgb(239, 243, 244);
  }

  #${WIDGET_ID} .x-sidebar-toggle-item:hover {
    background: rgba(239, 243, 244, 0.1);
  }

  #${WIDGET_ID} .x-sidebar-toggle-item[aria-pressed="true"] {
    background: rgba(29, 155, 240, 0.22);
    color: rgb(120, 192, 247);
  }
}
`;

    document.head.appendChild(style);
  }

  // x-web 客户端把主列和右栏一起塞进全宽的 main 里：main 只是布局容器，primaryColumn
  // 是它的孙节点，sidebarColumn 与 primaryColumn 同级（实测 main 1859px、主列 600px、
  // 右栏 350px）。老布局里 main 自己就是 600px 主列，两侧栏是它的兄弟。所以先按 testid
  // 或列宽定主列，再沿主列的祖先逐层找几何贴边的兄弟，两种布局都能走通。
  function isShown(element) {
    if (!element || !element.isConnected) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findMain() {
    return document.querySelector('main[role="main"]') || document.querySelector('main');
  }

  function shownOne(selector, scope) {
    for (const element of scope.querySelectorAll(selector)) {
      if (isShown(element)) {
        return element;
      }
    }

    return null;
  }

  function findPrimary(main) {
    const primary = shownOne('[data-testid="primaryColumn"]', main);
    if (primary) {
      return primary;
    }

    // main 自己就够窄，说明老布局下它就是主列，不再往下猜。
    if (main.getBoundingClientRect().width < CONTAINER_MIN_WIDTH) {
      return main;
    }

    // 没有 testid 时按列宽猜：main 里第一个 420~760px 宽、够高的可见块就是主列。
    // 只扫三层，免得每 400ms 重扫整棵 main。
    for (const element of main.querySelectorAll(':scope > *, :scope > * > *, :scope > * > * > *')) {
      const rect = element.getBoundingClientRect();
      if (
        rect.width >= PRIMARY_MIN_WIDTH &&
        rect.width <= PRIMARY_MAX_WIDTH &&
        rect.height >= COLUMN_MIN_HEIGHT &&
        window.getComputedStyle(element).position !== 'fixed'
      ) {
        return element;
      }
    }

    return main;
  }

  function findLayout() {
    const main = findMain();
    if (!main || !isShown(main)) {
      return null;
    }

    if (main.getBoundingClientRect().width < 160) {
      return null;
    }

    const primary = findPrimary(main);
    const primaryRect = primary.getBoundingClientRect();

    let left = shownOne('header[role="banner"]', document);
    if (left && left.contains(main)) {
      left = null;
    }

    // 右栏按 testid 直取。x-web 里它就在主列右边、main 内部，
    // 所以「贴在 main 右侧」这条判据不能再用了。
    let right = shownOne('[data-testid="sidebarColumn"]', document);
    if (right && (right.contains(main) || right.contains(primary))) {
      right = null;
    }

    const expand = [];
    let node = primary.parentElement;

    for (let depth = 0; node && node !== document.body && depth < MAX_WALK_DEPTH; depth += 1) {
      expand.push(node);

      const siblings = [...node.children].filter(
        (element) =>
          element !== primary &&
          !element.contains(primary) &&
          isShown(element) &&
          window.getComputedStyle(element).position !== 'fixed',
      );

      if (!right) {
        right = siblings.find((element) => element.getBoundingClientRect().left >= primaryRect.right - 2) || null;
      }

      if (!left) {
        left = siblings.find((element) => element.getBoundingClientRect().right <= primaryRect.left + 2) || null;
      }

      // 新布局（main 是容器）固定收口在 main：主列外面还套着几层定宽容器，要一路
      // 放开到 main，主列才会居中。老布局（main 就是主列）要等左右两栏都定位到才
      // 收口，否则右栏先命中会让循环提前退出，左栏就再也找不到。
      if (primary === main) {
        if (left && right) {
          break;
        }
      } else if (node === main) {
        break;
      }

      node = node.parentElement;
    }

    return { main, primary, left, right, expand };
  }

  function mark(element, role) {
    if (!element) {
      return null;
    }

    if (element.getAttribute(ROLE_ATTR) !== role) {
      element.setAttribute(ROLE_ATTR, role);
    }

    return element;
  }

  function clearStaleRoles(keep) {
    for (const element of document.querySelectorAll(`[${ROLE_ATTR}]`)) {
      if (!keep.includes(element)) {
        element.removeAttribute(ROLE_ATTR);
      }
    }
  }

  let layout = null;
  let layoutRoles = [];
  let lastResolveAt = 0;
  let warnedMissing = false;

  function applyRoles(next) {
    const previous = layout || {};
    const hiddenNow = document.body.classList.contains(HIDDEN_CLASS);

    // 隐藏态下被隐藏的列量出来是 0×0，重新解析会判成「这一列不存在」并清掉标记，
    // 右栏于是自己冒出来。解析期间沿用上一次的引用兜住这种情况。
    const pick = (element, fallback) => {
      if (element && element.isConnected) {
        return element;
      }

      if (hiddenNow && fallback && fallback.isConnected) {
        return fallback;
      }

      return null;
    };

    const left = pick(next.left, previous.left);
    const right = pick(next.right, previous.right);
    const primary = pick(next.primary, previous.primary);

    const roles = [];
    const assign = (element, role) => {
      if (element) {
        mark(element, role);
        roles.push(element);
      }
    };

    assign(left, 'left');
    assign(right, 'right');
    assign(primary, 'primary');

    // 只有「main 是布局容器、主列在它内部」这套新布局才动容器宽度。老布局里两侧栏
    // 是 grid 轨道，X 在列隐藏后会自己重排居中；再折叠轨道反而把主列压成 1fr 的一条。
    if (primary && left && right && primary !== next.main) {
      for (const element of next.expand) {
        if (element.isConnected) {
          mark(element, 'expand');
          roles.push(element);
        }
      }
    }

    clearStaleRoles(roles);
    layoutRoles = roles;
    layout = { main: next.main, primary, left, right, expand: next.expand };
  }

  function layoutComplete() {
    return Boolean(
      layout &&
        layout.primary &&
        layout.right &&
        layoutRoles.length &&
        layoutRoles.every((element) => element.isConnected),
    );
  }

  // 隐藏中的列量出来是 0x0，直接解析会把 left/right 判成不存在并清掉标记，
  // 于是「隐藏状态下再解析一次」会让侧栏重新冒出来。解析期间先摘掉隐藏类，
  // 同一个任务里再挂回去，不会产生中间帧。
  function measureVisible(fn) {
    const body = document.body;
    const wasHidden = body.classList.contains(HIDDEN_CLASS);
    if (wasHidden) {
      body.classList.remove(HIDDEN_CLASS);
    }

    try {
      return fn();
    } finally {
      if (wasHidden) {
        body.classList.add(HIDDEN_CLASS);
      }
    }
  }

  function resolveLayout(force) {
    if (!document.body) {
      return;
    }

    if (!force && layoutComplete()) {
      return;
    }

    const now = Date.now();
    if (!force && now - lastResolveAt < RESOLVE_MIN_INTERVAL) {
      return;
    }
    lastResolveAt = now;

    const next = measureVisible(findLayout);
    if (!next) {
      layout = null;
      layoutRoles = [];
      if (!warnedMissing && document.readyState === 'complete') {
        warnedMissing = true;
        console.warn('[X Sidebar Toggle] 未找到 main 列，页面结构可能又变了；可在控制台执行 __xSidebarToggle.debug() 查看定位结果。');
      }
      return;
    }

    applyRoles(next);
  }

  function updateToggle(toggle, hidden) {
    const label = hidden
      ? '显示侧栏：左侧菜单与右侧边栏'
      : '隐藏侧栏：左侧菜单与右侧边栏';

    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-pressed', String(hidden));
    toggle.dataset.tip = hidden ? '显示侧栏' : '隐藏侧栏';
  }

  function ensureWidget() {
    let widget = document.getElementById(WIDGET_ID);
    if (widget) {
      return widget;
    }

    widget = document.createElement('div');
    widget.id = WIDGET_ID;

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'x-sidebar-toggle-item x-sidebar-toggle-button';
    toggle.innerHTML = ICONS.sidebar;
    toggle.addEventListener('click', () => {
      writeHiddenState(!readHiddenState());
      applyState();
    });

    const repo = document.createElement('a');
    repo.className = 'x-sidebar-toggle-item';
    repo.href = REPO_URL;
    repo.target = '_blank';
    repo.rel = 'noopener noreferrer';
    repo.innerHTML = ICONS.github;
    repo.setAttribute('aria-label', 'GitHub 源码');
    repo.dataset.tip = 'GitHub 源码';

    widget.append(toggle, repo);
    document.body.appendChild(widget);
    return widget;
  }

  function applyState() {
    if (!document.body || !document.head) {
      return;
    }

    ensureStyle();
    resolveLayout(false);

    const hidden = readHiddenState();
    document.body.classList.toggle(HIDDEN_CLASS, hidden);

    const widget = ensureWidget();
    const toggle = widget.querySelector('.x-sidebar-toggle-button');
    if (toggle) {
      updateToggle(toggle, hidden);
    }
  }

  let scheduled = false;

  function scheduleApply() {
    if (scheduled) {
      return;
    }

    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      applyState();
    });
  }

  function patchHistory() {
    if (history.__xLeftMenuTogglePatched) {
      return;
    }

    history.__xLeftMenuTogglePatched = true;

    for (const methodName of ['pushState', 'replaceState']) {
      const original = history[methodName];
      history[methodName] = function (...args) {
        const result = original.apply(this, args);
        resolveLayout(true);
        scheduleApply();
        return result;
      };
    }

    window.addEventListener('popstate', () => {
      resolveLayout(true);
      scheduleApply();
    });
  }

  function startObserver() {
    const root = document.documentElement;
    if (!root || root.__xLeftMenuToggleObserved) {
      return;
    }

    root.__xLeftMenuToggleObserved = true;

    // 路由切换、右栏延迟挂载都靠这层观察兜底；resolveLayout 自带 400ms 节流。
    new MutationObserver(scheduleApply).observe(root, {
      childList: true,
      subtree: true,
    });
  }

  function debug() {
    const main = findMain();
    // 隐藏态下被隐藏的列是 0×0，量不到几何，先临时放开再解析。
    const next = measureVisible(findLayout);
    const describe = (element) => {
      if (!element) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      return {
        tag: element.tagName.toLowerCase(),
        testid: element.getAttribute('data-testid'),
        role: element.getAttribute('role'),
        width: Math.round(rect.width),
        left: Math.round(rect.left),
      };
    };

    return {
      url: location.href,
      hidden: readHiddenState(),
      viewportWidth: window.innerWidth,
      main: describe(main),
      primary: describe(next && next.primary),
      left: describe(next && next.left),
      right: describe(next && next.right),
      expandDepth: next ? next.expand.length : 0,
      roles: [...document.querySelectorAll(`[${ROLE_ATTR}]`)].map((element) => `${element.tagName.toLowerCase()}:${element.getAttribute(ROLE_ATTR)}`),
    };
  }

  PAGE.__xSidebarToggle = {
    apply: applyState,
    resolve: () => resolveLayout(true),
    debug,
  };

  function init() {
    patchHistory();
    startObserver();
    scheduleApply();
  }

  let initAttempts = 0;
  let initTimer = null;

  function tryInit() {
    initAttempts += 1;

    if (!document.body || !document.head) {
      if (initAttempts >= 100 && initTimer) {
        clearInterval(initTimer);
      }
      return;
    }

    if (initTimer) {
      clearInterval(initTimer);
      initTimer = null;
    }

    init();
  }

  document.addEventListener('DOMContentLoaded', tryInit, { once: true });
  initTimer = setInterval(tryInit, 100);
  tryInit();
})();

/* -------------------------------- 评论预览 -------------------------------- */

(function () {
  'use strict';

  // 拦截 fetch 必须在页面上下文里替换 window.fetch，沙箱里的 window 只是代理，
  // 赋值不会影响 X 自己的请求，所以一律走 unsafeWindow。
  const PAGE = (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;

  const LEARN_KEY = 'xcp_learn_v1';
  const LEARN_TTL = 7 * 24 * 60 * 60 * 1000;
  const BUTTON_ATTR = 'data-xcp-button';
  const HOST_ATTR = 'data-xcp-host';
  const STYLE_ID = 'xcp-style';
  const OVERLAY_ID = 'xcp-overlay';
  const LIST_PAGE_LIMIT = 20;
  const SWEEP_INTERVAL = 5000;

  // X 网页端公开的 bearer，所有浏览器请求都带同一个；csrf 取 ct0 cookie。
  const BEARER =
    'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

  // 下面是拿不到实况参数时的兜底值。queryId 跟着前端版本走，会过期；
  // 正常情况下脚本在你打开任意推文详情页时就已经学会了真实参数。
  const FALLBACK_QUERY_ID = '_8aYOgEDz35BrBcBal1-_w';
  const FALLBACK_VARIABLES = {
    focalTweetId: '',
    with_rux_injections: false,
    includePromotedContent: false,
    withCommunity: true,
    withQuickPromoteEligibilityTweetFields: true,
    withBirdwatchNotes: true,
    withVoice: true,
    withV2Timeline: true,
    withDownvotePerspective: false,
    withReactionsMetadata: false,
    withReactionsPerspective: false,
    withSuperFollowsTweetFields: false,
    withSuperFollowsUserFields: false,
  };
  const FALLBACK_FEATURES = {
    rweb_video_screen_enabled: false,
    profile_label_improvements_pcf_label_in_post_enabled: true,
    rweb_tipjar_consumption_enabled: true,
    verified_phone_label_enabled: false,
    creator_subscriptions_tweet_preview_api_enabled: true,
    responsive_web_graphql_timeline_navigation_enabled: true,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    premium_content_api_read_enabled: false,
    communities_web_enable_tweet_community_results_fetch: true,
    c9s_tweet_anatomy_moderator_badge_enabled: true,
    responsive_web_grok_analyze_button_fetch_trends_enabled: false,
    responsive_web_grok_analyze_post_followups_enabled: true,
    responsive_web_jetfuel_frame: false,
    responsive_web_grok_share_attachment_enabled: true,
    responsive_web_grok_annotations_enabled: true,
    articles_preview_enabled: true,
    responsive_web_edit_tweet_api_enabled: true,
    graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    view_counts_everywhere_api_enabled: true,
    longform_notetweets_consumption_enabled: true,
    responsive_web_twitter_article_tweet_consumption_enabled: true,
    tweet_awards_web_tipping_enabled: false,
    responsive_web_grok_show_grok_translated_post: false,
    responsive_web_grok_analysis_button_from_backend: true,
    creator_subscriptions_quote_tweet_preview_enabled: false,
    freedom_of_speech_not_reach_fetch_enabled: true,
    standardized_nudges_misinfo: true,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
    longform_notetweets_rich_text_read_enabled: true,
    longform_notetweets_inline_media_enabled: true,
    responsive_web_grok_image_annotation_enabled: true,
    responsive_web_enhance_cards_enabled: false,
  };
  const FALLBACK_FIELD_TOGGLES = {
    withArticleRichContentState: true,
    withArticlePlainText: true,
    withGrokAnalyze: false,
    withDisallowedReplyControls: false,
  };

  // 描边风格：气泡里两条线，和 X 自带那颗实心回复气泡区分开。
  const ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.7c-4.8 0-8.7 3.25-8.7 7.25 0 2.15 1.14 4.1 3 5.45v3.5l3.16-1.93c.8.19 1.66.28 2.54.28 4.8 0 8.7-3.25 8.7-7.3S16.8 3.7 12 3.7Z"/><path d="M8.1 9.6h7.8M8.1 12.6h4.8"/></svg>';

  const ICONS = {
    close:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.59 12 5.3 6.71a1 1 0 0 1 1.42-1.42L12 10.59l5.29-5.3a1 1 0 0 1 1.42 1.42L13.41 12l5.3 5.29a1 1 0 0 1-1.42 1.42L12 13.41l-5.29 5.3a1 1 0 0 1-1.42-1.42L10.59 12Z"/></svg>',
  };

  function XcpError(message, status) {
    this.name = 'XcpError';
    this.message = message;
    this.status = status || 0;
    this.stack = new Error(message).stack;
  }
  XcpError.prototype = Object.create(Error.prototype);
  XcpError.prototype.constructor = XcpError;

  /* ---------------------------- 接口参数自动学习 ---------------------------- */

  // queryId、feature 开关每次前端发版都会变。与其硬编码一堆会烂掉的常量，
  // 不如盯着页面自己的 TweetDetail 请求，把真实参数抄下来缓存。打开过任意
  // 推文详情页之后，预览用的就是 X 当前正在用的那一套。
  function readLearn() {
    try {
      const raw = PAGE.localStorage.getItem(LEARN_KEY);
      if (!raw) {
        return null;
      }

      const data = JSON.parse(raw);
      if (!data || !data.queryId || Date.now() - (data.at || 0) > LEARN_TTL) {
        return null;
      }

      return data;
    } catch (_) {
      return null;
    }
  }

  function writeLearn(data) {
    try {
      PAGE.localStorage.setItem(LEARN_KEY, JSON.stringify({ ...data, at: Date.now() }));
    } catch (_) {
      /* 存不进去就每次现算，不影响预览 */
    }
  }

  function clearLearn() {
    try {
      PAGE.localStorage.removeItem(LEARN_KEY);
    } catch (_) {
      /* ignore */
    }
  }

  function parseJsonParam(url, name) {
    const raw = url.searchParams.get(name);
    if (!raw) {
      return null;
    }

    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function learnFromUrl(input) {
    const href = typeof input === 'string' ? input : input && input.url;
    if (!href || href.indexOf('/i/api/graphql/') === -1) {
      return;
    }

    const match = /\/i\/api\/graphql\/([^/?]+)\/([^/?]+)/.exec(href);
    if (!match || match[2] !== 'TweetDetail') {
      return;
    }

    let url;
    try {
      url = new URL(href, PAGE.location.href);
    } catch (_) {
      return;
    }

    const variables = parseJsonParam(url, 'variables');
    const features = parseJsonParam(url, 'features');
    if (!variables || variables.focalTweetId == null) {
      return;
    }

    writeLearn({
      queryId: match[1],
      variables,
      features,
      fieldToggles: parseJsonParam(url, 'fieldToggles'),
    });
  }

  const nativeFetch = PAGE.fetch;

  if (typeof nativeFetch === 'function' && !nativeFetch.__xcpPatched) {
    const patched = function (input, init) {
      try {
        learnFromUrl(input);
      } catch (_) {
        /* 学习失败不该影响页面请求 */
      }

      return nativeFetch.apply(PAGE, arguments);
    };

    patched.__xcpPatched = true;
    PAGE.fetch = patched;
  }

  // X 的导航预取挂在 pointerdown / mousedown 上，article 的点击则走 React root
  // 的冒泡代理。光标落在气泡按钮里时先一步把事件吃掉，否则点「预览评论」会
  // 顺带打开推文详情页，浮层就被压在新页面后面了。
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
    document.addEventListener(
      type,
      (event) => {
        const target = event.target;
        if (target instanceof Element && target.closest(`[${BUTTON_ATTR}]`)) {
          event.stopImmediatePropagation();
        }
      },
      true,
    );
  }

  /* -------------------------------- 请求构造 -------------------------------- */

  // 首屏 HTML 里嵌了 X 自己算出来的 feature 默认值，能读到就用它；
  // 比猜 true/false 靠谱，也不用额外请求。
  let htmlCache = null;

  function featureValueFromDocument(key) {
    if (htmlCache == null) {
      try {
        htmlCache = document.documentElement ? document.documentElement.innerHTML : '';
      } catch (_) {
        htmlCache = '';
      }
    }

    if (!htmlCache) {
      return undefined;
    }

    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
      new RegExp(`"${escaped}"\\s*:\\s*\\{\\s*"value"\\s*:\\s*(true|false)`),
      new RegExp(`\\\\"${escaped}\\\\\\"\\s*:\\s*\\{\\\\"value\\\\"\\s*:\\s*(true|false)`),
    ];

    for (const pattern of patterns) {
      const match = pattern.exec(htmlCache);
      if (match) {
        return match[1] === 'true';
      }
    }

    return undefined;
  }

  function buildFeatures(learned) {
    const features = {};
    for (const key of Object.keys(FALLBACK_FEATURES)) {
      const live = featureValueFromDocument(key);
      features[key] = live === undefined ? FALLBACK_FEATURES[key] : live;
    }

    if (learned && learned.features) {
      Object.assign(features, learned.features);
    }

    return features;
  }

  function buildFieldToggles(learned) {
    const toggles = { ...FALLBACK_FIELD_TOGGLES };
    if (learned && learned.fieldToggles) {
      Object.assign(toggles, learned.fieldToggles);
    }

    return toggles;
  }

  function readCsrfToken() {
    const match = /(?:^|;\s*)ct0=([^;]+)/.exec(document.cookie || '');
    return match ? decodeURIComponent(match[1]) : '';
  }

  function graphqlUrl(queryId, variables, features, fieldToggles) {
    const query = [
      ['variables', variables],
      ['features', features],
      ['fieldToggles', fieldToggles],
    ]
      .map(([key, value]) => `${key}=${encodeURIComponent(JSON.stringify(value))}`)
      .join('&');

    return `/i/api/graphql/${queryId}/TweetDetail?${query}`;
  }

  function errorMessage(text, status) {
    try {
      const json = JSON.parse(text);
      const first = json.errors && json.errors[0];
      if (first && first.message) {
        return String(first.message).slice(0, 240);
      }
    } catch (_) {
      /* 不是 JSON，走原文 */
    }

    return String(text || '').slice(0, 240) || `接口返回 ${status}`;
  }

  function missingParams(text) {
    const features = [];
    const toggles = [];
    const featureMatch = /following features cannot be null:?\s*([^"\\}]+)/i.exec(text);
    const toggleMatch = /following field toggles cannot be null:?\s*([^"\\}]+)/i.exec(text);

    if (featureMatch) {
      for (const item of featureMatch[1].split(',')) {
        const key = item.trim();
        if (key) {
          features.push(key);
        }
      }
    }

    if (toggleMatch) {
      for (const item of toggleMatch[1].split(',')) {
        const key = item.trim();
        if (key) {
          toggles.push(key);
        }
      }
    }

    return { features, toggles };
  }

  function friendlyError(status, raw) {
    if (status === 401 || status === 403) {
      return '接口拒绝了这次请求（403）：可能未登录，也可能被 Cloudflare 拦了。';
    }

    if (status === 404) {
      return '接口版本变了：先打开任意一条推文的详情页（点一下评论图标），脚本会自动同步最新参数。';
    }

    if (status === 429) {
      return '请求太频繁，歇一会儿再点。';
    }

    return raw;
  }

  async function requestDetail(tweetId, cursor) {
    const csrf = readCsrfToken();

    let learned = readLearn();
    let queryId = (learned && learned.queryId) || FALLBACK_QUERY_ID;
    let features = buildFeatures(learned);
    let toggles = buildFieldToggles(learned);
    let lastError = null;

    // 服务端会把缺的 feature 名字直接写在 400 里。补上再试，比维护一份
    // 永远追不上的开关清单便宜。
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const variables = { ...FALLBACK_VARIABLES, focalTweetId: tweetId };

      if (learned && learned.variables) {
        for (const [key, value] of Object.entries(learned.variables)) {
          if (key !== 'focalTweetId' && key !== 'cursor' && key !== 'referrer') {
            variables[key] = value;
          }
        }
      }

      if (cursor) {
        variables.cursor = cursor;
        variables.referrer = 'tweet';
      }

      let response;
      try {
        response = await nativeFetch(graphqlUrl(queryId, variables, features, toggles), {
          credentials: 'include',
          headers: {
            authorization: BEARER,
            'x-csrf-token': csrf,
            'x-twitter-auth-type': 'OAuth2Session',
            'x-twitter-active-user': 'yes',
            'x-twitter-client-language': (navigator.language || 'en').slice(0, 2).toLowerCase(),
            accept: 'application/json',
          },
        });
      } catch (error) {
        throw new XcpError(`请求发不出去：${error && error.message ? error.message : '网络异常'}`);
      }

      const text = await response.text();

      if (response.ok) {
        try {
          return JSON.parse(text);
        } catch (_) {
          throw new XcpError('接口返回的不是 JSON，可能被拦截了。');
        }
      }

      const raw = errorMessage(text, response.status);
      lastError = new XcpError(friendlyError(response.status, raw), response.status);

      if (response.status === 400) {
        const missing = missingParams(text);
        if (missing.features.length || missing.toggles.length) {
          for (const key of missing.features) {
            features[key] = true;
          }
          for (const key of missing.toggles) {
            toggles[key] = true;
          }

          // 只把补齐结果回写给已经学到真实参数的缓存；没学过时保留 HTML
          // 里解析实时值的路径，免得把一批猜出来的 true 固化下来。
          if (learned) {
            writeLearn({
              queryId: learned.queryId,
              variables: learned.variables,
              features,
              fieldToggles: toggles,
            });
          }

          continue;
        }
      }

      // 缓存里的 queryId 过期时先扔掉再退回兜底值试一次。
      if (response.status === 404 && learned) {
        clearLearn();
        learned = null;
        queryId = FALLBACK_QUERY_ID;
        continue;
      }

      throw lastError;
    }

    throw lastError || new XcpError('接口请求失败');
  }

  /* -------------------------------- 响应解析 -------------------------------- */

  function unwrapTweet(result) {
    if (!result) {
      return null;
    }

    if (result.__typename === 'TweetWithVisibilityResults') {
      return result.tweet || null;
    }

    if (result.__typename === 'TweetTombstone') {
      return null;
    }

    return result;
  }

  // 三种层级都要认：TimelineTimelineItem 的 content.itemContent、
  // TimelineTimelineModule 的 items[].item.itemContent，以及裸的 tweet_results。
  function tweetResultOf(holder) {
    const wrapper = holder && holder.item ? holder.item : holder;
    const itemContent = wrapper && wrapper.itemContent ? wrapper.itemContent : wrapper;
    const result = itemContent && itemContent.tweet_results && itemContent.tweet_results.result;
    return result ? unwrapTweet(result) : null;
  }

  function mapTweet(tweet) {
    const legacy = tweet.legacy || {};
    const core = tweet.core || {};
    const user = (core.user_results && core.user_results.result) || {};
    // 2026-12 实测：用户字段又回到 user.legacy（name / screen_name /
    // profile_image_url_https），user.core 为 null；只读 core 会让每条评论
    // 都渲染成「未知用户」、头像空白。两套都认。
    const userCore = user.core || {};
    const userLegacy = user.legacy || {};

    const noteText =
      tweet.note_tweet &&
      tweet.note_tweet.note_tweet_results &&
      tweet.note_tweet.note_tweet_results.result &&
      tweet.note_tweet.note_tweet_results.result.text;

    let text = noteText || legacy.full_text || '';
    const entities = legacy.entities || {};

    for (const link of entities.urls || []) {
      if (link.url && link.display_url) {
        text = text.split(link.url).join(link.display_url);
      }
    }

    for (const media of entities.media || []) {
      if (media.url) {
        text = text.split(media.url).join('');
      }
    }

    const avatar =
      (user.avatar && user.avatar.image_url) ||
      userLegacy.profile_image_url_https ||
      '';

    return {
      id: tweet.rest_id || legacy.id_str || '',
      name: userCore.name || userLegacy.name || '',
      screenName: userCore.screen_name || userLegacy.screen_name || '',
      avatar: avatar ? avatar.replace(/_normal(\.[a-z]+)$/i, '_x96$1') : '',
      text: text.replace(/\s+$/, ''),
      createdAt: legacy.created_at || '',
      likes: Number(legacy.favorite_count) || 0,
      replies: Number(legacy.reply_count) || 0,
    };
  }

  function readEntry(entry, focalId, output) {
    const content = entry && entry.content;
    if (!content) {
      return;
    }

    if (content.cursorType) {
      if (content.cursorType === 'Bottom' && content.value) {
        output.cursor = content.value;
      }
      return;
    }

    const single = tweetResultOf(content);
    if (single) {
      collect(single, focalId, output);
    }

    if (Array.isArray(content.items)) {
      for (const item of content.items) {
        const tweet = tweetResultOf(item || {});
        if (tweet) {
          collect(tweet, focalId, output);
        }
      }
    }
  }

  function collect(tweet, focalId, output) {
    const id = tweet.rest_id || (tweet.legacy && tweet.legacy.id_str);
    if (!id || id === focalId || output.seen.has(id)) {
      return;
    }

    if (tweet.promotedMetadata) {
      return;
    }

    output.seen.add(id);
    output.tweets.push(mapTweet(tweet));
  }

  function parseDetail(payload, focalId) {
    const data = (payload && payload.data) || {};
    const timeline =
      data.threaded_conversation_with_injections_v2 || data.timeline_v2 || data.timeline || null;
    const instructions = (timeline && timeline.instructions) || [];

    const output = { tweets: [], cursor: null, seen: new Set() };

    for (const instruction of instructions) {
      if (Array.isArray(instruction.entries)) {
        for (const entry of instruction.entries) {
          readEntry(entry, focalId, output);
        }
      }

      if (instruction.entry) {
        readEntry(instruction.entry, focalId, output);
      }

      if (Array.isArray(instruction.moduleItems)) {
        for (const item of instruction.moduleItems) {
          const tweet = tweetResultOf(item || {});
          if (tweet) {
            collect(tweet, focalId, output);
          }
        }
      }
    }

    if (!timeline && !data.tweetResult) {
      throw new XcpError('接口里没有评论数据，这条推文可能关闭了回复。');
    }

    return { tweets: output.tweets, cursor: output.cursor };
  }

  /* ------------------------------ 详情页 HTML 回退 ------------------------------ */

  // 2026-11 实测：x.com 被 Service Worker 接管后，页面自己不产生 /i/api/graphql
  // 请求，自建的 GraphQL 调用直接 403（空 body）。这种情况下改抓同源的详情页
  // HTML —— SSR 已经把回复渲染进去了，用和实时 DOM 同一套选择器就能解析。
  function countFromLabel(label) {
    if (!label) {
      return 0;
    }

    const match = /([\d.,]+)\s*([KMB万]?)/.exec(String(label));
    if (!match) {
      return 0;
    }

    let value = parseFloat(match[1].replace(/,/g, ''));
    if (!Number.isFinite(value)) {
      return 0;
    }

    if (match[2] === 'K') {
      value *= 1e3;
    } else if (match[2] === 'M') {
      value *= 1e6;
    } else if (match[2] === '万') {
      value *= 1e4;
    }

    return Math.round(value);
  }

  function parseArticleNode(article) {
    const link = statusLinkOf(article);
    const href = (link && link.getAttribute('href')) || '';
    const match = STATUS_HREF.exec(href);
    if (!match) {
      return null;
    }

    const text = tweetTextNode(article);
    const time = article.querySelector('time');
    const reply = article.querySelector('[aria-label*="回复"], [aria-label*="repl" i]');
    const like = article.querySelector('[aria-label*="点赞"], [aria-label*="like" i], [aria-label*="喜欢"]');

    return {
      id: match[2],
      screenName: match[1],
      name: displayNameOf(article, match[1]),
      text: text ? (text.textContent || '').trim() : '',
      avatar: avatarOf(article),
      createdAt: (time && time.getAttribute('datetime')) || '',
      replies: countFromLabel(reply && reply.getAttribute('aria-label')),
      likes: countFromLabel(like && like.getAttribute('aria-label')),
    };
  }

  let lastTrace = null;

  async function requestThreadFromHtml(handle, tweetId) {
    const response = await nativeFetch(`/${encodeURIComponent(handle)}/status/${tweetId}`, {
      credentials: 'include',
      headers: { accept: 'text/html' },
    });

    if (!response.ok) {
      throw new XcpError(`详情页也打不开（${response.status}）`, response.status);
    }

    const html = await response.text();
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const articles = parsed.querySelectorAll('article');
    const tweets = [];
    const seen = new Set();

    for (const node of articles) {
      const item = parseArticleNode(node);
      if (!item || item.id === tweetId || seen.has(item.id)) {
        continue;
      }
      seen.add(item.id);
      tweets.push(item);
    }

    lastTrace = {
      channel: 'html',
      status: response.status,
      htmlLength: html.length,
      articles: articles.length,
      tweets: tweets.length,
      challenge: /challenge-platform|cf-chl|Just a moment/i.test(html),
      shell: /id="react-root"/.test(html) && html.length < 40000,
    };

    // 2026-12 实测：带 accept: text/html 的详情页 document 只是 SPA 空壳
    // （318 KB 里 0 个 article、0 个 tweet_results），SSR 根本不渲染回复。
    // 这条通道拿不到东西，直接跳过，别再白下载一遍。
    if (!articles.length) {
      throw new XcpError('详情页是 SPA 空壳，没有可解析的回复');
    }

    if (!tweets.length) {
      throw new XcpError(
        `详情页里没解析到回复（页面 ${html.length} 字节、${articles.length} 个 article）`,
      );
    }

    return { tweets, cursor: null };
  }

  const POPUP_NAME = 'xcp-thread';
  const POPUP_TIMEOUT = 12000;

  // 最后一级回退：让浏览器自己把详情页渲染出来，再读渲染后的 DOM。
  // fetch 回来的是 SPA 空壳（SSR 只服务分享预览），只有真渲染过的页面里才有 article。
  function requestThreadFromWindow(source) {
    return new Promise((resolve, reject) => {
      const url = `/${source.screenName}/status/${source.id}`;
      const width = 560;
      const height = 760;
      const left = Math.max(0, Math.round((PAGE.screen.width - width) / 2));
      const top = Math.max(0, Math.round((PAGE.screen.height - height) / 3));

      let popup = null;
      try {
        popup = PAGE.open(url, POPUP_NAME, `width=${width},height=${height},left=${left},top=${top}`);
      } catch (_) {
        popup = null;
      }

      if (!popup) {
        reject(new XcpError('预览要临时开一个详情页窗口，被浏览器拦了。'));
        return;
      }

      let settled = false;
      let timer = null;

      function cleanup() {
        PAGE.removeEventListener('message', onMessage);
        if (timer) clearTimeout(timer);
        try {
          if (popup && !popup.closed) popup.close();
        } catch (_) {
          /* 关不掉就让它留着 */
        }
      }

      function finish(fn, value) {
        if (settled) return;
        settled = true;
        cleanup();
        fn(value);
      }

      function onMessage(event) {
        if (event.origin !== location.origin) return;

        const data = event.data;
        if (!data || data.type !== 'xcp:thread' || String(data.tweetId) !== String(source.id)) {
          return;
        }

        // 窗口侧也会过滤一遍主贴，但那边靠 URL 推断 focal id，未必稳；
        // 主窗口手里有确定的 source.id，再滤一次才保险。
        const tweets = (data.tweets || []).filter(
          (item) => item && String(item.id) !== String(source.id),
        );

        lastTrace = { channel: 'window', received: (data.tweets || []).length, kept: tweets.length };

        if (!tweets.length) {
          finish(reject, new XcpError('预览窗口里也没读到回复。'));
          return;
        }

        finish(resolve, { tweets, cursor: null });
      }

      timer = setTimeout(() => {
        finish(reject, new XcpError('详情页窗口没在 12 秒内返回回复。'));
      }, POPUP_TIMEOUT);

      PAGE.addEventListener('message', onMessage);
    });
  }

  // 作为预览窗口被打开时，把渲染出来的回复回传给主窗口。
  function runCollector() {
    if (PAGE.name !== POPUP_NAME || !PAGE.opener) {
      return;
    }

    const focal = /\/status\/(\d+)/.exec(location.pathname);
    const focalId = focal ? focal[1] : '';
    const deadline = Date.now() + 10000;

    function readAll() {
      const tweets = [];
      const seen = new Set();

      for (const article of document.querySelectorAll('article')) {
        const item = parseArticleNode(article);
        if (!item || item.id === focalId || seen.has(item.id)) continue;
        seen.add(item.id);
        tweets.push(item);
      }

      return tweets;
    }

    function send() {
      const tweets = readAll();

      try {
        PAGE.opener.postMessage(
          { type: 'xcp:thread', tweetId: focalId, tweets },
          location.origin,
        );
      } catch (_) {
        /* 主窗口可能已经关了 */
      }

      setTimeout(() => {
        try {
          PAGE.close();
        } catch (_) {
          /* ignore */
        }
      }, 150);
    }

    function attempt() {
      // 首屏水合要时间：article 还不够就先等，到了上限把手上有的发出去。
      if (document.querySelectorAll('article').length < 2 && Date.now() < deadline) {
        setTimeout(attempt, 400);
        return;
      }

      if (!readAll().length && Date.now() < deadline) {
        setTimeout(attempt, 400);
        return;
      }

      send();
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', attempt, { once: true });
    } else {
      attempt();
    }
  }

  async function requestPage(source, cursor) {
    let detailError = null;

    try {
      const payload = await requestDetail(source.id, cursor);
      return parseDetail(payload, source.id);
    } catch (error) {
      detailError = error;
    }

    // 分页没有回退可言：后两条通道都给不出 cursor。
    if (cursor || !source.screenName) {
      throw detailError;
    }

    try {
      return await requestThreadFromHtml(source.screenName, source.id);
    } catch (_) {
      // 详情页是 SPA 空壳，这条通道不存在了；错误合并进最后一条提示，
      // 不覆盖接口通道的原始原因。
    }

    try {
      return await requestThreadFromWindow(source);
    } catch (error) {
      throw new XcpError(`${error.message}；接口通道：${detailError.message}`, error.status);
    }
  }

  /* -------------------------------- 文本格式化 -------------------------------- */

  function relTime(value) {
    const time = Date.parse(value || '');
    if (!Number.isFinite(time)) {
      return '';
    }

    const diff = Date.now() - time;
    if (diff < 45 * 1000) {
      return '刚刚';
    }

    if (diff < 60 * 60 * 1000) {
      return `${Math.max(1, Math.round(diff / 60000))}分钟`;
    }

    if (diff < 24 * 60 * 60 * 1000) {
      return `${Math.round(diff / 3600000)}小时`;
    }

    const date = new Date(time);
    const now = new Date();
    const month = date.getMonth() + 1;
    const day = date.getDate();

    if (date.getFullYear() === now.getFullYear()) {
      return `${month}月${day}日`;
    }

    return `${date.getFullYear()}年${month}月${day}日`;
  }

  function formatCount(value) {
    const count = Number(value) || 0;
    if (count < 10000) {
      return String(count);
    }

    return `${(count / 10000).toFixed(1).replace(/\.0$/, '')}万`;
  }

  /* ---------------------------------- 浮层 ---------------------------------- */

  function ensureStyle() {
    if (document.getElementById(STYLE_ID) || !document.head) {
      return;
    }

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
.${'xcp-action'} {
  display: flex;
  align-items: center;
}

.xcp-action-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34.75px;
  height: 34.75px;
  margin: -8px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: rgb(83, 100, 113);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.xcp-action-button:hover {
  background: rgba(29, 155, 240, 0.1);
  color: rgb(29, 155, 240);
}

.xcp-action-button:focus-visible {
  outline: 2px solid rgb(29, 155, 240);
  outline-offset: -2px;
}

.xcp-action-button svg {
  width: 18.75px;
  height: 18.75px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

#${OVERLAY_ID} {
  position: fixed;
  inset: 0;
  /* popover 的 UA 默认样式（margin:auto / border / fit-content）要全部压掉 */
  margin: 0;
  border: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  overflow: hidden;
  z-index: 2147483647;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  box-sizing: border-box;
  background: rgba(0, 0, 0, 0.52);
  animation: xcp-fade 140ms ease;
}

@keyframes xcp-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}

#${OVERLAY_ID} .xcp-dialog {
  display: flex;
  flex-direction: column;
  width: min(600px, 100%);
  max-height: min(82vh, 780px);
  border-radius: 18px;
  overflow: hidden;
  background: #fff;
  color: rgb(15, 20, 25);
  box-shadow: 0 16px 56px rgba(0, 0, 0, 0.4);
  font: 15px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] {
  background: rgb(21, 24, 28);
  color: rgb(231, 233, 234);
}

#${OVERLAY_ID} .xcp-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 12px 12px 16px;
  border-bottom: 1px solid rgba(15, 20, 25, 0.1);
  flex: 0 0 auto;
}

#${OVERLAY_ID} .xcp-head h2 {
  margin: 0;
  font-size: 19px;
  font-weight: 800;
  letter-spacing: -0.01em;
}

#${OVERLAY_ID} .xcp-head-count {
  font-size: 13px;
  font-weight: 500;
  color: rgb(83, 100, 113);
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-head {
  border-bottom-color: rgba(231, 233, 234, 0.12);
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-head-count {
  color: rgb(139, 152, 165);
}

#${OVERLAY_ID} .xcp-close {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

#${OVERLAY_ID} .xcp-close:hover {
  background: rgba(15, 20, 25, 0.08);
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-close:hover {
  background: rgba(239, 243, 244, 0.1);
}

#${OVERLAY_ID} .xcp-close svg {
  width: 19px;
  height: 19px;
  fill: currentColor;
}

#${OVERLAY_ID} .xcp-source {
  flex: 0 0 auto;
  display: flex;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid rgba(15, 20, 25, 0.1);
  background: rgba(15, 20, 25, 0.03);
  cursor: pointer;
  transition: background-color 120ms ease;
}

#${OVERLAY_ID} .xcp-source:hover {
  background: rgba(15, 20, 25, 0.06);
}

#${OVERLAY_ID} .xcp-source:focus-visible {
  outline: 2px solid rgb(29, 155, 240);
  outline-offset: -2px;
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-source:hover {
  background: rgba(255, 255, 255, 0.07);
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-source {
  border-bottom-color: rgba(231, 233, 234, 0.12);
  background: rgba(255, 255, 255, 0.04);
}

#${OVERLAY_ID} .xcp-source-body {
  min-width: 0;
}

#${OVERLAY_ID} .xcp-source-name {
  font-size: 14px;
  font-weight: 700;
}

#${OVERLAY_ID} .xcp-source-handle {
  margin-left: 4px;
  font-size: 14px;
  font-weight: 400;
  color: rgb(83, 100, 113);
}

#${OVERLAY_ID} .xcp-source-text {
  margin-top: 3px;
  font-size: 14px;
  color: rgb(83, 100, 113);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  /* 摘要只要两行，换行按普通空白折叠，别让 pre-wrap 把第二行吃掉 */
  white-space: normal;
  word-break: break-word;
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-source-handle,
#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-source-text {
  color: rgb(139, 152, 165);
}

#${OVERLAY_ID} .xcp-list {
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px 0 12px;
}

#${OVERLAY_ID} .xcp-item {
  display: flex;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid rgba(15, 20, 25, 0.07);
  cursor: pointer;
  transition: background-color 120ms ease;
}

#${OVERLAY_ID} .xcp-item:hover {
  background: rgba(15, 20, 25, 0.03);
}

#${OVERLAY_ID} .xcp-item:focus-visible {
  outline: 2px solid rgb(29, 155, 240);
  outline-offset: -2px;
}

#${OVERLAY_ID} .xcp-reply {
  margin-left: auto;
  padding: 3px 12px;
  border: 1px solid rgba(29, 155, 240, 0.5);
  border-radius: 999px;
  background: transparent;
  color: rgb(29, 155, 240);
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  transition: background-color 120ms ease;
}

#${OVERLAY_ID} .xcp-reply:hover {
  background: rgba(29, 155, 240, 0.1);
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-reply {
  border-color: rgba(29, 155, 240, 0.6);
  color: rgb(29, 155, 240);
}

#${OVERLAY_ID} .xcp-item:first-child {
  border-top: 0;
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-item {
  border-top-color: rgba(231, 233, 234, 0.1);
}

#${OVERLAY_ID} .xcp-avatar {
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  object-fit: cover;
  background: rgba(15, 20, 25, 0.08);
}

#${OVERLAY_ID} .xcp-item-body {
  min-width: 0;
  flex: 1 1 auto;
}

#${OVERLAY_ID} .xcp-meta {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  font-size: 14px;
  line-height: 1.3;
}

#${OVERLAY_ID} .xcp-name {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 60%;
}

#${OVERLAY_ID} .xcp-handle,
#${OVERLAY_ID} .xcp-time {
  color: rgb(83, 100, 113);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-handle,
#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-time {
  color: rgb(139, 152, 165);
}

#${OVERLAY_ID} .xcp-text {
  margin-top: 2px;
  font-size: 15px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}

#${OVERLAY_ID} .xcp-stats {
  display: flex;
  gap: 18px;
  margin-top: 8px;
  font-size: 13px;
  color: rgb(83, 100, 113);
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-stats {
  color: rgb(139, 152, 165);
}

#${OVERLAY_ID} .xcp-note {
  padding: 28px 20px;
  text-align: center;
  font-size: 14px;
  color: rgb(83, 100, 113);
  white-space: pre-wrap;
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-note {
  color: rgb(139, 152, 165);
}

#${OVERLAY_ID} .xcp-skeleton {
  height: 58px;
  margin: 10px 16px;
  border-radius: 12px;
  background: linear-gradient(90deg, rgba(15, 20, 25, 0.06) 25%, rgba(15, 20, 25, 0.12) 37%, rgba(15, 20, 25, 0.06) 63%);
  background-size: 400% 100%;
  animation: xcp-shimmer 1.3s ease-in-out infinite;
}

#${OVERLAY_ID} .xcp-dialog[data-theme="dark"] .xcp-skeleton {
  background-image: linear-gradient(90deg, rgba(255, 255, 255, 0.06) 25%, rgba(255, 255, 255, 0.12) 37%, rgba(255, 255, 255, 0.06) 63%);
}

@keyframes xcp-shimmer {
  from { background-position: 100% 0; }
  to { background-position: 0 0; }
}

@media (max-width: 560px) {
  #${OVERLAY_ID} {
    padding: 0;
    align-items: flex-end;
  }

  #${OVERLAY_ID} .xcp-dialog {
    width: 100%;
    max-height: 88vh;
    border-radius: 18px 18px 0 0;
  }
}
`;
    document.head.appendChild(style);
  }

  function isDarkTheme() {
    try {
      const background = getComputedStyle(document.body).backgroundColor;
      const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(background);
      if (match) {
        const luminance =
          (Number(match[1]) + Number(match[2]) + Number(match[3])) / 3;
        return luminance < 110;
      }
    } catch (_) {
      /* 读不到就退回系统偏好 */
    }

    return matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text != null) {
      element.textContent = text;
    }
    return element;
  }

  let session = null;
  let pageOverflow = null;

  function closePreview() {
    if (session && session.root) {
      // popover 打开时元素在 top layer，撤掉之前先收层，不然会留一层空壳挡住页面。
      try {
        if (session.root.matches(':popover-open')) {
          session.root.hidePopover();
        }
      } catch (_) {
        /* 不支持 popover 的浏览器直接移除即可 */
      }
    }

    if (session && session.root && session.root.parentNode) {
      session.root.parentNode.removeChild(session.root);
    }
    if (session) {
      session.closed = true;
    }
    session = null;

    // X 自己也可能写 overflow，别直接清成空串，回放打开前的原值。
    if (pageOverflow !== null) {
      document.documentElement.style.overflow = pageOverflow;
      pageOverflow = null;
    }
  }

  function buildShell(source) {
    ensureStyle();
    closePreview();

    const root = node('div');
    root.id = OVERLAY_ID;
    // X 的模态用 z-index: 2147483647，普通 fixed 层会被压在下面 ——
    // 表现为「接口通了、数据也拿到了，但屏幕上什么都看不到」。
    // popover 直接进 top layer，任何 z-index 都盖不住。
    root.setAttribute('popover', 'manual');
    root.addEventListener('mousedown', (event) => {
      if (event.target === root) {
        closePreview();
      }
    });

    const dialog = node('div', 'xcp-dialog');
    dialog.dataset.theme = isDarkTheme() ? 'dark' : 'light';

    const head = node('div', 'xcp-head');
    const title = node('h2', null, '评论');
    const count = node('span', 'xcp-head-count', '');
    const close = node('button', 'xcp-close');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭评论预览');
    close.innerHTML = ICONS.close;
    close.addEventListener('click', closePreview);

    head.append(title, count, close);

    const quote = node('div', 'xcp-source');

    if (statusUrl(source)) {
      quote.tabIndex = 0;
      quote.setAttribute('role', 'link');
      quote.title = '在 X 打开原推文';
      quote.addEventListener('click', () => openStatus(source, false));
      quote.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          openStatus(source, false);
        }
      });
    }
    const quoteBody = node('div', 'xcp-source-body');
    const quoteName = node('span', 'xcp-source-name', source.name || '');
    const quoteHandle = node('span', 'xcp-source-handle', source.screenName ? `@${source.screenName}` : '');
    const quoteLine = node('div');
    quoteLine.append(quoteName, quoteHandle);
    const quoteText = node('div', 'xcp-source-text', source.text || '');
    quoteBody.append(quoteLine, quoteText);

    if (source.avatar) {
      const avatar = node('img', 'xcp-avatar');
      avatar.src = source.avatar;
      avatar.alt = '';
      quote.append(avatar);
    }

    quote.append(quoteBody);

    const list = node('div', 'xcp-list');
    dialog.append(head, quote, list);
    root.append(dialog);

    if (pageOverflow === null) {
      pageOverflow = document.documentElement.style.overflow || '';
    }
    document.documentElement.style.overflow = 'hidden';
    document.body.appendChild(root);

    try {
      if (typeof root.showPopover === 'function') {
        root.showPopover();
      }
    } catch (_) {
      // showPopover 失败时元素会卡在 UA 的 display:none 上，必须摘掉属性退回普通层，
      // 否则浮层在 DOM 里但不显示 —— 和「接口通了却看不到评论」是同一个症状。
      root.removeAttribute('popover');
    }

    session = {
      root,
      dialog,
      list,
      count,
      source,
      cursor: null,
      loading: false,
      done: false,
      tweets: [],
      seen: new Set(),
      autoLoads: 0,
      closed: false,
    };

    list.addEventListener('scroll', () => {
      if (!session || session.closed || session.loading || session.done) {
        return;
      }

      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 160) {
        loadMore();
      }
    });

    return session;
  }

  function renderSkeleton(target, rows) {
    target.textContent = '';
    for (let index = 0; index < rows; index += 1) {
      target.append(node('div', 'xcp-skeleton'));
    }
  }

  function renderNote(target, message) {
    target.textContent = '';
    target.append(node('div', 'xcp-note', message));
  }

  // 浮层只做预览，交互全部交回 X：整行点开就是该条评论的详情页（回复、点赞、
  // 展开楼层都在那边），「回复」按钮走官方 intent 直接进 composer。
  // 别指望 iframe —— X 的 document 带 x-frame-options: DENY，连同源都嵌不了。
  function statusUrl(item) {
    if (!item || !item.screenName || !item.id) {
      return '';
    }

    return `https://x.com/${item.screenName}/status/${item.id}`;
  }

  // 该推文还在当前页面 DOM 里时，直接点它自己的链接 / 回复按钮 —— X 会用 SPA
  // 就地弹详情页和回复框，不整页刷新、也不开新标签页，等于「复用 X 的评论页」。
  // 只有接口里带出来、页面上没有对应 article 的评论才退回跳转。
  function articleOf(id) {
    for (const article of document.querySelectorAll('article')) {
      const link = statusLinkOf(article);
      const match = link && STATUS_HREF.exec(link.getAttribute('href') || '');
      if (match && match[2] === String(id)) {
        return article;
      }
    }

    return null;
  }

  function nativeReplyButton(article) {
    const direct = article.querySelector('[data-testid="reply"]');
    if (direct) {
      return direct;
    }

    const group = actionGroupOf(article);
    if (!group) {
      return null;
    }

    // 新版操作栏五格固定顺序：回复 / 转帖 / 点赞 / 浏览量 / 书签+分享，第一格就是回复。
    for (const cell of group.children) {
      const button = cell.matches('[role="button"], button')
        ? cell
        : cell.querySelector('[role="button"], button');
      if (button) {
        return button;
      }
    }

    return null;
  }

  function openStatus(item, newTab) {
    const url = statusUrl(item);
    if (!url) {
      return;
    }

    if (newTab) {
      PAGE.open(url, '_blank', 'noopener');
      return;
    }

    const article = articleOf(item.id);
    const link = article && statusLinkOf(article);
    if (link) {
      closePreview();
      link.click();
      return;
    }

    closePreview();

    // 页面上没有对应的 article（评论来自接口）时直接弹窗，不在当前页跳走 ——
    // 用户正停在时间线上，整页导航会把位置和浮层一起丢掉。
    PAGE.open(url, '_blank', 'noopener');
  }

  function replyTo(item) {
    if (!item || !item.id) {
      return;
    }

    const article = articleOf(item.id);
    const button = article && nativeReplyButton(article);
    if (button) {
      closePreview();
      button.click();
      return;
    }

    // 评论来自接口、页面上没有对应 article 时，退回官方 composer。
    PAGE.open(
      `https://x.com/intent/post?in_reply_to=${encodeURIComponent(item.id)}`,
      '_blank',
      'noopener',
    );
  }

  function renderTweet(item) {
    const row = node('div', 'xcp-item');
    const canOpen = Boolean(statusUrl(item));

    if (canOpen) {
      row.tabIndex = 0;
      row.setAttribute('role', 'link');
      row.title = '在 X 打开这条评论';
      row.addEventListener('click', (event) => {
        if (event.target.closest('.xcp-reply')) {
          return;
        }
        // 用户正在选文本复制时不要把人带走
        const selected = String((PAGE.getSelection && PAGE.getSelection()) || '');
        if (selected) {
          return;
        }
        openStatus(item, event.ctrlKey || event.metaKey);
      });
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          openStatus(item, event.ctrlKey || event.metaKey);
        }
      });
    }

    if (item.avatar) {
      const avatar = node('img', 'xcp-avatar');
      avatar.src = item.avatar;
      avatar.alt = '';
      avatar.loading = 'lazy';
      avatar.referrerPolicy = 'no-referrer';
      row.append(avatar);
    }

    const body = node('div', 'xcp-item-body');
    const meta = node('div', 'xcp-meta');
    meta.append(
      node('span', 'xcp-name', item.name || '未知用户'),
      node('span', 'xcp-handle', item.screenName ? `@${item.screenName}` : ''),
      node('span', 'xcp-time', relTime(item.createdAt) ? `· ${relTime(item.createdAt)}` : ''),
    );

    body.append(meta);

    if (item.text) {
      body.append(node('div', 'xcp-text', item.text));
    }

    const stats = node('div', 'xcp-stats');
    stats.append(
      node('span', null, `回复 ${formatCount(item.replies)}`),
      node('span', null, `喜欢 ${formatCount(item.likes)}`),
    );

    if (item.id) {
      const reply = node('button', 'xcp-reply', '回复');
      reply.type = 'button';
      reply.title = '在 X 回复这条评论';
      reply.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        replyTo(item);
      });
      stats.append(reply);
    }

    body.append(stats);
    row.append(body);
    return row;
  }

  async function loadMore() {
    const current = session;
    if (!current || current.loading || current.done) {
      return;
    }

    current.loading = true;

    if (!current.tweets.length) {
      renderSkeleton(current.list, 4);
    }

    try {
      const page = await requestPage(current.source, current.cursor);
      if (!session || session !== current || current.closed) {
        return;
      }
      const isFirst = current.tweets.length === 0;

      if (isFirst) {
        current.list.textContent = '';
      }

      // 分页边界上服务端会漏同一条回复，跨页按 id 再去一次重。
      for (const tweet of page.tweets) {
        if (current.seen.has(tweet.id)) {
          continue;
        }

        current.seen.add(tweet.id);
        current.tweets.push(tweet);
        current.list.append(renderTweet(tweet));
      }

      current.count.textContent = current.tweets.length ? `已加载 ${current.tweets.length}` : '';
      current.cursor = page.cursor || null;

      if (!current.cursor) {
        current.done = true;
        if (!current.tweets.length) {
          renderNote(current.list, '这条推文下还没有可显示的评论。');
        } else {
          current.list.append(node('div', 'xcp-note', '没有更多评论了'));
        }
      } else if (isFirst && !page.tweets.length) {
        renderNote(current.list, '这一页没有评论，继续下滑加载下一段。');
      }

      // 第一页不满一屏时用户滚不动，不会触发 scroll；主动接一段，
      // 但设上限，避免服务端一直返回空页时空转。
      if (current.cursor && current.autoLoads < 3 && current.list.scrollHeight <= current.list.clientHeight + 40) {
        current.autoLoads += 1;
        requestAnimationFrame(() => {
          if (session === current && !current.closed && !current.loading) {
            loadMore();
          }
        });
      }
    } catch (error) {
      if (!session || session !== current || current.closed) {
        return;
      }

      const message = error && error.message ? error.message : '读取评论失败';
      if (!current.tweets.length) {
        renderNote(current.list, message);
      } else {
        current.list.append(node('div', 'xcp-note', message));
      }
      current.done = true;
    } finally {
      if (session === current) {
        current.loading = false;
      }
    }
  }

  /* -------------------------------- 推文识别 -------------------------------- */

  // 2026-11 实测：x.com 的 DOM 换成 Tailwind 版本，data-testid 基本清空，
  // 旧版靠 testid 的定位全部失效。两套结构同时认：
  //   新版 action bar：article 里唯一一个含 /analytics 链接的 role=group，
  //                    五个直接子节点依次是 回复 / 转帖 / 点赞 / 浏览量 / 书签+分享；
  //   旧版 action bar：reply 按钮往上数到 role=group。
  function actionGroupOf(article) {
    const analytics = article.querySelector('a[href*="/analytics"]');
    if (analytics) {
      const owner = analytics.closest('div[role="group"]');
      if (owner) {
        return owner;
      }
    }

    const reply = article.querySelector('[data-testid="reply"]');
    if (!reply) {
      return null;
    }

    let element = reply.parentElement;
    for (let depth = 0; element && element !== article && depth < 5; depth += 1) {
      if (element.getAttribute('role') === 'group') {
        return element;
      }
      element = element.parentElement;
    }

    return null;
  }

  // 只认 /user/status/<id> 这种纯链接；/status/<id>/analytics、/photo/1 都要排除，
  // 否则会把浏览量链接当成推文链接。
  const STATUS_HREF = /^\/([^/]+)\/status\/(\d+)(?:\?|$)/;

  function statusLinkOf(article) {
    const links = article.querySelectorAll('a[href*="/status/"]');
    for (const link of links) {
      if (STATUS_HREF.test(link.getAttribute('href') || '')) {
        return link;
      }
    }

    return null;
  }

  // 新版正文是带 lang 的 div，旧版是 tweetText。
  function tweetTextNode(article) {
    return article.querySelector('[data-testid="tweetText"]') || article.querySelector('[lang]');
  }

  function displayNameOf(article, handle) {
    const nameBlock = article.querySelector('[data-testid="User-Name"]');
    if (nameBlock) {
      // User-Name 里塞着显示名、@handle 和时间，取第一个子块最干净。
      const first = nameBlock.firstElementChild || nameBlock;
      return (first.textContent || '').trim().replace(/\s*@\w+[\s\S]*$/, '').trim();
    }

    // 新版没有 User-Name：显示名通常挂在指向本人主页、且文本不是 @handle 的链接上。
    for (const link of article.querySelectorAll(`a[href="/${handle}"]`)) {
      const text = (link.textContent || '').trim();
      if (text && text !== `@${handle}`) {
        return text;
      }
    }

    return handle;
  }

  function avatarOf(article) {
    const image =
      article.querySelector('[data-testid^="Tweet-User-Avatar"] img') ||
      article.querySelector('img[src*="profile_images"]');
    return image ? image.src : '';
  }

  function describeArticle(article) {
    const link = statusLinkOf(article);
    const href = (link && link.getAttribute('href')) || '';
    const match = STATUS_HREF.exec(href);
    if (!match) {
      return null;
    }

    const text = tweetTextNode(article);

    return {
      id: match[2],
      screenName: match[1],
      name: displayNameOf(article, match[1]),
      // innerText 保留可见换行；jsdom 之类没有 innerText 的环境退回 textContent。
      text: text ? (text.innerText || text.textContent || '').trim() : '',
      avatar: avatarOf(article),
    };
  }

  // 截图里那颗按钮在「浏览量」和「书签」之间：挂在 role=group 的直接子节点上，
  // 直接 append 会被挤到最右边、把书签和分享推到左边。
  function directChildOf(group, element) {
    let current = element;
    while (current && current.parentElement !== group) {
      current = current.parentElement;
    }

    return current && current.parentElement === group ? current : null;
  }

  // 预览窗口：直接开一个窄窗口加载 X 自己的详情页。窗口不是 iframe，不受
  // x-frame-options: DENY 限制；回复、点赞、展开楼层全由 X 原生渲染。
  // 窗口名与 requestThreadFromWindow 的 POPUP_NAME 刻意不同，否则那个回传
  // 采集器会在窗口里触发并把它自动关掉。
  const THREAD_VIEW_NAME = 'xcp-thread-view';
  const THREAD_VIEW_WIDTH = 560;
  const THREAD_VIEW_HEIGHT = 760;

  function openThreadWindow(source) {
    if (!source || !source.id || !source.screenName) {
      return false;
    }

    const url = `https://x.com/${source.screenName}/status/${source.id}`;
    const screen = PAGE.screen || {};
    const availWidth = Number(screen.availWidth || screen.width) || THREAD_VIEW_WIDTH + 32;
    const availHeight = Number(screen.availHeight || screen.height) || THREAD_VIEW_HEIGHT + 32;
    // 多屏时 availLeft / availTop 是当前窗口所在那块屏的原点，Chrome/Edge 都给
    const availLeft = Number.isFinite(screen.availLeft) ? screen.availLeft : 0;
    const availTop = Number.isFinite(screen.availTop) ? screen.availTop : 0;

    // 贴屏幕右缘，右边留 16px 间隙，垂直居中；屏幕不够高时先压高度，留上下边距。
    const height = Math.max(480, Math.min(THREAD_VIEW_HEIGHT, availHeight - 80));
    const left = Math.max(availLeft, Math.round(availLeft + availWidth - THREAD_VIEW_WIDTH - 16));
    const top = Math.max(availTop, Math.round(availTop + (availHeight - height) / 2));
    const features = `width=${THREAD_VIEW_WIDTH},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;

    let popup = null;
    try {
      popup = PAGE.open(url, THREAD_VIEW_NAME, features);
    } catch (_) {
      popup = null;
    }

    if (!popup) {
      // 弹窗被拦时退回新标签页，至少还能看
      PAGE.open(url, '_blank', 'noopener');
      return false;
    }

    try {
      popup.focus();
    } catch (_) {
      /* 有些环境不让 focus，不影响加载 */
    }

    return true;
  }

  const pending = new Set();
  let flushScheduled = false;

  function flush() {
    flushScheduled = false;

    for (const article of pending) {
      pending.delete(article);
      attachButton(article);
    }
  }

  function queueArticle(article) {
    if (!article || !article.isConnected) {
      return false;
    }

    pending.add(article);
    if (!flushScheduled) {
      flushScheduled = true;
      requestAnimationFrame(flush);
    }

    return true;
  }

  function attachButton(article) {
    if (!article.isConnected) {
      return;
    }

    const group = actionGroupOf(article);
    if (!group || group.querySelector(`[${BUTTON_ATTR}]`)) {
      return;
    }

    const host = document.createElement('div');
    host.className = 'xcp-action';
    host.setAttribute(HOST_ATTR, '1');

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'xcp-action-button';
    button.setAttribute(BUTTON_ATTR, '1');
    button.setAttribute('aria-label', '预览评论');
    button.title = '预览评论';
    button.innerHTML = ICON;

    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();

      const source = describeArticle(article);
      if (!source) {
        return;
      }

      openThreadWindow(source);
    });

    host.append(button);

    // 优先落在「浏览量」那格之后（截图里红框的位置）；没有浏览量链接时退回书签/分享之前。
    const analyticsLink = group.querySelector('a[href*="/analytics"]');
    const analyticsCell = analyticsLink ? directChildOf(group, analyticsLink) : null;

    if (analyticsCell) {
      group.insertBefore(host, analyticsCell.nextElementSibling);
      return;
    }

    const bookmark = directChildOf(
      group,
      group.querySelector('[data-testid="bookmark"]') || group.querySelector('[data-testid="share"]'),
    );

    if (bookmark) {
      group.insertBefore(host, bookmark);
    } else {
      group.append(host);
    }
  }

  function scanFrom(rootNode) {
    if (!rootNode || rootNode.nodeType !== 1) {
      return;
    }

    if (rootNode.matches('article')) {
      queueArticle(rootNode);
      return;
    }

    const owner = rootNode.closest('article');
    if (owner) {
      queueArticle(owner);
      return;
    }

    if (rootNode.querySelector) {
      for (const article of rootNode.querySelectorAll('article')) {
        queueArticle(article);
      }
    }
  }

  function sweep() {
    if (document.visibilityState === 'hidden' || !document.body) {
      return;
    }

    for (const article of document.querySelectorAll('article')) {
      if (!article.querySelector(`[${BUTTON_ATTR}]`)) {
        queueArticle(article);
      }
    }
  }

  function startObserver() {
    const root = document.documentElement;
    if (!root || root.__xcpObserved) {
      return;
    }

    root.__xcpObserved = true;

    new MutationObserver((records) => {
      for (const record of records) {
        for (const added of record.addedNodes) {
          if (added.nodeType === 1) {
            scanFrom(added);
          }
        }
      }
    }).observe(root, { childList: true, subtree: true });

    setInterval(sweep, SWEEP_INTERVAL);
  }

  function boot() {
    // 被当作预览窗口打开时，先把回复回传，再照常初始化。
    runCollector();
    ensureStyle();
    startObserver();
    sweep();

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && session) {
          closePreview();
        }
      },
      true,
    );
  }

  PAGE.__xCommentPreview = {
    open: (tweetId) => {
      buildShell({ id: tweetId, name: '', screenName: '', text: '', avatar: '' });
      loadMore();
    },
    learned: readLearn,
    clearCache: () => {
      clearLearn();
      return '已清除接口缓存，打开任意推文详情页即可重新学习。';
    },
    debug: () => ({
      url: location.href,
      learned: readLearn(),
      queryIdInUse: (readLearn() || {}).queryId || FALLBACK_QUERY_ID,
      buttons: document.querySelectorAll(`[${BUTTON_ATTR}]`).length,
      tweets: document.querySelectorAll('article').length,
      open: Boolean(session),
      lastTrace,
    }),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
