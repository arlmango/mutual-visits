// Выводы и предложения общего отчёта. Каждая строка следует из чисел отчёта:
// того, чего нет в листах (причин, мероприятий), здесь не придумывается.
import { rt } from '../domain/reportTexts.js';

export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const score = (v) => (v == null ? '—' : v.toFixed(2));
/** Доля оценок 2 и 3 по критерию. */
export const goodShare = (c) => pct(c.dist[2] + c.dist[3], c.n);

/** План: посещения сверх личной нормы не закрывают чужой долг. */
export function planTotals(plan) {
  const sum = (fn) => plan.reduce((s, p) => s + fn(p), 0);
  return {
    planned: sum((p) => p.normConduct), held: sum((p) => p.conducted), counted: sum((p) => Math.min(p.conducted, p.normConduct)),
    behind: plan.filter((p) => p.conducted < p.normConduct),
  };
}

/** Критерии от высокого балла к низкому. */
export const ranked = (a) => a.criteria.filter((c) => c.avg != null).sort((x, y) => y.avg - x.avg || goodShare(y) - goodShare(x));

export function nameList(names, lang, max = 12) {
  const shown = names.slice(0, max).join(', ');
  return names.length > max ? `${shown} ${rt(lang, 'more', { n: names.length - max })}` : shown;
}

export function conclusions(a, lang, tr) {
  const plan = planTotals(a.plan);
  const crit = (c) => ({ code: c.code, avg: score(c.avg), text: tr.criteria[c.code].replace(/\.$/, '') });
  const top = ranked(a);
  const out = [];
  if (a.coverage.teachers) out.push(rt(lang, 'f_coverage', { a: a.coverage.covered, b: a.coverage.teachers, p: pct(a.coverage.covered, a.coverage.teachers) }));
  if (plan.planned) out.push(rt(lang, 'f_plan', { a: plan.counted, b: plan.planned, p: pct(plan.counted, plan.planned) }));
  out.push(rt(lang, 'f_ok', { n: a.conclusions.C1, t: a.total, p: pct(a.conclusions.C1, a.total) }));
  if (top.length) out.push(rt(lang, 'f_strong', crit(top[0])), rt(lang, 'f_weak', crit(top.at(-1))));
  if (a.revisit.length) out.push(rt(lang, 'f_revisit', { n: a.revisit.length }));
  if (a.timing.overdue) out.push(rt(lang, 'f_overdue', { n: a.timing.overdue }));
  return out;
}

export function proposals(a, lang) {
  if (!a.total) return [];
  const { behind } = planTotals(a.plan);
  const unseen = a.coverage.teachers - a.coverage.covered;
  const low = ranked(a).slice(-3).reverse();
  const best = [...new Set(a.best.map((b) => b.name))];
  const out = [];
  if (behind.length) out.push(rt(lang, 'p_plan', { n: behind.length }));
  if (unseen > 0) out.push(rt(lang, 'p_cover', { n: unseen }));
  if (low.length) out.push(rt(lang, 'p_seminar', { codes: low.map((c) => c.code).join(', ') }));
  if (best.length) out.push(rt(lang, 'p_share', { names: best.join(', ') }));
  if (a.revisit.length) out.push(rt(lang, 'p_revisit', { n: a.revisit.length }));
  if (a.timing.overdue) out.push(rt(lang, 'p_overdue', { n: a.timing.overdue }));
  return out.length ? out : [rt(lang, 'p_none')];
}
