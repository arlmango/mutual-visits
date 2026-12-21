// Срок согласования в рабочих днях (суббота и воскресенье — выходные;
// праздничные дни можно передать списком дат YYYY-MM-DD).

export function addBusinessDays(start, days, holidays = []) {
  const set = new Set(holidays);
  const d = new Date(start);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !set.has(d.toISOString().slice(0, 10))) left -= 1;
  }
  return d;
}
