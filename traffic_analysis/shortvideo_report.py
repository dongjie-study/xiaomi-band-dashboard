# -*- coding: utf-8 -*-
"""短视频引流 · 每日诊断表（桌面 xlsx，按日期幂等追加）

用法：
    python -X utf8 traffic_analysis/shortvideo_report.py 2026-12-05
    python -X utf8 traffic_analysis/shortvideo_report.py 2026-12-01 2026-12-02 2026-12-05

数据来源（只读，不重算）：traffic_analysis/reports/<yyyy>/<date>/<scope>.json 的 channels[] 里「短视频引流」行。
"""
import json, os, re, sys, argparse
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.abspath(__file__))
REPORTS = os.path.join(ROOT, 'reports')
OUT = os.path.join(os.path.expanduser('~'), 'Desktop', '短视频引流诊断.xlsx')
ROOMS = ['小米官方手环直播间', '小米官方手表', '小米数码旗舰店',
         '小米智能设备旗舰店直播间', '小米官旗手表直播间', '小米官方耳机直播间']
# 2026-12-08：新增「小米ai眼镜官方直播间」等新间时 ROOMS 会漏 → 改为优先按当日日档的 rooms 实际名单，
# ROOMS 只作兜底（老日期日档缺失时）。
DATA = os.path.join(ROOT, 'data')
SV = '短视频引流'
FONT = '微软雅黑'
ORANGE = 'FF6900'
HEAD_FILL = PatternFill('solid', start_color='FFF1E6')
TITLE_FILL = PatternFill('solid', start_color='FF6900')
ZEBRA = PatternFill('solid', start_color='FAFAFA')
THIN = Side(style='thin', color='E5E7EB')
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
PRI_FILL = {'高': PatternFill('solid', start_color='FDE2E1'),
            '中': PatternFill('solid', start_color='FDF3D9'),
            '低': PatternFill('solid', start_color='E8F5EC')}

HEADERS = ['日期', '直播间', '短视频观看', '观看占比', '短视频支付', '支付占比',
           '短视频GPM', '该间GPM', '点击→成交率', '曝光→观看率', '观看环比',
           '判定', '主要问题', '优化建议', '优先级']
WIDTHS = [11, 24, 11, 9, 12, 9, 10, 9, 11, 11, 9, 10, 46, 44, 7]


def rooms_of(day):
    """当日实际入库的直播间名单（以日档为准，新间自动纳入；日档缺失才回落 ROOMS）。"""
    path = os.path.join(DATA, day[:4], day + '.json')
    try:
        rec = json.load(open(path, encoding='utf-8'))
    except Exception:
        return list(ROOMS)
    names = list((rec.get('rooms') or {}).keys())
    return names or list(ROOMS)


def find_sv(report):
    return next((c for c in report.get('channels', []) if c['name'].startswith('短视频')), None)


def diagnose(sv, room_gpm, room_paid):
    """返回 (判定, 问题, 建议, 优先级)。全部判定基于当日报表数值，不做跨日推算。"""
    v = sv.get('views') or 0
    p = sv.get('paid_amount') or 0
    vs = sv.get('share') or 0.0          # 观看占比 %
    ps = (p / room_paid) * 100 if room_paid else 0.0
    gpm = sv.get('gpm') or 0
    cvr = sv.get('cvr') or 0.0
    evr = sv.get('evr') or 0.0
    chg = sv.get('chg')
    probs, fixes, sev = [], [], []

    if v < 500:
        probs.append('仅 %d 次观看（占 %.1f%%），基本无量' % (v, vs))
        fixes.append('每天补 2~3 条切片（爆款片段+卖点口播），先小预算测 3 条再放量')
        sev.append('中')

    gap = vs - ps
    if gap >= 5 or (room_gpm and gpm < room_gpm * 0.5 and v >= 500):
        probs.append('观看占 %.1f%% 但支付仅 %.1f%%（GPM %s vs 该间 %s），流量没换成钱'
                     % (vs, ps, fmt_i(gpm), fmt_i(room_gpm)))
        fixes.append('核对挂车商品与直播间主推是否一致；前 3 秒给价格锚点；GPM 达不到该间均值就压量')
        sev.append('高')

    if cvr < 1.0 and v >= 500:
        probs.append('点击→成交 %.2f%%，低于 1%% 的健康线' % cvr)
        fixes.append('视频结尾 3 秒强引导进直播间；挂车价与直播间同价；核对库存与规格')
        sev.append('中')

    if evr < 3.0 and v >= 500:
        probs.append('曝光→观看率 %.2f%%，首帧留不住人' % evr)
        fixes.append('换前 3 秒钩子（数字/对比/痛点），封面加型号与到手价')
        sev.append('中')

    if room_gpm and gpm < 2000:
        probs.append('绝对效率偏低（GPM %s，健康线 2,000）' % fmt_i(gpm))

    if isinstance(chg, (int, float)) and abs(chg) >= 1.0:
        probs.append('观看环比 %+.0f%%，投放呈脉冲' % (chg * 100))
        fixes.append('固定发布节奏（≥2 条/天）；按周看趋势，不要按单日调预算')
        sev.append('低')

    only_minor = True
    if not probs:
        probs.append('观看占 %.1f%%、支付占 %.1f%%、GPM %s（该间 %s），量质匹配'
                     % (vs, ps, fmt_i(gpm), fmt_i(room_gpm)))
        fixes.append('加预算或加发布频次；把这间的素材结构复制到低效直播间')
        sev.append('低')
    else:
        only_minor = '高' not in sev and '中' not in sev
    if '高' in sev:
        verdict = '量质脱节'
    elif v < 500:
        verdict = '基本无量'
    elif '中' in sev:
        verdict = '偏弱'
    elif only_minor and not probs:
        verdict = '结构健康'
    elif only_minor:
        verdict = '结构健康'
    else:
        verdict = '结构健康'

    if '高' in sev:
        pri = '高'
    elif '中' in sev:
        pri = '中'
    else:
        pri = '低'
    if v < 1000:
        probs.append('样本偏小（%d 次观看），单日结论仅供参考' % v)
    return verdict, '；'.join(probs[:3]), '；'.join(fixes[:2]) or '—', pri


