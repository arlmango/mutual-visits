// Генерация PDF листа наблюдения на языке шаблона (PDFKit + шрифт DejaVu Sans,
// который корректно выводит казахские ә, ғ, қ, ң, ө, ұ, ү, һ, і).
import { createRequire } from 'node:module';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { STRUCTURE } from '../domain/formTemplate.js';
import { t } from '../domain/i18n.js';

const require = createRequire(import.meta.url);
const FONT_DIR = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
export const FONT = path.join(FONT_DIR, 'DejaVuSans.ttf');
export const FONT_BOLD = path.join(FONT_DIR, 'DejaVuSans-Bold.ttf');

const BOX_ON = '☒';
const BOX_OFF = '☐';
const box = (on) => (on ? BOX_ON : BOX_OFF);

export function newDoc(info = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info, bufferPages: true });
  doc.registerFont('R', FONT);
  doc.registerFont('B', FONT_BOLD);
  doc.font('R').fontSize(9);
  return doc;
}

export function toBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

const W = () => 595.28 - 80;

function ensureSpace(doc, h) {
  if (doc.y + h > doc.page.height - 50) doc.addPage();
}

function heading(doc, text) {
  ensureSpace(doc, 30);
  doc.moveDown(0.5).font('B').fontSize(10.5).text(text, 40, doc.y, { width: W() }).moveDown(0.2).font('R').fontSize(9);
}

/** Строка таблицы из колонок [{ text, width, bold, align }]. */
function row(doc, cols, { pad = 3 } = {}) {
  const heights = cols.map((c) => doc.font(c.bold ? 'B' : 'R').heightOfString(c.text || ' ', { width: c.width - 2 * pad }));
  const h = Math.max(...heights) + 2 * pad;
  ensureSpace(doc, h);
  const y = doc.y;
  let x = 40;
  for (const c of cols) {
    doc.rect(x, y, c.width, h).lineWidth(0.5).strokeColor('#999').stroke();
    doc.font(c.bold ? 'B' : 'R').fillColor('#000').text(c.text || '', x + pad, y + pad, { width: c.width - 2 * pad, align: c.align ?? 'left' });
    x += c.width;
  }
  doc.x = 40;
  doc.y = y + h;
}

function fmtDate(d) {
  return d ? new Date(d).toISOString().slice(0, 10) : '';
}

function fmtDateTime(d) {
  return d ? new Date(d).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '';
}

/**
 * @param o.sheet       документ листа
 * @param o.tr          переводы шаблона на языке документа
 * @param o.lang        язык документа
 * @param o.observedName / o.observerName
 * @param o.variant     'original' (подписываемый оригинал) | 'print' (со штампами) | 'translation'
 * @param o.signatures  подписи для штампов (variant != original)
 * @param o.verifyUrl   ссылка для QR
 * @param o.legal       false — демо-подписи
 */
export async function renderSheetPdf(o) {
  const { sheet, tr, lang } = o;
  const doc = newDoc({ Title: `${sheet.number} — ${tr.title}`, Author: 'Mutual visits system' });
  const full = W();

  doc.font('B').fontSize(13).text(tr.title.toUpperCase(), { align: 'center', width: full });
  doc.font('R').fontSize(9).text(`${sheet.number}  ·  v${sheet.templateVersion}  ·  ${sheet.lang.toUpperCase()}`, { align: 'center', width: full });
  if (o.variant === 'translation') {
    doc.moveDown(0.3).font('B').fillColor('#8a1c1c')
      .text(t(lang, 'translation_note', { lang: t(lang, `lang_name_${sheet.lang}`) }), { align: 'center', width: full })
      .fillColor('#000').font('R');
  }
  if (o.variant !== 'original' && o.legal === false) {
    doc.moveDown(0.2).font('B').fillColor('#b45309').text(t(lang, 'demo_badge'), { align: 'center', width: full }).fillColor('#000').font('R');
  }

  const g = sheet.general ?? {};
  const f = tr.fields;
  heading(doc, tr.sections.S1);
  const L = 190;
  const lt = STRUCTURE.lessonTypes.map((c) => `${box(g.lessonType === c)} ${tr.lessonTypes[c]}`).join('   ');
  for (const [label, value] of [
    [f.teacher, o.observedName],
    [f.date, fmtDate(g.date)],
    [f.discipline, g.discipline],
    [f.group, g.group],
    [f.students, `${g.enrolled ?? ''} / ${g.present ?? ''}`],
    [f.lessonType, lt],
    [f.room, g.room],
    [f.time, g.timeFrom || g.timeTo ? `${g.timeFrom ?? ''} – ${g.timeTo ?? ''}` : ''],
    [f.topic, g.topic],
  ]) row(doc, [{ text: label, width: L, bold: true }, { text: value ?? '', width: full - L }]);

  const p = sheet.purpose ?? {};
  heading(doc, tr.sections.S2);
  doc.font('B').text(`${f.purpose}:`, { continued: false }).font('R').text(p.text || '—', { width: full });
  doc.moveDown(0.2).text(STRUCTURE.visitTypes.map((c) => `${box(p.visitType === c)} ${tr.visitTypes[c]}${c === 'other' && p.visitType === 'other' && p.otherText ? `: ${p.otherText}` : ''}`).join('   '), { width: full });
  doc.moveDown(0.3).font('B').text(`${f.scale}: `, { continued: true }).font('R')
    .text(STRUCTURE.scale.map((s) => `${s} – ${tr.scale[s]}`).join('; '), { width: full });

  const C = 26;
  for (const [sec, code] of [['S3', 'S3'], ['S4', 'S4'], ['S6', 'S6']]) {
    if (sec === 'S6') renderEngagement(doc, sheet, tr, full);
    heading(doc, tr.sections[sec]);
    row(doc, [{ text: f.criterion, width: full - 4 * C, bold: true }, ...STRUCTURE.scale.map((s) => ({ text: String(s), width: C, bold: true, align: 'center' }))]);
    const crit = STRUCTURE.scoredSections.find((s) => s.code === code).criteria;
    for (const c of crit) {
      const v = sheet.scores?.[c];
      row(doc, [{ text: `${c}. ${tr.criteria[c]}`, width: full - 4 * C }, ...STRUCTURE.scale.map((s) => ({ text: box(v === s), width: C, align: 'center' }))]);
    }
  }

  for (const [sec, key] of [['S7', 'strengths'], ['S8', 'recommendations']]) {
    heading(doc, tr.sections[sec]);
    (sheet[key] ?? []).forEach((s, i) => doc.text(`${i + 1}. ${s || '—'}`, { width: full }));
  }

  heading(doc, tr.sections.S9);
  for (const c of STRUCTURE.conclusions) doc.text(`${box(sheet.conclusion === c)} ${tr.conclusions[c]}`, { width: full });

  if (o.variant !== 'original' && sheet.observedComment) {
    heading(doc, t(lang, 'observed_comment'));
    doc.text(sheet.observedComment, { width: full });
  }

  doc.moveDown(1);
  if (o.variant === 'original') {
    ensureSpace(doc, 40);
    doc.text(`${f.observerSignature}: ЭЦП / CMS (CAdES)        ${f.teacherSignature}: ЭЦП / CMS (CAdES)`, { width: full });
  } else {
    await renderStamps(doc, o, f, lang);
  }
  return toBuffer(doc);
}

