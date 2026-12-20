/* 工作台的交互只读现有索引与最近销售记录，打开页面仍走原有导航。 */
function moduleIcon(mod) {
  const paths = {
    sales: 'M3 19h18M5 15l5-5 4 3 6-8m-5 0h5v5',
    traffic: 'M2 13h4l3-9 5 16 3-10 2 3h3',
    monthlySummary: 'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 15h3m3 0h2',
    eventSummary: 'M7 3h10v6a5 5 0 0 1-10 0zM7 6H3a6 6 0 0 0 5 6m9-6h4a6 6 0 0 1-5 6M12 14v6m-5 1h10',
    violations: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM12 8v5m0 3v.1',
    performance: 'M4 20V10h4v10m2 0V4h4v16m2 0V7h4v13M2 20h20',
    dailyShare: 'M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8Z',
    assistant: 'M3 6h18v13H3zM12 3v3m-4 5v2m8-2v2m-6 3h4',
    scripts: 'M3 4h18v13H9l-5 4v-4H3zM7 9h10M7 13h6',
    exam: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM8 14l3 3 5-6',
    gsv: 'M5 2h14v20H5zM8 6h8M8 10h1m3 0h1m3 0h.1M8 14h1m3 0h1m3 0v4m-8 0h1m3 0h1',
    qianchuan: 'M3 10h4l12-6v16L7 14H3zM7 10v4l2 6h3l-1-4M22 10v4'
  };
  if (!paths[mod.id]) return mod.icon;
  return '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[mod.id] + '"/></svg>';
}

const drawer = document.getElementById('navToggle');
const menuButton = document.querySelector('.nav-fab');
const mobileLayout = matchMedia('(max-width: 700px)');
function syncDrawer() {
  const open = drawer.checked && mobileLayout.matches;
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
  document.querySelector('.sidebar').inert = mobileLayout.matches && !open;
  document.querySelector('.main').inert = open;
}
function closeDrawer() {
  if (!drawer.checked) return;
  drawer.checked = false;
  syncDrawer();
  menuButton.focus({preventScroll:true});
}
menuButton.onclick = () => {
  drawer.checked = !drawer.checked;
  syncDrawer();
};
drawer.onchange = syncDrawer;
mobileLayout.addEventListener('change', closeDrawer);
mobileLayout.addEventListener('change', syncDrawer);
syncDrawer();

const nav = document.getElementById('sidebarNav');
// 月份与日期会在首次渲染后动态插入。
new MutationObserver(records => {
  for (const change of records) {
    if (change.type === 'attributes') {
      const item = change.target;
      if (item.querySelector('.sub-arrow')) item.setAttribute('aria-expanded', item.classList.contains('expanded'));
    } else {
      change.target.querySelectorAll('a[onclick]:not([tabindex])').forEach(a => {
        a.tabIndex = 0;
        a.setAttribute('role', 'button');
        if (a.querySelector('.sub-arrow')) a.setAttribute('aria-expanded', 'false');
      });
    }
  }
}).observe(nav, {subtree:true, childList:true, attributes:true, attributeFilter:['class']});

document.addEventListener('keydown', e => {
  if (e.isComposing || e.defaultPrevented) return;
  if (e.key === 'Escape') closeDrawer();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"]')) {
    e.preventDefault();
    e.target.click();
  }
});

