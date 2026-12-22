// Подписание через NCALayer (локальный WebSocket wss://127.0.0.1:13579), модуль
// kz.gov.pki.knca.basics, метод sign: CMS (CAdES) detached над PDF с меткой TSP.
// Протокол — по вики НУЦ РК (pkigovkz/sdkinfo, «KNCA Basics Module») и клиенту
// sigex-kz/ncalayer-js-client: после подключения NCALayer присылает приветствие
// { result: { version } }; ответ на sign — { status: true, body: { result: [cms] } },
// отмена пользователем — { status: true, body: {} } (без result), ошибка —
// { status: false, code, message, details }.
(function () {
  const btn = document.getElementById('ncalayer-btn');
  if (!btn) return;
  const status = document.getElementById('ncalayer-status');
  const msg = btn.dataset;
  const URL_NCALAYER = 'wss://127.0.0.1:13579/';
  // Подписание документа физическим лицом: назначение «защищённая почта / подпись»
  // и OID сертификата физического лица НУЦ РК (ключ AUTH для подписи не подходит).
  const SIGN_PERSON_OIDS = ['1.3.6.1.5.5.7.3.4', '1.2.398.3.3.4.1.1'];

  class NclError extends Error {
    constructor(text, kind) {
      super(text);
      this.kind = kind;
    }
  }

  function say(text, kind) {
    status.textContent = text;
    status.dataset.kind = kind || '';
  }

  function ncaSign(params) {
    return new Promise((resolve, reject) => {
      let greeted = false;
      let done = false;
      const finish = (fn, v) => {
        if (done) return;
        done = true;
        clearTimeout(greetTimer);
        try { ws.close(); } catch { /* уже закрыт */ }
        fn(v);
      };
      const ws = new WebSocket(URL_NCALAYER);
      // Без приветствия за 7 с считаем, что NCALayer не запущен или порт занят.
      const greetTimer = setTimeout(() => finish(reject, new NclError(msg.tNotRunning, 'not_running')), 7000);
      ws.onerror = () => finish(reject, new NclError(msg.tNotRunning, 'not_running'));
      ws.onclose = () => finish(reject, new NclError(greeted ? msg.tClosed : msg.tNotRunning, greeted ? 'closed' : 'not_running'));
      ws.onmessage = (ev) => {
        let data;
        try {
          data = JSON.parse(ev.data);
        } catch {
          return finish(reject, new NclError(msg.tError, 'protocol'));
        }
        if (!greeted) {
          if (!(data.result && data.result.version)) return finish(reject, new NclError(msg.tError, 'protocol'));
          greeted = true;
          clearTimeout(greetTimer);
          say(msg.tWaitKey, 'wait');
          // для входа подходит и ключ AUTH, и ключ подписи; для документа — только подпись
          const signerParams = { extKeyUsageOids: params.login ? [] : SIGN_PERSON_OIDS };
          if (params.iin) signerParams.iin = params.iin; // в списке только ключи владельца профиля
          if (params.anyChain) signerParams.chain = []; // тестовые ключи НУЦ РК
          ws.send(JSON.stringify({
            module: 'kz.gov.pki.knca.basics',
            method: 'sign',
            args: {
              allowedStorages: null, // все хранилища: файл PKCS12, Kaztoken, удостоверение личности и др.
              format: 'cms',
              data: params.data,
              signingParams: { decode: true, encapsulate: false, digested: false, ...(params.login ? {} : { tsaProfile: {} }) },
              signerParams,
              locale: document.documentElement.lang === 'kk' ? 'kk' : 'ru',
            },
          }));
          return undefined;
        }
        if (data.status === true || data.status === 'true') {
          const result = data.body && data.body.result;
          if (result === undefined || result === null) return finish(reject, new NclError(msg.tCancelled, 'cancelled'));
          return finish(resolve, Array.isArray(result) ? result[0] : result);
        }
        const detail = [data.code, data.message].filter(Boolean).join(': ');
        return finish(reject, new NclError(detail ? `${msg.tError} (${detail})` : msg.tError, 'error'));
      };
    });
  }

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      say(msg.tPreparing, 'wait');
      const r = await fetch(btn.dataset.signData, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new NclError(body.message || `${msg.tError} (HTTP ${r.status})`, 'server');
      const cms = await ncaSign({ ...body, login: 'login' in btn.dataset });
      if (typeof cms !== 'string' || !cms) throw new NclError(msg.tError, 'protocol');
      say(msg.tSending, 'wait');
      document.getElementById('cms-field').value = cms;
      document.getElementById('sign-form').submit();
    } catch (e) {
      say(e.message || msg.tError, e.kind === 'cancelled' ? '' : 'error');
      btn.disabled = false;
    }
  });
}());
