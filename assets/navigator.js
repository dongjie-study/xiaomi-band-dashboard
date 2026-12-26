// 模块与报表目录使用同一个对话框，点击模块仍走现有入口。
(() => {
  const get = id => document.getElementById(id);
  const modal = get('quickDialog');
  const query = get('navQuery');
  const results = get('navResults');
  const frame = get('iframePanel');
  const wide = get('wideMode');
  const sections = get('jumpSections');
  let items = [];

  wide.onclick = () => {
    const active = document.body.classList.toggle('wide');
    wide.setAttribute('aria-pressed',active);
    wide.title = active ? '展开侧栏' : '收起侧栏';
    wide.setAttribute('aria-label',wide.title);
  };

  function modulesList() {
    return [...document.querySelectorAll('#moduleGrid .module-card')].map(card => ({
      title: card.querySelector('h3').textContent,
      tag: card.dataset.section,
      match: card.textContent,
      icon: card.querySelector('.mod-icon svg'),
      action: () => card.click()
    }));
  }

  // 每次打开时重新读取当前可见的标题，跳过已折叠的内容及控件值。
  function contents() {
    const doc = frame.contentDocument;
    if (!doc?.body || doc.URL === 'about:blank') return [];
    const entries = [];
    const selector = 'h2:not(.tf-headline), .tf-card > h3, .panel-header, .chart-panel > h3, .section-title, .card > h3, .card-title';
    for (const heading of doc.querySelectorAll(selector)) {
      if (!heading.getClientRects().length) continue;
      const copy = heading.cloneNode(true);
      copy.querySelectorAll('select,button,input,.tf-sub,.save-hint,.dot,svg').forEach(node => node.remove());
      const title = copy.textContent.replace(/\s+/g,' ').trim();
      if (!title) continue;
      entries.push({title,action() {
        const top = doc.querySelector('.content-topbar,.navbar');
        const offset = top && ['sticky','fixed'].includes(doc.defaultView.getComputedStyle(top).position)
          ? top.getBoundingClientRect().height : 0;
        heading.style.scrollMarginTop = (offset + 18) + 'px';
        heading.scrollIntoView({block:'start',behavior:'instant'});
        if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
        heading.focus({preventScroll:true});
      }});
    }
    if (entries.length) entries.unshift({title:'返回报表顶部',action:() => doc.defaultView.scrollTo({top:0,behavior:'instant'})});
    return entries;
  }

  function render() {
    const q = query.value.trim().toLowerCase();
    results.replaceChildren();
    for (const item of items) {
      if (!((item.match || item.title) + (item.tag || '')).toLowerCase().includes(q)) continue;
      const row = document.createElement('button');
      row.type = 'button';
      if (item.icon) row.append(item.icon.cloneNode(true));
      row.append(item.title);
      if (item.tag) {
        const label = document.createElement('small');
        label.textContent = item.tag;
        row.append(label);
      }
      row.onclick = () => { modal.close(); item.action(); };
      results.append(row);
    }
    if (!results.childElementCount) results.textContent = q ? '没有匹配结果，请更换关键词。' : '内容还在加载，请稍后再试。';
    results.scrollTop = 0;
  }

  function open(sectionMode) {
    items = sectionMode ? contents() : modulesList();
    get('navTitle').textContent = sectionMode ? '本页目录' : '查找模块';
    query.value = '';
    query.placeholder = sectionMode ? '搜索报表章节' : '输入模块名称或关键词';
    render();
    modal.showModal();
  }
  get('quickOpen').onclick = () => open(false);
  sections.onclick = () => open(true);
  query.oninput = render;
  get('closeNavigator').onclick = () => modal.close();
  modal.onclick = e => {
    if (e.target !== modal) return;
    const box = modal.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) modal.close();
  };
  modal.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && e.target === query) {
      e.preventDefault();
      results.querySelector('button')?.click();
    }
    if (['ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const nodes = [query,...results.children];
      const index = nodes.indexOf(e.target);
      nodes[(index + (e.key === 'ArrowUp' ? -1 : 1) + nodes.length) % nodes.length].focus();
    }
  };
  function shortcut(e) {
    if (!e.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !e.altKey) {
      if (document.querySelector('.pw-overlay') || document.querySelector('.main').inert) return;
      e.preventDefault();
      if (modal.open) modal.close();
      else open(false);
    }
  }
  document.addEventListener('keydown',shortcut);
  frame.addEventListener('load',() => {
    const doc = frame.contentDocument;
    if (!doc || doc.URL==='about:blank') return;
    doc.addEventListener('keydown',shortcut);
    // 月报和部分图表会在异步加载后才有可见标题。
    sections.hidden = !doc.querySelector('h2:not(.tf-headline),.tf-card > h3,.panel-header,.section-title,.card > h3,.card-title');
  });
})();