function renderEngagement(doc, sheet, tr, full) {
  const e = sheet.engagement ?? {};
  heading(doc, tr.sections.S5);
  doc.font('B').text(`${tr.sections.S5_1}: `, { continued: true }).font('R')
    .text(STRUCTURE.engagementLevels.map((c) => `${box(e.level === c)} ${tr.engagementLevels[c]}`).join('  '), { width: full });
  doc.font('B').text(`${tr.fields.activities}: `, { continued: true }).font('R')
    .text(STRUCTURE.activities.map((c) => `${box(e.activities?.includes(c))} ${tr.activities[c]}${c === 'other' && e.activitiesOther ? `: ${e.activitiesOther}` : ''}`).join('  '), { width: full });
  doc.moveDown(0.3).font('B').text(tr.sections.S5_2, { width: full }).font('R');
  doc.font('B').text(`${tr.fields.practice}: `, { continued: true }).font('R')
    .text(STRUCTURE.practiceElements.map((c) => `${box(sheet.practice?.includes(c))} ${tr.practiceElements[c]}`).join('  '), { width: full });
}

async function renderStamps(doc, o, f, lang) {
  const sigs = (o.signatures ?? []).filter((s) => s.status === 'valid');
  ensureSpace(doc, 150);
  const y0 = doc.y;
  const bw = 200;
  let x = 40;
  for (const s of sigs) {
    const label = s.role === 'observer' ? f.observerSignature : f.teacherSignature;
    const lines = [
      label,
      s.certCommonName || s.signerName,
      `${t(lang, 'iin')}: ${s.certIinMasked ?? ''}`,
      `${t(lang, 'cert_serial')}: ${s.certSerial}`,
      `${t(lang, 'signed_at')}: ${fmtDateTime(s.tspTime ?? s.signedAt)}`,
      s.legal ? `CMS / CAdES + TSP${s.ocsp ? `, OCSP: ${s.ocsp}` : ''}` : t(lang, 'demo_badge'),
    ];
    doc.rect(x, y0, bw, 92).lineWidth(1).strokeColor(s.legal ? '#1d4ed8' : '#b45309').stroke();
    let y = y0 + 5;
    lines.forEach((l, i) => {
      doc.font(i === 0 ? 'B' : 'R').fontSize(8).fillColor('#000').text(l, x + 6, y, { width: bw - 12 });
      y = doc.y + 1;
    });
    x += bw + 10;
  }
  if (o.verifyUrl) {
    const png = await QRCode.toBuffer(o.verifyUrl, { margin: 1, width: 180 });
    doc.image(png, 40 + 2 * (bw + 10), y0, { width: 92, height: 92 });
  }
  doc.fontSize(9).font('R');
  doc.x = 40;
  doc.y = y0 + 100;
  if (o.verifyUrl) doc.fontSize(7).fillColor('#555').text(o.verifyUrl, { width: W() }).fillColor('#000').fontSize(9);
}
