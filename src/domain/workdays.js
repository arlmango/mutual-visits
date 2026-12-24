// Срок согласования в рабочих днях (суббота и воскресенье — выходные;
// праздничные дни можно передать списком дат YYYY-MM-DD). dayOf — календарный день
// момента времени: по умолчанию UTC, приложение передаёт местный.

export function addBusinessDays(start, days, holidays = [], dayOf = (d) => d.toISOString().slice(0, 10)) {
  const set = new Set(holidays);
  const d = new Date(start);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = dayOf(d);
    const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6 && !set.has(day)) left -= 1;
  }
  return d;
}
