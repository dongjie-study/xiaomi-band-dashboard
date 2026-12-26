/* ============================================================
   ux-polish.js —— 渐进增强脚本（只加 class，不碰任何业务 JS）
   1) 滚动显现：给卡片/表格/区块加 .ux-in
   2) 失败安全：2.5s 后强制全部可见，JS/IO 出问题也不会藏内容
   3) 尊重 prefers-reduced-motion
   ============================================================ */
(function () {
  'use strict';
  if (window.__UX_POLISH__) return;
  window.__UX_POLISH__ = true;

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) return;

  var SELECTOR = '.card, .panel, .kpi-card, .stat-card, .module-card, .room-card, .chart-box, .section, .section-card, table';

  function revealAll() {
    document.querySelectorAll(SELECTOR).forEach(function (el) {
      el.classList.add('ux-in');
    });
  }

  try {
    document.documentElement.classList.add('ux-reveal');

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('ux-in');
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: '40px 0px -8% 0px', threshold: 0 });

    function observe(element) {
      if (!element.classList.contains('ux-in')) io.observe(element);
    }
    document.querySelectorAll(SELECTOR).forEach(observe);

    // 只检查新增分支。图表提示、表格过滤和时钟更新不再反复全页扫描。
    if ('MutationObserver' in window) {
      new MutationObserver(function (changes) {
        changes.forEach(function (change) {
          change.addedNodes.forEach(function (node) {
            if (node.nodeType !== 1 || !node.isConnected) return;
            if (node.matches(SELECTOR)) observe(node);
            if (node.childElementCount) node.querySelectorAll(SELECTOR).forEach(observe);
          });
        });
      }).observe(document.body, { childList: true, subtree: true });
    } else {
      document.documentElement.classList.remove('ux-reveal');
    }

    // 不让用户等待动画才能看到离屏或特别长的表格。
    setTimeout(revealAll, 2500);
  } catch (e) {
    document.documentElement.classList.remove('ux-reveal');
    revealAll();
  }
})();
