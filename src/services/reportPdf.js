// Общий отчёт в PDF. Разделы повторяют краткий отчёт школы (показатели, качественный
// анализ, выводы, предложения), числа и графики — из тех же данных, что и дашборд.
import { t } from '../domain/i18n.js';
import { rt } from '../domain/reportTexts.js';
import { STRUCTURE } from '../domain/formTemplate.js';
import { newDoc, toBuffer } from './pdf.js';
import { localDay } from '../localTime.js';
import { X, FULL, INK, MUTED, LINE, SCALE, SCALE_INK, painter, hbars, columns, sideBySide, kpis, table, meter, footers } from './reportCharts.js';
import { pct, score, goodShare, planTotals, ranked, nameList, conclusions, proposals } from './reportText.js';

const MATRIX_MAX = 14; // больше на страницу не помещается — полная матрица в XLSX
const d10 = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/** Месяцы подряд: пропущенный месяц — это ноль посещений, а не отсутствие столбца. */
export function fillMonths(byMonth) {
  const known = new Map(byMonth.filter((m) => m._id).map((m) => [m._id, m.n]));
  const keys = [...known.keys()].sort();
  if (!keys.length) return [];
  const out = [];
  let [y, m] = keys[0].split('-').map(Number);
  for (let key = keys[0]; key <= keys.at(-1);) {
    out.push({ label: `${key.slice(5)}.${key.slice(0, 4)}`, n: known.get(key) ?? 0 });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    key = `${y}-${String(m).padStart(2, '0')}`;
  }
  return out;
}

/** 16 критериев: полный текст, распределение оценок 0–3 и средний балл в одной строке. */
function criteriaChart(p, a, lang, tr) {
  const textW = 232;
  const barX = X + textW + 30;
  const barW = FULL - textW - 30 - 100;
  p.subheading(`${t(lang, 'avg_criteria')}. ${t(lang, 'score_dist')}`, 90);
  let x = X;
  STRUCTURE.scale.forEach((v) => { // условные обозначения
    const label = `${v} – ${tr.scale[v]}`;
    const w = p.doc.font('R').fontSize(7.5).widthOfString(label) + 22;
    if (x + w > X + FULL) { x = X; p.doc.y += 12; }
    const y = p.doc.y;
    p.doc.rect(x, y + 1, 8, 8).fill(SCALE[v]);
    p.text(label, x + 11, y, { w: w + 5, size: 7.5, color: MUTED });
    p.doc.y = y;
    x += w;
  });
  p.doc.y += 13;
  p.text(rt(lang, 'share_note'), X, p.doc.y, { w: FULL, size: 7.5, color: MUTED });
  const cols = p.doc.y + 4;
  p.text(rt(lang, 'col_share'), X + FULL - 98, cols, { w: 56, size: 7, bold: true, align: 'right' });
  p.text(rt(lang, 'col_avg'), X + FULL - 40, cols, { w: 40, size: 7, bold: true, align: 'right' });
  p.doc.y += 2;
  for (const c of a.criteria) {
    const label = tr.criteria[c.code];
    const h = Math.max(p.height(label, textW, 8), 13) + 7;
    p.ensure(h);
    const y = p.doc.y;
    const mid = y + h / 2;
    p.text(c.code, X, y + 3, { w: 24, size: 8, bold: true });
    p.text(label, X + 24, y + 3, { w: textW, size: 8 });
    let bx = barX;
    c.dist.forEach((n, v) => {
      const w = c.n ? (barW * n) / c.n : 0;
      if (!w) return;
      p.doc.rect(bx, mid - 6, Math.max(w - 1.2, 0.5), 12).fill(SCALE[v]);
      if (w > 9) p.text(n, bx, mid - 4.5, { w: w - 1.2, size: 7.5, bold: true, color: SCALE_INK[v], align: 'center' });
      bx += w;
    });
    p.text(c.n ? `${goodShare(c)}%` : '—', X + FULL - 98, mid - 5, { w: 56, size: 8.5, align: 'right' });
    p.text(score(c.avg), X + FULL - 34, mid - 5.5, { w: 34, size: 9, bold: true, align: 'right' });
    p.doc.x = X;
    p.doc.y = y + h;
    p.rule(p.doc.y);
  }
}

