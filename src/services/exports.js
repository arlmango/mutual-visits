// Выгрузки: реестр → XLSX, аналитика → XLSX, пакет листов → ZIP, общий отчёт → PDF + XLSX.
import ExcelJS from 'exceljs';
import { ZipArchive } from 'archiver';
import { getDb } from '../db/client.js';
import { ALL_CRITERIA, STRUCTURE } from '../domain/formTemplate.js';
import { t } from '../domain/i18n.js';
import { isOverdue } from '../domain/workflow.js';
import { buildMatch } from './filters.js';
import { computeAnalytics } from './analytics.js';
import { renderForLang } from './documents.js';
import { newDoc, toBuffer } from './pdf.js';
import { publishedTemplate } from './sheets.js';
import { localDay } from '../localTime.js';

const d10 = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

function sheetWithHeader(wb, name, header, rows) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.addRow(header).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((c) => { c.width = 18; });
  return ws;
}

async function registryCursor(f, user) {
  return getDb().collection('sheets').find(await buildMatch(f, user)).sort({ 'general.date': -1, number: -1 }).allowDiskUse();
}

/** limit = 0 — все листы: выгрузка не должна молча терять строки. */
export async function registryRows(f, user, limit = 0, skip = 0) {
  return (await registryCursor(f, user)).skip(skip).limit(limit).toArray();
}

export async function registryXlsx(f, user, lang) {
  const rows = await registryRows(f, user);
  const depts = new Map((await getDb().collection('departments').find().toArray()).map((d) => [String(d._id), d.name[lang]]));
  const wb = new ExcelJS.Workbook();
  sheetWithHeader(wb, t(lang, 'registry'), [
    t(lang, 'number'), t(lang, 'date'), t(lang, 'observer'), t(lang, 'observed'), t(lang, 'department'),
    t(lang, 'status'), t(lang, 'overdue'), t(lang, 'lesson_type'), t(lang, 'lang'), t(lang, 'conclusion'), ...ALL_CRITERIA,
  ], rows.map((s) => [
    s.number, d10(s.general?.date), s.observerName, s.observedName, depts.get(String(s.departmentId)) ?? '',
    t(lang, `st_${s.status}`), isOverdue(s) ? '✓' : '', s.general?.lessonType ?? '', s.lang.toUpperCase(), s.conclusion ?? '',
    ...ALL_CRITERIA.map((c) => s.scores?.[c] ?? ''),
  ]));
  return wb.xlsx.writeBuffer();
}

/** Данные под каждым графиком дашборда — отдельный лист XLSX. */
export async function analyticsXlsx(a, lang, tr) {
  const wb = new ExcelJS.Workbook();
  const L = (o) => o?.[lang] ?? o?.ru ?? '—';
  sheetWithHeader(wb, 'byMonth', [t(lang, 'date'), t(lang, 'total_visits')], a.byMonth.map((x) => [x._id, x.n]));
  sheetWithHeader(wb, 'byDept', [t(lang, 'department'), t(lang, 'total_visits')], a.byDept.map((x) => [L(x.name), x.n]));
  sheetWithHeader(wb, 'plan', [t(lang, 'full_name'), t(lang, 'department'), t(lang, 'conducted'), t(lang, 'norm_conduct'), t(lang, 'received'), t(lang, 'norm_receive')],
    a.plan.map((p) => [p.name, L(p.department), p.conducted, p.normConduct, p.received, p.normReceive]));
  sheetWithHeader(wb, 'coverage', [t(lang, 'department'), t(lang, 'users'), t(lang, 'coverage')],
    a.coverage.byDept.map((c) => [L(c.name), c.total, c.covered]));
  sheetWithHeader(wb, 'sections', ['section', t(lang, 'section_avg')], a.sections.map((s) => [tr.sections[s.code], s.avg]));
  sheetWithHeader(wb, 'criteria', ['code', t(lang, 'name'), t(lang, 'section_avg'), '0', '1', '2', '3'],
    a.criteria.map((c) => [c.code, tr.criteria[c.code], c.avg, ...c.dist]));
  sheetWithHeader(wb, 'conclusions', ['code', t(lang, 'name'), 'n'], Object.entries(a.conclusions).map(([k, v]) => [k, tr.conclusions[k], v]));
  sheetWithHeader(wb, 'engagement', ['code', t(lang, 'name'), 'n'], Object.entries(a.engagement).map(([k, v]) => [k, tr.engagementLevels[k], v]));
  sheetWithHeader(wb, 'activities', ['code', t(lang, 'name'), 'n'], Object.entries(a.activities).map(([k, v]) => [k, tr.activities[k], v]));
  sheetWithHeader(wb, 'practice', ['code', t(lang, 'name'), 'n'], Object.entries(a.practice).map(([k, v]) => [k, tr.practiceElements[k], v]));
  sheetWithHeader(wb, 'timing', [t(lang, 'pending_count'), t(lang, 'overdue_count'), t(lang, 'avg_confirm_days')], [[a.timing.pending, a.timing.overdue, a.timing.avgConfirmDays]]);
  sheetWithHeader(wb, 'matrix', [t(lang, 'observer'), t(lang, 'observed'), 'n'], a.matrix.map((m) => [m.observer, m.observed, m.n]));
  sheetWithHeader(wb, 'revisit', [t(lang, 'number'), t(lang, 'date'), t(lang, 'observed'), t(lang, 'observer'), t(lang, 'conclusion')],
    a.revisit.map((r) => [r.number, d10(r.date), r.observedName, r.observerName, r.conclusion]));
  return wb.xlsx.writeBuffer();
}

