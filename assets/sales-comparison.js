// 两间仍属我司。历史数据在 rooms 内，新导入的单列汇总存于 separate_rooms。
// 只调整对比视图，不改写全店、原始团队或直播间明细。
window.SalesComparison = (() => {
  const names = Object.freeze(['小米官方智能设备直播间', '小米智能设备旗舰店直播间']);
  const isSeparate = name => names.includes(name);
  const room = (day, name) => day?.rooms?.[name] ?? day?.separate_rooms?.[name];

  function summary(day) {
    const teams = {...day.type_summary};
    let orders = day.total_orders;
    for (const name of names) {
      // 只扣原来已包含在全店、团队中的记录，避免对新导入的数据重复扣减。
      const row = day.rooms?.[name];
      if (!row) continue;
      orders -= row.orders;
      const team = row.type;
      const prev = teams[team];
      if (!prev) continue;
      const n = prev.orders - row.orders;
      const revenue = (Math.round(prev.revenue * 100) - Math.round(row.revenue * 100)) / 100;
      teams[team] = {...prev, orders:n, revenue, rooms:prev.rooms-1,
        avg_price:n ? Math.round(revenue * 100 / n) / 100 : 0};
    }
    return {teams, orders};
  }

  function separate(days, name) {
    const records = days.map(day => room(day, name)).filter(Boolean);
    if (!records.length) return null;
    return {
      days: records.length,
      orders: records.reduce((n, r) => n + r.orders, 0),
      revenue: records.reduce((n, r) => n + Math.round(r.revenue * 100), 0) / 100
    };
  }

  return {names, isSeparate, room, summary, separate};
})();
