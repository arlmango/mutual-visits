// Графики дашборда (Chart.js). Данные приходят в data-атрибутах (CSP без inline-скриптов).
// Каждый график выгружается в PNG; данные под ним — в XLSX (кнопка на странице).
(function () {
  if (!window.Chart) return;
  const series = ['#008766', '#c27c00']; // различимы при дальтонизме
  const ordinal = ['#7fbca7', '#4c9c84', '#1c7a62', '#0d4a3b']; // шкала 0–3: светлее → темнее
  const ink = '#52655e';
  Object.assign(window.Chart.defaults, { color: ink, borderColor: '#e4eae7' });
  window.Chart.defaults.font.family = "'Golos Text Variable', sans-serif";
  window.Chart.defaults.font.size = 12;

  // длинные подписи переносим по словам (массив строк = многострочная подпись)
  const wrap = (label) => {
    const text = String(label);
    if (text.length <= 28) return text;
    const lines = [''];
    text.split(' ').forEach((w) => {
      if (`${lines[lines.length - 1]} ${w}`.trim().length > 28) lines.push(w);
      else lines[lines.length - 1] = `${lines[lines.length - 1]} ${w}`.trim();
    });
    return lines.filter(Boolean);
  };
  // белый фон, чтобы PNG читался и вне страницы
  const whiteBg = {
    id: 'whiteBg',
    beforeDraw(c) { c.ctx.save(); c.ctx.fillStyle = '#fff'; c.ctx.fillRect(0, 0, c.width, c.height); c.ctx.restore(); },
  };

  function draw(cv) {
    const cfg = JSON.parse(cv.dataset.chart);
    const colors = cfg.ordinal ? ordinal : series;
    const datasets = cfg.datasets.map((d, i) => ({
      backgroundColor: colors[i % colors.length],
      borderColor: '#fff',
      borderWidth: cfg.stacked ? 1 : 0,
      borderRadius: cfg.stacked ? 0 : 4,
      maxBarThickness: 24,
      ...d,
    }));
    const valueAxis = { stacked: !!cfg.stacked, beginAtZero: true, max: cfg.max, border: { display: false }, ticks: { precision: cfg.max ? 1 : 0, maxTicksLimit: 6 } };
    const categoryAxis = { stacked: !!cfg.stacked, grid: { display: false }, ticks: { autoSkip: false } };
    const chart = new window.Chart(cv, {
      type: cfg.type,
      data: { labels: cfg.labels.map(wrap), datasets },
      plugins: [whiteBg],
      options: {
        animation: false,
        maintainAspectRatio: false,
        indexAxis: cfg.horizontal ? 'y' : 'x',
        interaction: { mode: 'index', intersect: false, axis: cfg.horizontal ? 'y' : 'x' },
        plugins: {
          legend: { display: datasets.length > 1, position: 'top', align: 'start', labels: { boxWidth: 10, boxHeight: 10 } },
          tooltip: {
            backgroundColor: '#12382f', padding: 10, cornerRadius: 8,
            callbacks: cfg.hints ? { afterTitle: (items) => wrap(cfg.hints[items[0].dataIndex]) } : {},
          },
        },
        scales: cfg.horizontal ? { x: valueAxis, y: categoryAxis } : { x: categoryAxis, y: valueAxis },
      },
    });
    const btn = document.querySelector(`[data-png="${cv.id}"]`);
    if (btn) btn.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = chart.toBase64Image('image/png', 1);
      a.download = `${cv.id}.png`;
      a.click();
    });
  }
  // canvas не перерисовывается после загрузки шрифта — ждём его
  const fonts = ['Аә', 'Aa'].map((s) => document.fonts.load("12px 'Golos Text Variable'", s));
  Promise.allSettled(fonts).then(() => document.querySelectorAll('canvas[data-chart]').forEach(draw));
}());