def fmt_i(x):
    return '{:,.0f}'.format(x or 0)


def load_report(day, scope):
    y = day[:4]
    path = os.path.join(REPORTS, y, day, scope + '.json')
    if not os.path.exists(path):
        return None
    return json.load(open(path, encoding='utf-8'))


def build_rows(day):
    rows = []
    allr = load_report(day, '全店')
    if allr is None:
        print('  ! 缺少日报：%s 全店' % day)
        return rows
    for scope in rooms_of(day):
        rp = load_report(day, scope)
        if rp is None:
            print('  ! 缺少日报：%s %s' % (day, scope))
            continue
        sv = find_sv(rp)
        tot = rp['totals']
        rv = tot.get('views') or 0
        rp_paid = tot.get('paid_amount') or 0
        room_gpm = (rp.get('metrics') or {}).get('gpm') or 0
        if sv is None:
            rows.append(dict(date=day, room=scope, v=0, vs=0.0, p=0.0, ps=0.0, gpm=0,
                             rgpm=room_gpm, cvr=0.0, evr=0.0, chg=None,
                             verdict='无数据', problem='当日源表无「短视频引流」渠道行',
                             fix='确认短视频是否在投；恢复投放后观察 7 天', pri='中'))
            continue
        v = sv.get('views') or 0
        p = sv.get('paid_amount') or 0
        verdict, problem, fix, pri = diagnose(sv, room_gpm, rp_paid)
        rows.append(dict(date=day, room=scope, v=v, vs=(sv.get('share') or 0.0),
                         p=p, ps=(p / rp_paid * 100 if rp_paid else 0.0),
                         gpm=(sv.get('gpm') or 0), rgpm=room_gpm,
                         cvr=(sv.get('cvr') or 0.0), evr=(sv.get('evr') or 0.0),
                         chg=sv.get('chg'), verdict=verdict, problem=problem,
                         fix=fix, pri=pri))
    return rows


def store_row(day):
    rp = load_report(day, '全店')
    if rp is None:
        return None
    sv = find_sv(rp)
    tot = rp['totals']
    if sv is None:
        return dict(date=day, v=0, vs=0.0, p=0.0, ps=0.0, gpm=0,
                    rgpm=(rp.get('metrics') or {}).get('gpm') or 0, note='全店无短视频渠道行')
    rv = tot.get('views') or 0
    pp = tot.get('paid_amount') or 0
    v = sv.get('views') or 0
    p = sv.get('paid_amount') or 0
    vs = sv.get('share') or 0.0
    ps = p / pp * 100 if pp else 0.0
    gpm = sv.get('gpm') or 0
    rgpm = (rp.get('metrics') or {}).get('gpm') or 0
    if ps < vs - 5:
        note = '支付占比落后观看占比 %.1fpp，全店层面存在量质脱节' % (vs - ps)
    elif gpm >= rgpm:
        note = '支付占比 %.1f%% ≥ 观看占比 %.1f%%，GPM 高于全店均值，效率健康' % (ps, vs)
    else:
        note = '量质基本匹配（观看 %.1f%% / 支付 %.1f%%），GPM 略低于全店均值' % (vs, ps)
    return dict(date=day, v=v, vs=vs, p=p, ps=ps, gpm=gpm, rgpm=rgpm, note=note)