function matrixBlock(p, a, lang) {
  const names = [...new Set(a.matrix.flatMap((m) => [m.observer, m.observed]))].sort((x, y) => x.localeCompare(y));
  if (!names.length || names.length > MATRIX_MAX) return;
  const cell = new Map(a.matrix.map((m) => [`${m.observer}\n${m.observed}`, m.n]));
  const size = 20;
  const nameW = FULL - names.length * size;
  p.heading(rt(lang, 'app', { title: t(lang, 'matrix') }), (names.length + 1) * size + 14);
  p.text(rt(lang, 'matrix_note'), X, p.doc.y, { w: FULL, size: 7.5, color: MUTED });
  const y0 = p.doc.y + 4;
  names.forEach((_, i) => p.text(i + 1, X + nameW + i * size, y0 + 5, { w: size, size: 7.5, bold: true, align: 'center' }));
  names.forEach((o, r) => {
    const y = y0 + (r + 1) * size;
    p.doc.font('R').fontSize(8).fillColor(INK).text(`${r + 1}. ${o}`, X, y + 5, { width: nameW - 6, height: 10, ellipsis: true });
    names.forEach((v, c) => {
      const n = cell.get(`${o}\n${v}`) ?? 0;
      const x = X + nameW + c * size;
      const level = Math.min(n, 3);
      p.doc.rect(x + 0.75, y + 0.75, size - 1.5, size - 1.5).fill(o === v ? LINE : n ? SCALE[level] : '#f1f5f3');
      if (n) p.text(n, x, y + 5, { w: size, size: 8, bold: true, color: SCALE_INK[level], align: 'center' });
    });
  });
  p.doc.x = X;
  p.doc.y = y0 + (names.length + 1) * size;
}

const entries = (map, names) => Object.entries(map).map(([k, v]) => ({ label: names[k], n: v }));

function generalInfo(p, a, lang) {
  const plan = planTotals(a.plan);
  const share = (x, y) => (y ? `${x} / ${y} (${pct(x, y)}%)` : '—');
  p.heading(rt(lang, 's1'), 120);
  table(p, [{ title: rt(lang, 'indicator'), w: FULL - 150 }, { title: rt(lang, 'value'), w: 150 }], [
    [rt(lang, 'forms'), String(a.total)],
    [rt(lang, 'teachers'), String(a.coverage.teachers)],
    [rt(lang, 'covered'), share(a.coverage.covered, a.coverage.teachers)],
    [`${rt(lang, 'planned')}, ${a.planLabel}`, String(plan.planned)],
    [rt(lang, 'held'), String(plan.held)],
    [rt(lang, 'plan_done'), share(plan.counted, plan.planned)],
  ], '');
}

function quantities(p, a, lang, tr, L) {
  p.heading(rt(lang, 's2'), 150);
  p.doc.y -= 6;
  sideBySide(p,
    columns(p, t(lang, 'visits_by_month'), fillMonths(a.byMonth)),
    hbars(p, t(lang, 'visits_by_dept'), a.byDept.map((x) => ({ label: L(x.name), n: x.n }))));
  sideBySide(p,
    hbars(p, rt(lang, 'lesson_types'), entries(a.lessonTypes, tr.lessonTypes)),
    hbars(p, rt(lang, 'visit_types'), entries(a.visitTypes, tr.visitTypes)));
}

function quality(p, a, lang, tr, L) {
  p.heading(`${rt(lang, 's3')}`, 120);
  p.subheading(rt(lang, 's31'), 90);
  p.doc.y -= 6;
  sideBySide(p, hbars(p, t(lang, 'avg_sections'), a.sections.map((s) => ({ label: tr.sections[s.code], n: s.avg })), { w: FULL, max: 3, format: (v) => `${score(v)} / 3`, labelShare: 0.5, valueW: 60 }));
  criteriaChart(p, a, lang, tr);
  sideBySide(p, hbars(p, t(lang, 'conclusions_dist'),
    Object.entries(a.conclusions).map(([k, v]) => ({ label: `${k}. ${tr.conclusions[k]}`, n: v, value: `${v} (${pct(v, a.total)}%)` })), { w: FULL, labelShare: 0.55, valueW: 80 }));
  sideBySide(p,
    hbars(p, t(lang, 'engagement'), entries(a.engagement, tr.engagementLevels)),
    hbars(p, t(lang, 'coverage'), a.coverage.byDept.map((c) => ({ label: L(c.name), n: c.total ? c.covered / c.total : 0, value: `${c.covered} / ${c.total}` })), { max: 1 }));
  sideBySide(p,
    hbars(p, t(lang, 'activities_freq'), entries(a.activities, tr.activities)),
    hbars(p, t(lang, 'practice_freq'), entries(a.practice, tr.practiceElements)));

  const top = ranked(a);
  const crit = (c) => rt(lang, 'criterion', { code: c.code, text: tr.criteria[c.code].replace(/\.$/, ''), avg: score(c.avg), p: goodShare(c) });
  const notes = (rows) => rows.map((x) => (x.n > 1 ? `${x.text} (${rt(lang, 'times', { n: x.n })})` : x.text));
  const block = (key, items) => { if (items.length) { p.subheading(rt(lang, key)); p.list(items); } };
  p.heading(rt(lang, 's32'), 60);
  block('top_criteria', top.slice(0, 3).map(crit));
  block('from_strengths', notes(a.strengths));
  block('best', a.best.map((b) => rt(lang, 'best_item', { ...b, avg: score(b.avg), topic: b.topic ? rt(lang, 'best_topic', b) : '' })));
  p.heading(rt(lang, 's33'), 60);
  block('low_criteria', top.slice(-3).reverse().map(crit));
  block('from_recs', notes(a.recommendations));
  const { behind } = planTotals(a.plan);
  if (behind.length) { p.doc.y += 4; p.list([rt(lang, 'behind', { n: behind.length, t: a.plan.length, names: nameList(behind.map((x) => x.name), lang) })]); }
}

