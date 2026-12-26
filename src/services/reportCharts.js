// Рисование отчёта в PDF: полосы, столбцы, показатели и таблицы векторами PDFKit.
export const X = 40;
export const FULL = 595.28 - 80;
const GAP = 19;
const HALF = (FULL - GAP) / 2;
const BOTTOM = 842 - 50;
export const INK = '#14261f';
export const MUTED = '#52655e';
export const LINE = '#d9e2dd';
const TINT = '#e6f1ec';
const BAR = '#008766';
export const SCALE = ['#7fbca7', '#4c9c84', '#1c7a62', '#0d4a3b']; // шкала 0–3, те же цвета, что на сайте
export const SCALE_INK = [INK, INK, '#fff', '#fff'];

/** Инструменты рисования, привязанные к документу. */
export function painter(doc) {
  const text = (s, x, y, { w, size = 8.5, bold = false, color = INK, align = 'left' } = {}) => {
    doc.font(bold ? 'B' : 'R').fontSize(size).fillColor(color).text(String(s), x, y, { width: w, align });
  };
  const height = (s, w, size = 8.5, bold = false) => doc.font(bold ? 'B' : 'R').fontSize(size).heightOfString(String(s), { width: w });
  const ensure = (h) => { if (doc.y + h > BOTTOM) doc.addPage(); };
  /** Полоса от нулевой линии: скруглён только конец с данными. */
  const bar = (x, y, w, h, color = BAR) => {
    if (w <= 0) return;
    const r = Math.min(2.5, w, h / 2);
    doc.path(`M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z`).fill(color);
  };
  const rule = (y, x = X, w = FULL) => doc.moveTo(x, y).lineTo(x + w, y).lineWidth(0.5).strokeColor(LINE).stroke();
  /** Заголовок раздела не остаётся внизу страницы без содержимого (need — высота первой части). */
  const heading = (s, need = 40) => {
    ensure(need + 34);
    if (doc.y > 60) doc.y += 14;
    text(s, X, doc.y, { w: FULL, size: 11.5, bold: true });
    doc.y += 5;
  };
  const subheading = (s, need = 24) => {
    ensure(need + 22);
    text(s, X, doc.y + 8, { w: FULL, size: 9.5, bold: true });
    doc.y += 3;
  };
  const paragraph = (s, opts = {}) => {
    ensure(height(s, FULL, 8.5) + 3);
    text(s, X, doc.y, { w: FULL, ...opts });
    doc.y += 3;
  };
  /** Список: маркер или номер, длинный пункт не рвётся между страницами. */
  const list = (items, { numbered = false } = {}) => {
    const indent = numbered ? 16 : 12;
    items.forEach((s, i) => {
      ensure(height(s, FULL - indent, 9) + 3);
      const { y } = doc;
      if (numbered) text(`${i + 1}.`, X, y, { w: indent, size: 9 });
      else doc.circle(X + 3, y + 5.5, 1.8).fill(BAR);
      text(s, X + indent, y, { w: FULL - indent, size: 9 });
      doc.y += 3;
    });
    doc.x = X;
  };
  return { doc, text, height, ensure, bar, rule, heading, subheading, paragraph, list };
}

/** Горизонтальные полосы с подписью и числом. Возвращает { height, draw(x, y) }. */
export function hbars(p, title, items, { w = HALF, max, format = String, labelShare = 0.46, valueW = 40 } = {}) {
  const labelW = w * labelShare;
  const plotW = w - labelW - valueW;
  const top = Math.max(max ?? 0, ...items.map((i) => i.n ?? 0)) || 1;
  const rows = items.map((i) => ({ ...i, h: Math.max(p.height(i.label, labelW - 6, 8), 10) + 6 }));
  const titleH = title ? p.height(title, w, 9.5, true) + 6 : 0;
  return {
    height: titleH + rows.reduce((s, r) => s + r.h, 0),
    draw(x, y0) {
      let y = y0;
      if (title) { p.text(title, x, y, { w, size: 9.5, bold: true }); y += titleH; }
      const start = y;
      for (const r of rows) {
        const mid = y + r.h / 2;
        p.text(r.label, x, mid - p.height(r.label, labelW - 6, 8) / 2, { w: labelW - 6, size: 8 });
        const len = (plotW * (r.n ?? 0)) / top;
        p.bar(x + labelW, mid - 4.5, len, 9);
        p.text(r.value ?? (r.n == null ? '—' : format(r.n)), x + labelW + len + 4, mid - 5, { w: valueW, size: 8, bold: true });
        y += r.h;
      }
      p.doc.moveTo(x + labelW, start).lineTo(x + labelW, y).lineWidth(0.7).strokeColor('#b9c7c0').stroke();
    },
  };
}

