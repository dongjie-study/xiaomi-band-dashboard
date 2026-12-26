(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const number = n => n == null ? '暂无数据' : n.toLocaleString('zh-CN', {maximumFractionDigits:2});
  const money = n => n == null ? '暂无数据' : '¥' + number(n);
  const pct = n => n == null ? '—' : n.toFixed(2) + '%';
  const signed = n => (n > 0 ? '+' : '') + number(n);
  const growth = (a,b) => a == null || !b ? null : 100 * (a/b - 1);
  const change = n => n == null ? '无可比数据' : signed(n) + '%';
  const previous = date => new Date(Date.parse(date)-86400000).toISOString().slice(0,10);
  const sum = (rows,fn) => rows.reduce((total,r) => total + fn(r),0);
  const text = (tag,value) => {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  };
  function action(label,fn) {
    const btn = text('button',label);
    btn.type = 'button';
    btn.onclick = fn;
    return btn;
  }
  async function json(path) {
    const res = await fetch(path);
    if (!res.ok) throw Error(path);
    return res.json();
  }

  // 个人偏好只存在当前浏览器，不覆盖业务数据或团队的默认布局。
  const key = 'mi_workbench_prefs_v1';
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  const save = () => { try {localStorage.setItem(key,JSON.stringify(prefs));} catch {} };
  function personalize() {
    const grid = el('moduleGrid');
    const cards = Array.from(grid.querySelectorAll('.module-card'));
    const byId = new Map(cards.map(c=>[c.dataset.module,c]));
    function valid(values) {
      return Array.isArray(values) ? [...new Set(values)].filter(id=>byId.has(id)) : [];
    }
    prefs.favorites = valid(prefs.favorites);
    prefs.recent = valid(prefs.recent);
    const controls = el('shortcuts');
    const edit = action('管理收藏',()=>{ editor.hidden = !editor.hidden; edit.setAttribute('aria-expanded',!editor.hidden); });
    const editor = document.createElement('div');
    editor.className = 'pin-editor';
    editor.hidden = true;
    const links = document.createElement('div');
    links.className = 'pin-links';
    controls.append(edit,links,editor);
    function redraw() {
      links.replaceChildren();
      editor.replaceChildren();
      for (const [title,ids] of [['收藏',prefs.favorites],['最近',prefs.recent.filter(id=>!prefs.favorites.includes(id)).slice(0,3)]]) {
        if (!ids.length) continue;
        links.append(text('span',title));
        for (const id of ids) {
          const card = byId.get(id);
          links.append(action(card.querySelector('h3').textContent,()=>card.click()));
        }
      }
      editor.append(text('p','点击模块收藏或取消，使用箭头调整收藏顺序。仅在本浏览器保存。'));
      for (const id of [...new Set([...prefs.favorites,...byId.keys()])]) {
        const index = prefs.favorites.indexOf(id);
        const title = byId.get(id).querySelector('h3').textContent;
        const group = document.createElement('span');
        const pin = action((index<0?'☆ ':'★ ')+title,()=>{
          if (index<0) prefs.favorites.push(id);
          else prefs.favorites.splice(index,1);
          save(); redraw();
        });
        pin.setAttribute('aria-pressed',index>=0);
        group.append(pin);
        if(index>=0) for(const delta of [-1,1]) {
          const pos = index+delta;
          const move = action(delta<0?'←':'→',()=>{
            prefs.favorites.splice(index,1);
            prefs.favorites.splice(pos,0,id);
            save(); redraw();
          });
          move.disabled = pos<0 || pos>=prefs.favorites.length;
          move.setAttribute('aria-label',(delta<0?'前移':'后移')+title);
          group.append(move);
        }
        editor.append(group);
      }
    }
    document.addEventListener('click',e=>{
      const item=e.target.closest('[data-module], [data-date]');
      if(!item || item.classList.contains('month-item') || item.querySelector('.sub-arrow')) return;
      if(item.closest('#stripBars') && el('pickDates').getAttribute('aria-pressed')==='true') return;
      const id=item.dataset.parent || item.dataset.module || item.closest('.sub-menu[id^="subMenu_"]')?.id.slice(8)
        || (item.closest('#stripBars')?'sales':null);
      if (!byId.has(id)) return;
      prefs.recent=[id,...prefs.recent.filter(x=>x!==id)].slice(0,6);
      save(); redraw();
    },true);
    redraw();
  }
  if (el('moduleGrid').childElementCount) personalize();
  else {
    const observer=new MutationObserver(()=>{observer.disconnect();personalize();});
    observer.observe(el('moduleGrid'),{childList:true});
  }

  const teams=['我司','良米'];
  const scope=window.SalesComparison;
  const rule='我司与良米对比及占比均剔除两间智能设备直播间，全店保留原报表合计。';
  function separateTable(periods) {
    const rows=[['我司单列直播间','时段','有记录天数','订单','销售额（元）']];
    for(const name of scope.names) {
      for(const [label,days] of periods) {
        const data=scope.separate(days,name);
        rows.push([name,label,(data?.days || 0)+' / '+days.length,data?.orders ?? '无记录',data?.revenue ?? '无记录']);
      }
    }
    return rows;
  }
  function summary(rows) {
    const orders=sum(rows,r=>r.total_orders);
    const result = {orders, revenue:sum(rows,r=>Math.round(r.total_revenue*100))/100};
    const eligible=rows.map(scope.summary);
    const denominator=sum(eligible,r=>r.orders);
    for (const team of teams) {
      const n=sum(eligible,r=>r.teams[team]?.orders || 0);
      result[team]={orders:n, revenue:sum(eligible,r=>Math.round((r.teams[team]?.revenue || 0)*100))/100,
        share:denominator?100*n/denominator:null};
    }
    return result;
  }
  function table(rows) {
    const wrap=document.createElement('div');
    wrap.className='report-table';
    const t=document.createElement('table');
    rows.forEach((row,i)=>{
      const tr=t.insertRow();
      for(const v of row) tr.append(text(i?'td':'th',typeof v==='number'?number(v):v));
    });
    wrap.append(t);
    return wrap;
  }

  function init() {
    const recent=window.salesSnapshot;
    const today=recent.at(-1);
    const prev=recent.find(d=>d.date===previous(today.date));
    const now=summary([today]), before=prev && summary([prev]);
    const company=now['我司'], old=before?.['我司'];
    const diff=old?.share!=null && company.share!=null ? company.share-old.share:null;
    const gap=company.orders-now['良米'].orders;
    const kpis=[
      ['我司订单',number(company.orders)+' 单',change(growth(company.orders,old?.orders))],
      ['我司销售额',money(company.revenue),change(growth(company.revenue,old?.revenue))],
      ['我司订单占比',pct(company.share),diff==null?'无可比数据':signed(diff)+' 个百分点'],
      ['良米订单',number(now['良米'].orders)+' 单',change(growth(now['良米'].orders,before?.['良米'].orders))]
    ];
    for (const [name,value,delta] of kpis) {
      const block=document.createElement('div');
      block.append(text('span',name),text('strong',value),text('small','较前日 '+delta));
      if (delta.startsWith('+')) block.className='gain';
      if (delta.startsWith('-')) block.className='loss';
      el('opsKpi').append(block);
    }
    const combined=company.orders+now['良米'].orders;
    el('scoreBar').hidden=!combined;
    if(combined) el('scoreBar').firstElementChild.style.width=company.orders/combined*100+'%';
    el('orderGap').textContent=gap===0?'订单持平':(gap>0?'我司领先 ':'我司落后 ')+number(Math.abs(gap))+' 单';
    document.querySelector('.scoreboard').hidden=false;
    const separateToday=separateTable([[today.date,[today]]]);
    // 当日单列按直播间独立展示，保留日期与记录天数，点名称可联查。
    for(const [name,date,days,orders,revenue] of separateToday.slice(1)) {
      const row=document.createElement('div');
      const jump=action(name,()=>openRoom(date,name));
      jump.title='联查 '+date+' · 有记录天数 '+days;
      row.append(jump,text('span',typeof orders==='number'?number(orders)+' 单':orders),
        text('strong',typeof revenue==='number'?money(revenue):'—'));
      el('separateToday').append(row);
    }
    el('separateToday').open=scope.names.some(name=>scope.room(today,name));
    const notes=[gap===0?'我司与良米订单持平。':'我司比良米'+(gap>0?'多 ':'少 ')+number(Math.abs(gap))+' 单。'];
    if (diff!=null && diff<0 && old.orders<company.orders) notes.push('我司订单增长，但增速低于参与对比的渠道整体。');
    const drops=Object.entries(today.rooms).filter(([name,r])=>!scope.isSeparate(name) && r.type==='我司' && prev?.rooms[name]?.type==='我司')
      .map(([name,r])=>[name,growth(r.orders,prev.rooms[name].orders)])
      .filter(([,rate])=>rate!=null && rate<=-20).sort((a,b)=>a[1]-b[1]);
    el('brief').textContent=notes.join(' ');
    if(drops.length) {
      const alerts=text('div','我司订单降幅达 20% 的渠道');
      el('brief').append(alerts);
      for(const [name,rate] of drops) {
        const button = action(name+' '+change(rate),()=>{
          openRoom(today.date,name);
        });
        button.title='联查当天的订单、流量和主播业绩';
        alerts.append(' ',button);
      }
    }
    el('ops').hidden=false;
    const sources=el('freshness');
    const salesInfo=text('button','销售'), trafficInfo=text('button','流量加载中'), anchorInfo=text('button','业绩加载中');
    trafficInfo.disabled=anchorInfo.disabled=true;
    sources.append(salesInfo,trafficInfo,anchorInfo);
    let traffic=[], anchor=null;
    const dates=window.__STATS__.dates;
    const inputs=[...el('periods').querySelectorAll('input')];
    for(const input of [...inputs,el('roomDay')]) { input.min=dates[0]; input.max=today.date; }
    el('roomDay').value=today.date;
    const defaultDates=[today.date,today.date,prev?.date || today.date,prev?.date || today.date];
    inputs.forEach((input,i)=>input.value=defaultDates[i]);
    let history=recent, full;
    async function ensureHistory(start) {
      if(start>=history[0].date) return;
      try {
        full ||= json('sales_analysis/history.json');
        const rows=await full;
        if(rows.at(-1)?.date!==today.date) throw Error('日期不一致');
        history=rows;
      } catch(e) { full=null; throw e; }
    }

    let comparison=null, periodToken=0;
    const periodResult=el('periodResult');
    function period(a,b) {
      const rows=history.filter(d=>d.date>=a && d.date<=b);
      if(!a || !b || b<a || rows.length!==(Date.parse(b)-Date.parse(a))/86400000+1) throw Error('请选择起止正确、记录完整的日期区间。');
      return {rows,...summary(rows)};
    }
    function compare() {
      const values=inputs.map(i=>i.value);
      const a=period(...values.slice(0,2)), b=period(...values.slice(2));
      const teamsTable=[['团队','本期订单','对比期订单','订单变化','本期销售额（元）','对比期销售额（元）','本期订单占比','对比期占比']];
      for(const team of ['全店',...teams]) {
        const x=team==='全店'?a:a[team], y=team==='全店'?b:b[team];
        teamsTable.push([team,x.orders,y.orders,change(growth(x.orders,y.orders)),x.revenue,y.revenue,
          team==='全店'?'—':pct(x.share),team==='全店'?'—':pct(y.share)]);
      }
      function byProduct(days) {
        const products=new Map();
        for(const day of days) for(const [name,room] of Object.entries(day.rooms)) {
          if(scope.isSeparate(name) || !teams.includes(room.type)) continue;
          for(const [label,item] of Object.entries(room.products || {})) {
            if (!products.has(label)) products.set(label,{'我司':0,'良米':0});
            products.get(label)[room.type]+=item.orders;
          }
        }
        return products;
      }
      const one=byProduct(a.rows), two=byProduct(b.rows);
      const items=[...new Set([...one.keys(),...two.keys()])].map(name=>{
        const x=one.get(name), y=two.get(name);
        return [name,x?.['我司']||0,x?.['良米']||0,(x?.['我司']||0)-(x?.['良米']||0),y?.['我司']||0,y?.['良米']||0];
      }).sort((a,b)=>b[1]+b[2]-a[1]-a[2]);
      const productTable=[['商品','我司订单','良米订单','我司领先单数','对比期我司','对比期良米'],...items];
      const caption='本期 '+values[0]+' 至 '+values[1]+'（'+a.rows.length+' 天），对比期 '+values[2]+' 至 '+values[3]+'（'+b.rows.length+' 天）。按区间合计，含商品卡。'+rule;
      const separate=separateTable([['本期',a.rows],['对比期',b.rows]]);
      comparison={caption,teamsTable,productTable,separate};
      const tools=text('div','');
      tools.className='product-tools';
      const search=document.createElement('input');
      search.type='search';
      search.placeholder='搜索商品或型号';
      search.setAttribute('aria-label','搜索对比商品');
      const sort=document.createElement('select');
      sort.setAttribute('aria-label','商品排序');
      for (const [label,key] of [['两家合计最多','total'],['我司领先最多','lead'],['我司落后最多','behind'],['我司增量最多','up'],['我司减量最多','down']]) {
        sort.add(new Option(label,key));
      }
      const count=text('span','');
      count.setAttribute('role','status');
      tools.append(search,sort,count);
      const products=text('div','');
      const detail=text('div','');
      detail.className='product-detail';
      detail.hidden=true;
      let selected;
      function drill(name,button) {
        const active=products.querySelector('[aria-expanded=true]');
        if(active) active.setAttribute('aria-expanded',false);
        if(selected===name) {selected=null;detail.hidden=true;return;}
        selected=name;
        button.setAttribute('aria-expanded',true);
        const rooms=new Map();
        for(const [i,period] of [a,b].entries()) for(const day of period.rows) {
          for(const [room,record] of Object.entries(day.rooms)) {
            const orders=record.products?.[name]?.orders;
            if(!orders || scope.isSeparate(room) || !teams.includes(record.type)) continue;
            const id=record.type+'|'+room;
            if(!rooms.has(id)) rooms.set(id,{team:record.type,room,counts:[0,0],date:day.date});
            const row=rooms.get(id);
            row.counts[i]+=orders;
            if((i===0 || !row.counts[0]) && day.date>row.date) row.date=day.date;
          }
        }
        const breakdown=[['渠道','团队','本期订单','对比期订单','增减单数','最近出单日']];
        const ordered=[...rooms.values()].sort((x,y)=>y.counts[0]-x.counts[0] || y.counts[1]-x.counts[1]);
        for(const {room,team,counts,date} of ordered) {
          breakdown.push([room,team,...counts,signed(counts[0]-counts[1]),date]);
        }
        const grid=table(breakdown);
        ordered.forEach(({room,date},i)=>{
          const link=action(date+' →',()=>openRoom(date,room,true));
          link.title='联查该渠道本期最近出单日，本期无订单时查看对比期';
          const cells=grid.querySelector('table').rows[i+1].cells;
          for(const j of [2,3,4]) cells[j].dataset.label=breakdown[0][j];
          cells[5].replaceChildren(link);
        });
        const back=action('收起明细',()=>{drill(name,button);button.focus();});
        detail.replaceChildren(text('h3',name+' · 渠道贡献'),back,
          text('p','日期为本期最近出单日，本期无单时显示对比期最近出单日。'),grid);
        detail.hidden=false;
        detail.scrollIntoView({block:'nearest'});
      }
      function listProducts() {
        selected=null;
        detail.hidden=true;
        const q=search.value.trim().toLowerCase();
        const filtered=items.filter(row=>row[0].toLowerCase().includes(q));
        const score=row=>({total:row[1]+row[2],lead:row[3],behind:-row[3],up:row[1]-row[4],down:row[4]-row[1]})[sort.value];
        filtered.sort((x,y)=>score(y)-score(x));
        count.textContent=filtered.length+' 款';
        if(!filtered.length){products.textContent='没有匹配的商品，请更换关键词。';return;}
        const grid=table([productTable[0],...filtered]);
        const rows=grid.querySelector('table').rows;
        filtered.forEach(([name],i)=>{
          const link=action(name+' ›',()=>drill(name,link));
          link.setAttribute('aria-expanded','false');
          rows[i+1].cells[0].replaceChildren(link);
        });
        products.replaceChildren(grid);
      }
      search.oninput=sort.onchange=listProducts;
      listProducts();
      periodResult.replaceChildren(text('p',caption),table(teamsTable),
        text('h3','我司单列 · 不参与良米对比'),table(separate),text('h3','商品订单对比'),tools,
        text('p','点商品看渠道贡献，点出单日期联查。Excel 包含两期全部商品。'),products,detail);
    }
    async function runComparison() {
      el('opsStatus').textContent='';
      const token=++periodToken;
      periodResult.textContent='正在读取历史数据…';
      comparison=null;
      try {
        await ensureHistory([inputs[0].value,inputs[2].value].sort()[0]);
        if(token===periodToken) compare();
      } catch(e) {
        if(token===periodToken) periodResult.textContent='请检查起止日期与数据覆盖范围，确保区间内每天都有销售记录。';
      }
    }
    el('periods').oninput=()=>{periodToken++;comparison=null;periodResult.textContent='选择日期后点击对比。';};
    el('periods').onsubmit=e=>{e.preventDefault();runComparison();};

    function setPeriods(values) {
      comparison=null;
      inputs.forEach((input,i)=>input.value=values[i]);
      if(el('compare').hidden) document.querySelector('[data-panel=compare]').click();
      else runComparison();
    }
    const offset = n => new Date(Date.parse(today.date)-n*86400000).toISOString().slice(0,10);
    for (const button of document.querySelectorAll('.range-tools [data-days]')) {
      const n=Number(button.dataset.days);
      button.disabled=offset(2*n-1)<dates[0];
      button.onclick=()=>setPeriods([offset(n-1),today.date,offset(2*n-1),offset(n)]);
    }
    el('swapDates').onclick=()=>setPeriods([2,3,0,1].map(i=>inputs[i].value));
    document.querySelector('.sales-strip').addEventListener('compare-days', e=>{
      const [a,b]=e.detail;
      setPeriods([a,a,b,b]);
      el('compare').scrollIntoView({block:'start'});
    });
    const picker=el('roomPick'), day=el('roomDay'), result=el('roomResult');
    let roomToken=0, roomSheet=null, availableDates=[...dates];
    const shifts=(date,name)=>(anchor?.records[date]||[]).filter(r=>anchor.room_names[r.roomId]===name);
    function roomGsv(date,name) {
      const rows=shifts(date,name);
      return rows.length?sum(rows,r=>Math.round(r.sales*100))/100:null;
    }
    const returnButton=el('backToProduct');
    returnButton.onclick=()=>{
      document.querySelector('[data-panel=compare]').click();
      const detail=periodResult.querySelector('.product-detail');
      detail?.scrollIntoView({block:'nearest'});
      detail?.querySelector('button')?.focus({preventScroll:true});
    };
    function openRoom(date,name,fromProduct=false) {
      if(name) returnButton.hidden=!fromProduct;
      day.value=date;
      if(name) picker.replaceChildren(new Option(name,name));
      if(el('rooms').hidden) document.querySelector('[data-panel=rooms]').click();
      else lookup();
      el('rooms').scrollIntoView({block:'center'});
    }
    function jump(id,name,date) {
      const info=modules[id];
      if(info) doOpenModule(id,{title:info.title+' · '+name+' · '+date,
        url:info.url+'?room='+encodeURIComponent(name)+'#'+date});
    }
    function updateDateButtons() {
      const before=availableDates.filter(d=>d<day.value).at(-1);
      const after=availableDates.find(d=>d>day.value);
      for(const [id,date] of [['roomPrev',before],['roomNext',after]]) {
        el(id).disabled=!date;
        el(id).title=date||'没有更多日期';
        el(id).onclick=()=>openRoom(date);
      }
    }
    async function lookup() {
      const token=++roomToken, date=day.value;
      el('opsStatus').textContent='';
      roomSheet=null;
      result.textContent='正在联查…';
      el('shifts').hidden=true;
      el('shiftTable').replaceChildren();
      updateDateButtons();
      try {
        if(!date || !availableDates.includes(date)) {result.textContent='这一天暂无记录，请更换日期。';return;}
        let salesError=false;
        if(dates.includes(date)) {
          try {await ensureHistory(date);} catch {salesError=true;}
        }
        if(token!==roomToken) return;
        const sales=history.find(d=>d.date===date);
        const entry=traffic.find(d=>d.date===date);
        const names=[...new Set([...Object.keys(sales?.rooms||{}),...Object.keys(sales?.separate_rooms||{}),...entry?.rooms||[],
          ...(anchor?.records[date]||[]).map(r=>anchor.room_names[r.roomId]).filter(Boolean)])];
        // 切日期时保留所选直播间；当天缺报不自动跳到另一间。
        const last=picker.value;
        if(last && !names.includes(last)) names.unshift(last);
        picker.replaceChildren(...names.map(name=>new Option(name,name)));
        picker.value=last || names.find(n=>sales?.rooms[n]?.type==='我司') || names[0] || '';
        const name=picker.value, room=scope.room(sales,name);
        let report=null, trafficError=false;
        if(entry?.rooms.includes(name)) {
          const path='traffic_analysis/reports/'+date.slice(0,4)+'/'+date+'/'+encodeURIComponent(name)+'.json';
          try { report=await json(path); } catch { trafficError=true; }
        }
        if(token!==roomToken) return;
        const metrics=report?.totals, gsv=roomGsv(date,name);
        const display=[
          ['订单',room?number(room.orders)+' 单 · '+money(room.revenue):salesError?'销售加载失败':'暂无销售记录','sales',sales?.rooms[name]],
          ['流量',metrics?'观看 '+number(metrics.views)+' 次 · 支付 '+money(metrics.paid_amount):
            trafficError?'流量加载失败':trafficInfo.disabled?trafficInfo.textContent:'暂无流量记录','traffic',metrics],
          ['主播业绩',gsv==null?(anchor?'暂无业绩记录':anchorInfo.textContent):'GSV '+money(gsv)+'（未扣退款）','performance',gsv!=null]
        ];
        if(name) roomSheet=[['日期','直播间','数据来源','原口径指标'],...display.map(([label,v])=>[date,name,label,v])];
        result.replaceChildren();
        for(const [label,v,id,available] of display) {
          const line=document.createElement('div');
          line.append(text('b',label),text('span',v));
          if(available) line.append(action(id==='performance'?'打开业绩总览':'查看明细',()=>{
            if(id==='performance') openModule(document.querySelector('#moduleGrid .performance'));
            else jump(id,name,date);
          }));
          result.append(line);
        }
        const rows=shifts(date,name);
        if(rows.length) {
          el('shifts').hidden=false;
          el('shifts').querySelector('summary').textContent='查看当天主播场次（'+rows.length+' 条）';
          el('shiftTable').append(table([['场次','主播','GSV（元，未扣退款）'],
            ...rows.map(r=>[r.shift,r.anchor,money(r.sales)])]));
        }
      } catch { if(token===roomToken) result.textContent='联查数据暂时不可用，请稍后重试。'; }
    }
    day.onchange=picker.onchange=lookup;
    el('commonDay').onclick=()=>{
      const name=picker.value;
      const latest=traffic.filter(d=>dates.includes(d.date) && d.rooms.includes(name) && roomGsv(d.date,name)!=null)
        .map(d=>d.date).sort().reverse();
      if(!latest.length) {el('opsStatus').textContent='当前直播间暂无三项数据齐全的日期。';return;}
      const request=roomToken;
      ensureHistory(latest.at(-1)).then(()=>{
        if(request!==roomToken) return;
        const date=latest.find(v=>scope.room(history.find(d=>d.date===v),name));
        if(date){day.value=date;lookup();}
        else el('opsStatus').textContent='当前直播间暂无三项数据齐全的日期。';
      }).catch(()=>el('opsStatus').textContent='暂时无法加载销售历史。');
    };

    const panels=Array.from(document.querySelectorAll('[data-panel]'));
    for(const button of panels) button.onclick=()=>{
      el('opsStatus').textContent='';
      const opening=el(button.dataset.panel).hidden;
      for(const btn of panels) {
        const active=btn===button && opening;
        btn.setAttribute('aria-expanded',active);
        el(btn.dataset.panel).hidden=!active;
      }
      if(el('rooms').hidden) returnButton.hidden=true;
      if(!el('compare').hidden && !comparison) runComparison();
      if(!el('rooms').hidden) lookup();
      if(opening) button.closest('.ops-buttons').scrollIntoView({block:'start'});
    };
    function freshness(label,date,element) {
      element.textContent=label+' '+(date ? date.slice(5).replace('-','/') : '暂不可用');
      element.setAttribute('aria-label',label+' '+(date||'暂不可用'));
      element.disabled=!date;
      element.title=date?'联查 '+date+' 的数据':'暂不可用';
      element.classList.toggle('delayed',!date || date<today.date);
      element.onclick=()=>{
        const names=element===anchorInfo
          ? (anchor.records[date]||[]).map(row=>anchor.room_names[row.roomId]).filter(Boolean)
          : element===trafficInfo ? traffic.find(d=>d.date===date)?.rooms||[] : Object.keys({...today.rooms,...today.separate_rooms});
        const room=names.includes(picker.value)?picker.value:names.find(n=>n==='小米官方手环直播间')||names[0];
        openRoom(date,room);
      };
      availableDates=[...new Set([...dates,...traffic.map(d=>d.date),...Object.keys(anchor?.records||{})])].sort();
      day.min=availableDates[0];
      day.max=availableDates.at(-1);
      updateDateButtons();
      if(!el('rooms').hidden) lookup();
    }
    freshness('销售',today.date,salesInfo);
    json('traffic_analysis/data/index.json').then(data=>{
      traffic=data.days.filter(d=>!d.demo).sort((a,b)=>a.date.localeCompare(b.date));
      freshness('流量',traffic.at(-1)?.date,trafficInfo);
      const cur=traffic.at(-1), last=traffic.at(-2);
      if(cur && last && previous(cur.date)===last.date &&
        [...cur.rooms].sort().join('|')===[...last.rooms].sort().join('|')) {
        const views=growth(cur.views,last.views);
        const alert=(label,rate)=>{
          if(rate==null || rate>-20) return;
          const note=cur.date+' 全店'+label+'较前日下降 '+pct(-rate)+'。';
          notes.push(note);
          el('brief').append(text('span',note));
        };
        alert('观看次数',views);
        // 转化率沿用流量日报的点击成交口径，不把每次观看订单数当作转化率。
        Promise.all([cur,last].map(d=>json('traffic_analysis/reports/'+d.date.slice(0,4)+'/'+d.date+'/全店.json')))
          .then(([a,b])=>alert('点击成交转化率',growth(a.metrics.click_cvr,b.metrics.click_cvr)))
          .catch(()=>{});

      }
    }).catch(()=>freshness('流量',null,trafficInfo));
    json('主播业绩/anchor_records.json').then(data=>{
      anchor={records:data.records,room_names:{
        room_xiaomi_watch_preorder: '手表预约期业绩', room_xiaomi_earphone_preorder: '耳机预约期业绩',
    room_xiaomi_smart_device_preorder: '智能设备预约期业绩', room_xiaomi_earphone_new: '小米耳机直播间',
    room_xiaomi_smart_device_new: '小米智能设备直播间', room_xiaomi_smart_device_official: '小米官方智能设备直播间',
    room_xiaomi_ai_glasses_official: '小米ai眼镜官方直播间',
        ...data.room_names
      }};
      freshness('业绩',Object.keys(anchor.records).sort().at(-1),anchorInfo);
    }).catch(()=>freshness('业绩',null,anchorInfo));

    el('downloadOps').onclick=async function(){
      const status=el('opsStatus');
      if(!el('rooms').hidden && !roomSheet || !el('compare').hidden && !comparison) {
        status.textContent='请先完成当前查询再导出。';return;
      }
      const sheets={'经营简报':[['销售日期',today.date],['指标','数值','较前日'],...kpis,
        ['经营提示',notes[0]],...notes.slice(1).map(n=>[n]),['订单降幅达到 20% 的渠道','较前日'],...drops.map(([name,n])=>[name,change(n)]),
        ['数据更新',...[...sources.children].map(item=>item.textContent)]]};
      sheets['我司单列']=[[rule],...separateToday];
      if(!el('compare').hidden){
        sheets['我司单列']=[[comparison.caption],...comparison.separate];
        sheets['区间对比']=[[comparison.caption],...comparison.teamsTable];
        sheets['商品对比']=[[comparison.caption],...comparison.productTable];
      }
      if(!el('rooms').hidden) sheets['直播间联查']=roomSheet;
      this.disabled=true;
      try {
        if(!window.XLSX) await new Promise((resolve,reject)=>{
          const script=document.createElement('script');
          script.src='assets/vendor/xlsx-0.18.5.full.min.js';
          script.onload=resolve;script.onerror=reject;document.head.append(script);
        });
        const wb=XLSX.utils.book_new();
        for(const [title,rows] of Object.entries(sheets)){
          const sheet=XLSX.utils.aoa_to_sheet(rows);
          sheet['!cols']=Array.from({length:Math.max(...rows.map(r=>r.length))},(_,i)=>({wch:i===0?38:i===3?48:28}));
          if(title==='经营简报') sheet['!merges']=[XLSX.utils.decode_range('B7:D7')];
          if(title==='我司单列') sheet['!merges']=[XLSX.utils.decode_range('A1:E1')];
          if(title.includes('对比')) sheet['!merges']=[XLSX.utils.decode_range('A1:F1')];
          XLSX.utils.book_append_sheet(wb,sheet,title);
        }
        XLSX.writeFile(wb,'经营简报_'+today.date+'.xlsx');
        status.textContent='已生成 '+Object.keys(sheets).join('、')+'。';
      } catch { status.textContent='导出失败，请稍后重试。'; }
      finally {this.disabled=false;}
    };
  }
  if (window.salesSnapshot) init();
  else window.addEventListener('sales-snapshot',init,{once:true});
})();
