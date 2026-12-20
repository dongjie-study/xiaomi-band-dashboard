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
  function summary(rows) {
    const orders=sum(rows,r=>r.total_orders);
    const result = {orders, revenue:sum(rows,r=>Math.round(r.total_revenue*100))/100};
    for (const team of teams) {
      const n=sum(rows,r=>r.type_summary?.[team]?.orders || 0);
      result[team]={orders:n, revenue:sum(rows,r=>Math.round((r.type_summary?.[team]?.revenue || 0)*100))/100,
        share:orders?100*n/orders:null};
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
      el('opsKpi').append(block);
    }
    const notes=[gap===0?'我司与良米订单持平。':'我司比良米'+(gap>0?'多 ':'少 ')+number(Math.abs(gap))+' 单。'];
    if (diff!=null && diff<0 && old.orders<company.orders) notes.push('我司订单增长，但增速低于全店。');
    const drops=Object.entries(today.rooms).filter(([name,r])=>r.type==='我司' && prev?.rooms[name]?.type==='我司')
      .map(([name,r])=>[name,growth(r.orders,prev.rooms[name].orders)])
      .filter(([,rate])=>rate!=null && rate<=-20).sort((a,b)=>a[1]-b[1]);
    el('brief').textContent=notes.join(' ');
    if(drops.length) {
      el('brief').append(' 订单降幅达到 20% 的我司渠道');
      for(const [name,rate] of drops) {
        const button = action(name+' '+change(rate),()=>{
          if(el('rooms').hidden) document.querySelector('[data-panel=rooms]').click();
          day.value=today.date;
          picker.replaceChildren(new Option(name,name));
          lookup();
          el('rooms').scrollIntoView({block:'nearest'});
        });
        button.title='联查当天的订单、流量和主播业绩';
        el('brief').append(' ',button);
      }
    }
    el('ops').hidden=false;
    const sources=el('freshness');
    const trafficInfo=text('span','流量加载中'), anchorInfo=text('span','业绩加载中');
    sources.append(text('span','销售 '+today.date),trafficInfo,anchorInfo);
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
          pct(team==='全店'?100:x.share),pct(team==='全店'?100:y.share)]);
      }
      function byProduct(days) {
        const products=new Map();
        for(const day of days) for(const room of Object.values(day.rooms)) {
          if(!teams.includes(room.type)) continue;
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
      const productTable=[['商品','我司订单','良米订单','我司领先单数','上期我司','上期良米'],...items];
      const caption='本期 '+values[0]+' 至 '+values[1]+'（'+a.rows.length+' 天），对比期 '+values[2]+' 至 '+values[3]+'（'+b.rows.length+' 天）。按区间合计，含商品卡，份额以全店订单为分母。';
      comparison={caption,teamsTable,productTable};
      periodResult.replaceChildren(text('p',caption),table(teamsTable),text('h3','商品订单对比'),table(productTable));
    }
    async function runComparison() {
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

    const picker=el('roomPick'), day=el('roomDay'), result=el('roomResult');
    let roomToken=0, roomSheet=null;
    function roomGsv(date,name) {
      const rows=anchor?.records[date]?.filter(r=>anchor.room_names[r.roomId]===name);
      return rows?.length?sum(rows,r=>Math.round(r.sales*100))/100:null;
    }
    function jump(id,name,date) {
      const info=modules[id];
      if(info) doOpenModule(id,{title:info.title+' · '+name+' · '+date,
        url:info.url+'?room='+encodeURIComponent(name)+'#'+date});
    }
    async function lookup() {
      const token=++roomToken, date=day.value;
      el('opsStatus').textContent='';
      roomSheet=null;
      result.textContent='正在联查…';
      try {
        if(!date || !dates.includes(date)) {result.textContent='请选择有销售记录的日期。';return;}
        await ensureHistory(date);
        if(token!==roomToken) return;
        const sales=history.find(d=>d.date===date);
        const entry=traffic.find(d=>d.date===date);
        const names=[...new Set([...Object.keys(sales.rooms),...entry?.rooms||[],
          ...(anchor?.records[date]||[]).map(r=>anchor.room_names[r.roomId]).filter(Boolean)])];
        const last=picker.value;
        picker.replaceChildren(...names.map(name=>new Option(name,name)));
        picker.value=names.includes(last)?last:names.find(n=>sales.rooms[n]?.type==='我司')||names[0];
        const name=picker.value, room=sales.rooms[name];
        const hasTraffic=entry?.rooms.includes(name);
        const report=hasTraffic?await json('traffic_analysis/reports/'+date.slice(0,4)+'/'+date+'/'+encodeURIComponent(name)+'.json'):null;
        if(token!==roomToken) return;
        const metrics=report?.totals, gsv=roomGsv(date,name);
        const display=[
          ['订单',room?number(room.orders)+' 单 · '+money(room.revenue):'暂无销售记录','sales',room],
          ['流量',metrics?'观看 '+number(metrics.views)+' 次 · 支付 '+money(metrics.paid_amount):'暂无流量记录','traffic',metrics],
          ['主播业绩',gsv==null?'暂无业绩记录':'GSV '+money(gsv)+'（未扣退款）','performance',gsv!=null]
        ];
        roomSheet=[['日期','直播间','数据来源','原口径指标'],...display.map(([label,v])=>[date,name,label,v])];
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
        const date=latest.find(v=>history.find(d=>d.date===v)?.rooms[name]);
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
      if(!el('compare').hidden && !comparison) runComparison();
      if(!el('rooms').hidden) lookup();
    };
    function freshness(label,date,element) {
      element.textContent=label+' '+(date||'暂不可用');
      element.classList.toggle('delayed',!date || date<today.date);
      if(!el('rooms').hidden) lookup();
    }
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
          el('brief').append(' '+note);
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
      if(!el('compare').hidden){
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