function initOverview(config) {
  const search = document.getElementById('moduleSearch');
  const filters = document.getElementById('moduleFilters');
  const cards = Array.from(document.querySelectorAll('#moduleGrid .module-card'));
  const message = document.getElementById('moduleMessage');
  let section = '';
  function filter() {
    const query = search.value.trim().toLowerCase();
    cards.forEach(card => {
      card.hidden = !!((section && card.dataset.section !== section) ||
        !card.textContent.toLowerCase().includes(query));
    });
    message.hidden = cards.some(card => !card.hidden);
    message.textContent = '没有匹配的模块，请更换关键词或分类。';
  }
  config.sections.forEach(group => {
    group.modules.forEach(mod => {
      const card = cards.find(el => el.dataset.module === mod.id);
      card.dataset.section = group.name;
      card.setAttribute('aria-label', mod.title + (mod.external ? '（在新标签页打开）' : ''));
      card.title = mod.description;
    });
  });
  ['', ...config.sections.map(s => s.name)].forEach(name => {
    const button = document.createElement('button');
    button.textContent = name || '全部';
    button.setAttribute('aria-pressed', String(!name));
    button.onclick = () => {
      section = name;
      for (const item of filters.children) item.setAttribute('aria-pressed', item === button);
      filter();
    };
    filters.append(button);
  });
  search.oninput = filter;
  search.onkeydown = e => {
    if (!e.isComposing && e.key === 'Enter') cards.find(card => !card.hidden)?.click();
  };
  const stats = window.__STATS__;
  if (!stats?.date) return;
  document.getElementById('overviewDate').textContent = stats.date;
  const latest = document.getElementById('latestSales');
  latest.hidden = false;
  latest.onclick = () => openSalesDate(stats.date);
  const strip = document.querySelector('.sales-strip');
  strip.hidden = false;
  strip.setAttribute('aria-busy', 'true');
  document.getElementById('stripValue').textContent = '加载中…';
  loadSalesStrip(stats).finally(() => {
    strip.removeAttribute('aria-busy');
    strip.hidden = !document.getElementById('stripBars').childElementCount;
  });
}

async function loadSalesStrip(stats) {
  const strip = document.querySelector('.sales-strip');
  const bars = document.getElementById('stripBars');
  const value = document.getElementById('stripValue');
  let days, recent;
  try {
    const response = await fetch('sales_analysis/history_recent.json');
    if (!response.ok) return;
    recent = await response.json();
    days = recent.slice(-14);
    // 网络慢时可能拿到不同版本的缓存，避免展示与概览冲突的日期。
    if (!days.length || days.at(-1).date !== stats.date ||
        days.some(d => !stats.dates.includes(d.date) ||
          !Number.isFinite(d.total_orders) || !Number.isFinite(d.total_revenue))) return;
  } catch { return; }

  document.getElementById('stripHeading').textContent = '近 ' + days.length + ' 天走势';
  function draw(field) {
    const max = Math.max(1, ...days.map(d => d[field]));
    bars.replaceChildren();
    const format = d => d.date.slice(5).replace('-', '/') + '  ' +
      (field === 'total_orders' ? d.total_orders.toLocaleString('zh-CN') + ' 单'
        : '¥' + d.total_revenue.toLocaleString('zh-CN', {minimumFractionDigits:2,maximumFractionDigits:2}));
    function highlight(button) {
      bars.querySelector('.current')?.classList.remove('current');
      button.classList.add('current');
      value.textContent = button.dataset.label;
    }
    days.forEach(d => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.date = d.date;
      button.dataset.label = format(d);
      button.setAttribute('aria-label', format(d) + '，查看销售明细');
      const bar = document.createElement('i');
      bar.style.height = (100 * d[field] / max) + '%';
      const label = document.createElement('span');
      label.textContent = d.date.slice(5).replace('-', '/');
      button.append(bar, label);
      button.onmouseenter = button.onfocus = () => highlight(button);
      button.onclick = () => openSalesDate(d.date);
      bars.append(button);
    });
    bars.onmouseleave = () => highlight(bars.querySelector(':focus') || bars.lastElementChild);
    bars.onfocusout = e => {
      if (!bars.contains(e.relatedTarget)) highlight(bars.lastElementChild);
    };
    highlight(bars.lastElementChild);
  }
  const metrics = strip.querySelectorAll('[data-field]');
  metrics.forEach(button => {
    button.onclick = () => {
      metrics.forEach(el => el.setAttribute('aria-pressed', el === button));
      draw(button.dataset.field);
    };
  });
  draw('total_orders');
  window.salesSnapshot = recent;
  window.dispatchEvent(new Event('sales-snapshot'));
}
