// Помощники шаблонов: даты, инициалы, иконки, тексты формы. Возвращают строки без HTML, кроме icon().
import { TRANSLATIONS } from './domain/formTemplate.js';
import { localDay, localDateTime } from './localTime.js';

const PATHS = {
  out: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H10a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.500 4H14a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/>',
  in: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  list: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9.500h16M4 14.500h16M9.500 9.500V20"/>',
  chart: '<path d="M4 20h16M7 16v-5M12 16V6M17 16v-8"/>',
  doc: '<path d="M6 3.500h8L18.500 8v12.500H6z"/><path d="M14 3.500V8h4.500M9 13h6M9 16.500h6"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  bell: '<path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6M10 19.500a2.200 2.200 0 0 0 4 0"/>',
  exit: '<path d="M10 4H5v16h5M14.500 8l4 4-4 4M18 12H9.500"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
};

export const viewHelpers = {
  icon: (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] ?? ''}</svg>`,
  /** 15.12.2026 — дата без времени (день посещения, границы периода) */
  fd: (d) => (d ? new Date(d).toISOString().slice(0, 10).split('-').reverse().join('.') : ''),
  /** 15.12.2026 — местный день момента времени (срок ответа) */
  fdl: (d) => (d ? viewHelpers.fd(localDay(d)) : ''),
  /** 15.12.2026 14:05 — местное время */
  fdt: (d) => (d ? `${viewHelpers.fdl(d)} ${localDateTime(d).slice(11, 16)}` : ''),
  localDay,
  localDateTime,
  initials: (name) => String(name ?? '').replace(/\(.*\)/, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0] ?? '').join('').toUpperCase(),
  formText: (lang) => TRANSLATIONS[lang] ?? TRANSLATIONS.ru,
};