def style_header(ws, ncol, row=1):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=row, column=c)
        cell.font = Font(name=FONT, size=9, bold=True, color='FFFFFF')
        cell.fill = PatternFill('solid', start_color=ORANGE)
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        cell.border = BORDER
    ws.row_dimensions[row].height = 30


def write_detail(ws, rows):
    ws.append(HEADERS)
    style_header(ws, len(HEADERS))
    for i, w in enumerate(WIDTHS, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w
    for r in rows:
        ws.append([r['date'], r['room'], r['v'], r['vs'] / 100.0, r['p'], r['ps'] / 100.0,
                   r['gpm'], r['rgpm'], r['cvr'] / 100.0, r['evr'] / 100.0,
                   r['chg'] if isinstance(r['chg'], (int, float)) else None,
                   r['verdict'], r['problem'], r['fix'], r['pri']])
    for ri in range(2, ws.max_row + 1):
        for ci in range(1, len(HEADERS) + 1):
            cell = ws.cell(row=ri, column=ci)
            cell.font = Font(name=FONT, size=9)
            cell.border = BORDER
            cell.alignment = Alignment(vertical='top', wrap_text=ci in (13, 14),
                                       horizontal='left' if ci in (2, 12, 13, 14) else 'center')
            if ri % 2 == 0:
                cell.fill = ZEBRA
        for ci, fmt in [(3, '#,##0'), (5, '#,##0.00'), (7, '#,##0'), (8, '#,##0'),
                        (11, '+0.0%;-0.0%;0.0%')]:
            ws.cell(row=ri, column=ci).number_format = fmt
        for ci in (4, 6, 9, 10):
            ws.cell(row=ri, column=ci).number_format = '0.0%'
        pc = ws.cell(row=ri, column=15)
        pc.fill = PRI_FILL.get(pc.value, ZEBRA)
        pc.font = Font(name=FONT, size=9, bold=True)
    ws.freeze_panes = 'C2'
    ws.auto_filter.ref = 'A1:O%d' % ws.max_row
    ws.sheet_view.zoomScale = 100


def write_all(ws, rows):
    heads = ['日期', '短视频观看', '观看占比', '短视频支付', '支付占比', '短视频GPM', '全店GPM', '结论']
    ws.append(heads)
    style_header(ws, len(heads))
    for i, w in enumerate([11, 12, 10, 13, 10, 11, 10, 62], start=1):
        ws.column_dimensions[get_column_letter(i)].width = w
    for r in rows:
        ws.append([r['date'], r['v'], r['vs'] / 100.0, r['p'], r['ps'] / 100.0,
                   r['gpm'], r['rgpm'], r.get('note', '')])
    for ri in range(2, ws.max_row + 1):
        for ci in range(1, len(heads) + 1):
            cell = ws.cell(row=ri, column=ci)
            cell.font = Font(name=FONT, size=9)
            cell.border = BORDER
            cell.alignment = Alignment(vertical='top', wrap_text=ci == 8,
                                       horizontal='left' if ci == 8 else 'center')
        for ci, fmt in [(2, '#,##0'), (4, '#,##0.00'), (6, '#,##0'), (7, '#,##0')]:
            ws.cell(row=ri, column=ci).number_format = fmt
        for ci in (3, 5):
            ws.cell(row=ri, column=ci).number_format = '0.0%'
    ws.freeze_panes = 'B2'


def write_rules(ws):
    lines = [
        ('短视频引流 · 每日诊断规则', True),
        ('', False),
        ('数据来源', True),
        ('traffic_analysis/reports/<年>/<日期>/<直播间>.json 中 channels[] 的「短视频引流」行，与流量分析页渠道明细同源同值，本表不二次计算。', False),
        ('每天入库后执行：python -X utf8 traffic_analysis/shortvideo_report.py <日期>，同一日期重复执行会覆盖该日行，不会重复累加。', False),
        ('', False),
        ('判定口径', True),
        ('效率领先：支付占比 ≥ 观看占比−1pp，且短视频 GPM ≥ 该间 GPM。', False),
        ('量质脱节：观看占比 − 支付占比 ≥ 5pp，或短视频 GPM < 该间 GPM 的一半。', False),
        ('基本无量：当日短视频观看 < 500 次。', False),
        ('偏弱：命中转化弱（点击→成交 < 1%）、素材弱（曝光→观看率 < 3%）、绝对效率低（GPM < 2,000）、投放脉冲（观看环比 |Δ| ≥ 100%）中的任意一项。', False),
        ('优先级：命中「量质脱节」= 高；命中无量/转化弱/素材弱/脉冲 = 中；其余 = 低。', False),
        ('样本提示：当日短视频观看 < 1,000 时，问题描述末尾会标注「样本偏小」，单日结论不作调度依据。', False),
        ('', False),
        ('注意', True),
        ('1) 本表只描述短视频引流这一个渠道的诊断，不改变现有页面与入库数据。', False),
        ('2) 所有金额、GPM、比率均取自平台源表入库产物，未做任何插值或估算。', False),
        ('3) 若某间当日源表没有「短视频引流」渠道行，会记一行「无数据」，不会补零当成 0 观看。', False),
    ]
    for i, (text, bold) in enumerate(lines, start=1):
        c = ws.cell(row=i, column=1, value=text)
        c.font = Font(name=FONT, size=10, bold=bold, color=ORANGE if bold else '333333')
        c.alignment = Alignment(vertical='center', wrap_text=False)
    ws.column_dimensions['A'].width = 120


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('dates', nargs='+', help='如 2026-12-05 可给多个')
    args = ap.parse_args()
    dates = sorted(set(args.dates))

    if os.path.exists(OUT):
        wb = load_workbook(OUT)
        ws1 = wb['诊断明细'] if '诊断明细' in wb.sheetnames else wb.create_sheet('诊断明细', 0)
        ws2 = wb['全店汇总'] if '全店汇总' in wb.sheetnames else wb.create_sheet('全店汇总', 1)
        if '规则说明' not in wb.sheetnames:
            write_rules(wb.create_sheet('规则说明'))
        if 'Sheet' in wb.sheetnames:
            del wb['Sheet']
        old_detail = [[ws1.cell(row=r, column=c).value for c in range(1, len(HEADERS) + 1)]
                      for r in range(2, ws1.max_row + 1)]
        old_detail = [r for r in old_detail if r[0] and re.match(r'^\d{4}-\d{2}-\d{2}$', str(r[0]))]
        heads2 = 8
        old_all = [[ws2.cell(row=r, column=c).value for c in range(1, heads2 + 1)]
                   for r in range(2, ws2.max_row + 1)]
        old_all = [r for r in old_all if r[0] and re.match(r'^\d{4}-\d{2}-\d{2}$', str(r[0]))]
    else:
        wb = Workbook()
        ws1 = wb.active
        ws1.title = '诊断明细'
        ws2 = wb.create_sheet('全店汇总')
        write_rules(wb.create_sheet('规则说明'))
        old_detail, old_all = [], []

    new_detail, new_all = [], []
    for d in dates:
        rows = build_rows(d)
        if not rows:
            continue
        new_detail.extend(rows)
        s = store_row(d)
        if s:
            new_all.append(s)
        print('  %s：%d 间已诊断' % (d, len(rows)))

    keep_detail = [r for r in old_detail if r[0] not in set(dates)]
    keep_all = [r for r in old_all if r[0] not in set(dates)]

    def to_detail_row(r):
        return dict(date=r[0], room=r[1], v=r[2] or 0, vs=(r[3] or 0) * 100, p=r[4] or 0,
                    ps=(r[5] or 0) * 100, gpm=r[6] or 0, rgpm=r[7] or 0,
                    cvr=(r[8] or 0) * 100, evr=(r[9] or 0) * 100, chg=r[10],
                    verdict=r[11], problem=r[12], fix=r[13], pri=r[14])

    merged = [to_detail_row(r) for r in keep_detail] + new_detail
    merged.sort(key=lambda r: (r['date'], ROOMS.index(r['room']) if r['room'] in ROOMS else 99))

    def to_all_row(r):
        return dict(date=r[0], v=r[1] or 0, vs=(r[2] or 0) * 100, p=r[3] or 0,
                    ps=(r[4] or 0) * 100, gpm=r[5] or 0, rgpm=r[6] or 0, note=r[7] or '')

    mall = [to_all_row(r) for r in keep_all] + new_all
    mall.sort(key=lambda r: r['date'])

    ws1.delete_rows(1, max(ws1.max_row, 1))
    ws2.delete_rows(1, max(ws2.max_row, 1))
    write_detail(ws1, merged)
    write_all(ws2, mall)
    wb.save(OUT)
    print('已写入：%s（明细 %d 行 / 汇总 %d 天）' % (OUT, len(merged), len(mall)))


if __name__ == '__main__':
    main()