/** Столбцы по месяцам. Число над каждым столбцом, поэтому ось значений не нужна. */
export function columns(p, title, items, { w = HALF, plotH = 105 } = {}) {
  const titleH = p.height(title, w, 9.5, true) + 6;
  return {
    height: titleH + plotH + 16,
    draw(x, y0) {
      p.text(title, x, y0, { w, size: 9.5, bold: true });
      const base = y0 + titleH + plotH;
      const top = Math.max(1, ...items.map((i) => i.n));
      const step = w / Math.max(items.length, 1);
      const bw = Math.min(24, step * 0.6);
      const every = Math.ceil(34 / step); // подписи не налезают друг на друга
      items.forEach((it, i) => {
        const cx = x + step * (i + 0.5);
        const h = ((plotH - 14) * it.n) / top;
        const r = Math.min(3, h);
        if (h > 0) p.doc.path(`M${cx - bw / 2},${base} V${base - h + r} Q${cx - bw / 2},${base - h} ${cx - bw / 2 + r},${base - h} H${cx + bw / 2 - r} Q${cx + bw / 2},${base - h} ${cx + bw / 2},${base - h + r} V${base} Z`).fill(BAR);
        if (step >= 14) p.text(it.n, cx - 15, base - h - 11, { w: 30, size: 8, bold: true, align: 'center' });
        if (i % every === 0) p.text(it.label, cx - 22, base + 4, { w: 44, size: 7, color: MUTED, align: 'center' });
      });
      p.rule(base, x, w);
    },
  };
}

/** Блоки рядом: общая высота — по самому высокому. */
export function sideBySide(p, left, right) {
  const h = Math.max(left.height, right?.height ?? 0);
  p.ensure(h + 16);
  const y = p.doc.y + (p.doc.y > 60 ? 14 : 0);
  left.draw(X, y);
  right?.draw(X + HALF + GAP, y);
  p.doc.x = X;
  p.doc.y = y + h;
}

export function kpis(p, items) {
  const w = (FULL - (items.length - 1) * 8) / items.length;
  const labelH = Math.max(...items.map((i) => p.height(i.label, w - 16, 7)));
  const h = labelH + 38;
  const y = p.doc.y;
  items.forEach((it, i) => {
    const x = X + i * (w + 8);
    p.doc.roundedRect(x, y, w, h, 5).fill(TINT);
    p.text(it.value, x + 8, y + 7, { w: w - 16, size: 16, bold: true });
    p.text(it.label, x + 8, y + 30, { w: w - 16, size: 7, color: MUTED });
  });
  p.doc.x = X;
  p.doc.y = y + h;
}

/** Таблица с переносом шапки на новую страницу. Ячейка — строка или функция рисования (x, y, w, h). */
export function table(p, cols, rows, emptyText) {
  const head = () => {
    const h = Math.max(...cols.map((c) => p.height(c.title, c.w - 8, 7.5, true))) + 8;
    const y = p.doc.y;
    p.doc.rect(X, y, FULL, h).fill(TINT);
    let x = X;
    for (const c of cols) { p.text(c.title, x + 4, y + 4, { w: c.w - 8, size: 7.5, bold: true, align: c.align }); x += c.w; }
    p.doc.y = y + h;
  };
  if (!rows.length) { p.text(emptyText, X, p.doc.y, { w: FULL, color: MUTED }); return; }
  head();
  for (const r of rows) {
    const h = Math.max(...cols.map((c, i) => (typeof r[i] === 'function' ? 10 : p.height(r[i] || ' ', c.w - 8, 8)))) + 7;
    if (p.doc.y + h > BOTTOM) { p.doc.addPage(); head(); }
    const y = p.doc.y;
    let x = X;
    cols.forEach((c, i) => {
      if (typeof r[i] === 'function') r[i](x, y, c.w, h);
      else p.text(r[i] ?? '', x + 4, y + (h - p.height(r[i] || ' ', c.w - 8, 8)) / 2, { w: c.w - 8, size: 8, align: c.align });
      x += c.w;
    });
    p.doc.x = X;
    p.doc.y = y + h;
    p.rule(p.doc.y);
  }
}

/** Ячейка плана: сколько сделано из нормы, полоской и числом. */
export const meter = (p, n, norm) => (x, y, w, h) => {
  const track = w - 46;
  const mid = y + h / 2;
  p.doc.rect(x + 4, mid - 3.5, track, 7).fill(LINE);
  p.bar(x + 4, mid - 3.5, norm ? track * Math.min(n / norm, 1) : 0, 7);
  p.text(`${n} / ${norm}`, x + track + 9, mid - 5, { w: 36, size: 8 });
};

export function footers(p, left) {
  const { start, count } = p.doc.bufferedPageRange();
  for (let i = start; i < start + count; i += 1) {
    p.doc.switchToPage(i);
    p.doc.page.margins.bottom = 0; // иначе PDFKit добавит страницу
    p.text(left, X, 812, { w: FULL - 60, size: 7, color: MUTED });
    p.text(`${i + 1} / ${count}`, X + FULL - 60, 812, { w: 60, size: 7, color: MUTED, align: 'right' });
  }
}