/** @param overdue просроченные листы по тому же фильтру */
export async function renderReportPdf({ a, f, tr, lang, overdue }) {
  const doc = newDoc({ Title: t(lang, 'report_title') });
  const p = painter(doc);
  const L = (o) => o?.[lang] ?? o?.ru ?? '—';
  const n = (v) => (v ?? '—');

  const range = f.dateFrom || f.dateTo ? `${f.dateFrom ? d10(f.dateFrom) : '…'} – ${f.dateTo ? d10(f.dateTo) : '…'}` : '';
  const period = [a.periodLabel, range].filter(Boolean).join(', ') || t(lang, 'all');
  p.text(t(lang, 'report_title'), X, 40, { w: FULL, size: 17, bold: true });
  p.text(`${t(lang, 'period')}: ${period}   ·   ${t(lang, 'created')}: ${localDay()}`, X, doc.y + 3, { w: FULL, size: 8.5, color: MUTED });
  doc.y += 10;
  kpis(p, [
    { label: t(lang, 'total_visits'), value: a.total },
    { label: `${t(lang, 'coverage')}: ${a.coverage.covered}/${a.coverage.teachers}`, value: a.coverage.teachers ? `${pct(a.coverage.covered, a.coverage.teachers)}%` : '—' },
    { label: t(lang, 'pending_count'), value: a.timing.pending },
    { label: t(lang, 'overdue_count'), value: a.timing.overdue },
    { label: t(lang, 'avg_confirm_days'), value: n(a.timing.avgConfirmDays) },
  ]);

  generalInfo(p, a, lang);
  if (a.total) {
    quantities(p, a, lang, tr, L);
    quality(p, a, lang, tr, L);
    p.heading(rt(lang, 's4'));
    p.list(conclusions(a, lang, tr), { numbered: true });
    p.heading(rt(lang, 's5'));
    p.paragraph(rt(lang, 'p_note'), { size: 7.5, color: MUTED });
    p.list(proposals(a, lang), { numbered: true });
  } else {
    p.doc.y += 8;
    p.paragraph(t(lang, 'no_items'));
  }

  p.heading(rt(lang, 'app', { title: `${t(lang, 'plan')} (${a.planLabel})` }), 60);
  table(p, [
    { title: t(lang, 'full_name'), w: 150 }, { title: t(lang, 'department'), w: 145 },
    { title: t(lang, 'conducted'), w: 97 }, { title: t(lang, 'received'), w: 97 }, { title: '✓', w: FULL - 489, align: 'center' },
  ], a.plan.map((x) => [x.name, L(x.department), meter(p, x.conducted, x.normConduct), meter(p, x.received, x.normReceive), x.done ? '✓' : '']), t(lang, 'no_items'));

  matrixBlock(p, a, lang);

  p.heading(rt(lang, 'app', { title: t(lang, 'need_revisit') }), 60);
  table(p, [
    { title: t(lang, 'number'), w: 100 }, { title: t(lang, 'date'), w: 75 }, { title: t(lang, 'observed'), w: 135 },
    { title: t(lang, 'observer'), w: 135 }, { title: t(lang, 'conclusion'), w: FULL - 445 },
  ], a.revisit.map((r) => [r.number, d10(r.date), r.observedName, r.observerName, r.conclusion]), t(lang, 'no_items'));

  p.heading(rt(lang, 'app', { title: t(lang, 'overdue_count') }), 60);
  table(p, [
    { title: t(lang, 'number'), w: 100 }, { title: t(lang, 'observer'), w: 150 }, { title: t(lang, 'observed'), w: 150 }, { title: t(lang, 'due'), w: FULL - 400 },
  ], overdue.map((s) => [s.number, s.observerName, s.observedName, s.dueAt ? localDay(s.dueAt) : '']), t(lang, 'no_items'));

  footers(p, t(lang, 'report_title'));
  return toBuffer(doc);
}