/** ZIP подтверждённых листов по фильтру реестра на выбранном языке. */
export async function zipSheets(f, user, lang, outStream) {
  // статус задаётся в запросе, а не фильтром после лимита — иначе старые подтверждённые листы выпадают
  const rows = !f.status || f.status === 'confirmed' ? await registryCursor({ ...f, status: 'confirmed' }, user) : [];
  let count = 0;
  const zip = new ZipArchive({ zlib: { level: 6 } });
  zip.pipe(outStream);
  for await (const s of rows) {
    if (outStream.destroyed) return count; // скачивание отменили — дальше формировать незачем
    zip.append(await renderForLang(s, lang), { name: `${s.number}-${lang}.pdf` });
    count += 1;
  }
  await zip.finalize();
  return count;
}

/** Общий отчёт: PDF-сводка + XLSX с данными по каждому листу и критерию (раздел 6.4). */
export async function buildReport(f, user, lang) {
  const a = await computeAnalytics(f, user);
  const tpl = await publishedTemplate();
  const tr = tpl.translations[lang];
  const L = (o) => o?.[lang] ?? o?.ru ?? '—';

  const doc = newDoc({ Title: t(lang, 'report_title') });
  const line = (s, bold = false) => doc.font(bold ? 'B' : 'R').text(s, { width: 515 });
  doc.font('B').fontSize(14).text(t(lang, 'report_title'), { align: 'center' }).fontSize(9).moveDown();
  const range = f.dateFrom || f.dateTo ? `   ${f.dateFrom ? d10(f.dateFrom) : '…'} – ${f.dateTo ? d10(f.dateTo) : '…'}` : '';
  line(`${t(lang, 'period')}: ${a.periodLabel ?? (range ? '' : t(lang, 'all'))}${range}`);
  line(`${t(lang, 'total_visits')}: ${a.total}`, true);
  line(`${t(lang, 'coverage')}: ${a.coverage.covered}/${a.coverage.teachers}`);
  line(`${t(lang, 'pending_count')}: ${a.timing.pending}; ${t(lang, 'overdue_count')}: ${a.timing.overdue}; ${t(lang, 'avg_confirm_days')}: ${a.timing.avgConfirmDays ?? '—'}`);
  doc.moveDown().font('B').fontSize(11).text(t(lang, 'avg_sections')).fontSize(9);
  for (const s of a.sections) line(`${tr.sections[s.code]}: ${s.avg ?? '—'}`);
  doc.moveDown().font('B').fontSize(11).text(t(lang, 'avg_criteria')).fontSize(9);
  for (const c of a.criteria) line(`${c.code} (${c.avg ?? '—'}; 0/1/2/3: ${c.dist.join('/')}) ${tr.criteria[c.code]}`);
  doc.moveDown().font('B').fontSize(11).text(t(lang, 'conclusions_dist')).fontSize(9);
  for (const [k, v] of Object.entries(a.conclusions)) line(`${k}: ${v} — ${tr.conclusions[k]}`);
  doc.moveDown().font('B').fontSize(11).text(`${t(lang, 'plan')} (${a.planLabel})`).fontSize(9);
  for (const p of a.plan) line(`${p.name} (${L(p.department)}): ${t(lang, 'conducted')} ${p.conducted}/${p.normConduct}, ${t(lang, 'received')} ${p.received}/${p.normReceive}${p.done ? ' ✓' : ''}`);
  doc.moveDown().font('B').fontSize(11).text(t(lang, 'need_revisit')).fontSize(9);
  for (const r of a.revisit) line(`${r.number} ${d10(r.date)} — ${r.observedName} (${r.conclusion})`);
  if (!a.revisit.length) line('—');
  const overdue = await registryRows({ ...f, status: 'overdue' }, user);
  doc.moveDown().font('B').fontSize(11).text(t(lang, 'overdue_count')).fontSize(9);
  for (const s of overdue) line(`${s.number} — ${s.observerName} → ${s.observedName}, ${t(lang, 'due')}: ${s.dueAt ? localDay(s.dueAt) : ''}`);
  if (!overdue.length) line('—');
  const pdf = await toBuffer(doc);

  const rows = await registryRows({ ...f, status: 'confirmed' }, user);
  const wb = new ExcelJS.Workbook();
  sheetWithHeader(wb, 'sheets', [
    t(lang, 'number'), t(lang, 'date'), t(lang, 'observer'), t(lang, 'observed'), t(lang, 'lesson_type'), t(lang, 'lang'),
    t(lang, 'engagement'), t(lang, 'conclusion'), ...ALL_CRITERIA,
    ...STRUCTURE.scoredSections.map((s) => `${s.code} avg`),
  ], rows.map((s) => [
    s.number, d10(s.general?.date), s.observerName, s.observedName, s.general?.lessonType, s.lang, s.engagement?.level, s.conclusion,
    ...ALL_CRITERIA.map((c) => s.scores?.[c]),
    ...STRUCTURE.scoredSections.map((sec) => Math.round((sec.criteria.reduce((x, c) => x + (s.scores?.[c] ?? 0), 0) / sec.criteria.length) * 100) / 100),
  ]));
  const crit = [];
  for (const s of rows) for (const c of ALL_CRITERIA) crit.push([s.number, c, tr.criteria[c], s.scores?.[c]]);
  sheetWithHeader(wb, 'criteria', [t(lang, 'number'), 'code', t(lang, 'name'), 'score'], crit);
  sheetWithHeader(wb, 'plan', [t(lang, 'full_name'), t(lang, 'conducted'), t(lang, 'norm_conduct'), t(lang, 'received'), t(lang, 'norm_receive')],
    a.plan.map((p) => [p.name, p.conducted, p.normConduct, p.received, p.normReceive]));
  const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
  return { pdf, xlsx, summary: { total: a.total, sheets: rows.length } };
}
