// Клиентская логика без inline-скриптов (CSP script-src 'self').
(function () {
  const csrf = document.querySelector('meta[name="csrf-token"]')?.content ?? '';

  // Подтверждение опасных действий
  document.querySelectorAll('form[data-confirm]').forEach((f) => {
    f.addEventListener('submit', (e) => { if (!window.confirm(f.dataset.confirm)) e.preventDefault(); });
  });
  document.querySelectorAll('select[data-autosubmit]').forEach((s) => {
    s.addEventListener('change', async () => {
      await window.saveDraftNow?.(); // смена языка перезагружает страницу
      s.form.submit();
    });
  });

  // Меню на узких экранах
  const menuBtn = document.querySelector('[data-menu]');
  menuBtn?.addEventListener('click', () => {
    const open = document.getElementById('side').classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', String(open));
  });

  // ---------- Автосохранение черновика ----------
  const form = document.getElementById('sheet-form');
  if (!form) return;
  const statusEl = document.getElementById('autosave-status');
  const id = form.dataset.sheetId;
  let dirty = false;
  let saving = null;

  /** FormData с именами вида a[b][c] / a[] → вложенный объект. */
  function serialize() {
    const out = {};
    for (const el of form.elements) {
      if (!el.name || el.disabled) continue;
      if ((el.type === 'radio' || el.type === 'checkbox') && !el.checked) {
        if (el.type === 'checkbox') ensurePath(out, el.name);
        continue;
      }
      assign(out, el.name, el.value);
    }
    return out;
  }
  function parts(name) { return name.replace(/\]/g, '').split('['); }
  function ensurePath(obj, name) {
    const p = parts(name);
    let o = obj;
    for (let i = 0; i < p.length - 1; i++) {
      const isArr = p[i + 1] === '' || /^\d+$/.test(p[i + 1]);
      o[p[i]] ??= isArr ? [] : {};
      o = o[p[i]];
    }
  }
  function assign(obj, name, value) {
    const p = parts(name);
    let o = obj;
    for (let i = 0; i < p.length - 1; i++) {
      const isArr = p[i + 1] === '' || /^\d+$/.test(p[i + 1]);
      o[p[i]] ??= isArr ? [] : {};
      o = o[p[i]];
    }
    const last = p[p.length - 1];
    if (last === '') o.push(value);
    else o[last] = value;
  }

  // Запросы идут строго по очереди: иначе ранний ответ мог перезаписать более свежие данные.
  function save() {
    if (dirty) saving = Promise.resolve(saving).then(send);
    return saving;
  }
  async function send() {
    if (!dirty) return undefined;
    dirty = false;
    statusEl.textContent = form.dataset.msgPending;
    return fetch(`/api/sheets/${id}`, {
      keepalive: true, // дозаписать при закрытии вкладки
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf, accept: 'application/json' },
      body: JSON.stringify(serialize()),
    }).then(async (r) => {
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.message || r.status);
      statusEl.textContent = `${form.dataset.msgOk} · ${new Date().toLocaleTimeString()}`;
      statusEl.classList.remove('err');
    }).catch((e) => {
      dirty = true;
      statusEl.textContent = `${form.dataset.msgErr}: ${e.message}`;
      statusEl.classList.add('err');
    });
  }

  // Оглавление: раздел отмечается, когда в нём заполнено всё обязательное.
  function sectionDone(fs) {
    const radios = {};
    const texts = [];
    fs.querySelectorAll('input, textarea').forEach((el) => {
      if (el.type === 'radio') radios[el.name] = radios[el.name] || el.checked;
      else if (el.type !== 'checkbox' && !el.disabled && !/other/i.test(el.name)) texts.push(el.value.trim() !== '');
    });
    return Object.values(radios).every(Boolean) && ('any' in fs.dataset ? texts.some(Boolean) : texts.every(Boolean));
  }
  function updateToc() {
    document.querySelectorAll('[data-toc]').forEach((a) => {
      a.classList.toggle('done', sectionDone(document.getElementById(a.dataset.toc)));
    });
  }
  updateToc();
  window.saveDraftNow = save;

  form.addEventListener('input', () => { dirty = true; updateToc(); });
  form.addEventListener('change', () => { dirty = true; updateToc(); });
  // При каждом изменении раздела (выход из fieldset) — сразу сохраняем.
  form.querySelectorAll('fieldset').forEach((fs) => fs.addEventListener('focusout', (e) => {
    if (!fs.contains(e.relatedTarget)) save();
  }));
  // Не реже раза в 30 секунд.
  setInterval(save, 30000);
  form.addEventListener('submit', (e) => e.preventDefault());
  window.addEventListener('beforeunload', (e) => { if (dirty) { save(); e.preventDefault(); } });

  document.querySelectorAll('[data-save-first]').forEach((a) => a.addEventListener('click', async (e) => {
    e.preventDefault();
    dirty = true;
    await save();
    if (!dirty) window.location.href = a.href; // не сохранилось — не подписывать старую версию
  }));
}());
