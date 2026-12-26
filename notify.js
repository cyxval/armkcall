// ARMKCALL iPhone Web Push + per-device personal reminder settings.
// Wrapped in an IIFE to avoid collisions with global constants in v2.js (notably `const P`).
(() => {
  if (!window.armkWebNotifications) return;

  `Уведомления|Notifications|Ծանուցումներ
Включить уведомления|Turn on notifications|Միացնել ծանուցումները
Выключить|Turn off|Անջատել
Проверить|Send a test|Ստուգել
Напоминать о еде|Meal reminders|Սննդի հիշեցումներ
Напоминать о воде|Water reminders|Ջրի հիշեցումներ
Напоминать о тренировке|Workout reminder|Մարզման հիշեցում
Умный режим: не напоминать, если уже записано|Smart: skip if already logged|Խելացի՝ չհիշեցնել, եթե արդեն գրված է
Каждые (часов)|Every (hours)|Ամեն (ժամ)
С|From|Սկսած
До|To|Մինչև
Вода за день, мл|Daily water, ml|Օրվա ջուրը, մլ
Вода|Water|Ջուր
Дни тренировок выбираются в разделе «Тренировки».|Pick workout days in Workouts.|Մարզման օրերն ընտրեք «Մարզումներ» բաժնում։
Сервер уведомлений ещё не подключён|The notification server is not connected yet|Ծանուցումների սերվերը դեռ միացված չէ
Готово|Done|Պատրաստ է
Разрешите уведомления в запросе iPhone|Allow notifications in the iPhone prompt|Թույլատրեք ծանուցումները iPhone-ի հարցման մեջ
Подписка сохранена на сервере|Subscription saved on the server|Բաժանորդագրությունը պահպանվել է սերվերում
Сервер принял тест. Проверьте экран блокировки.|Server accepted the test. Check your Lock Screen.|Սերվերն ընդունել է փորձարկումը։ Ստուգեք կողպէկրանը։`.split('\n').forEach((line) => {
    const parts = line.split('|');
    if (typeof D !== 'undefined') D[parts[0]] = parts;
  });

  const DEFAULTS = {
    on: false,
    meals: ['09:00', '13:00', '19:00'],
    meal: true,
    water: true,
    every: 2,
    from: '10:00',
    to: '20:00',
    goal: 2000,
    workout: true,
    time: '12:00',
    smart: true
  };

  const P = () => {
    const current = S.push && typeof S.push === 'object' ? S.push : {};
    S.push = { ...DEFAULTS, ...current };
    if (!Array.isArray(S.push.meals)) S.push.meals = [...DEFAULTS.meals];
    S.push.meals = DEFAULTS.meals.map((fallback, index) => {
      const value = S.push.meals[index];
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '')) ? value : fallback;
    });
    S.push.every = Math.min(6, Math.max(1, Number(S.push.every) || 2));
    S.push.goal = Math.min(10000, Math.max(250, Number(S.push.goal) || 2000));
    return S.push;
  };

  const SERVER = () => String(window.ARMKCALL_PUSH_SERVER || window.PUSH_SERVER || '').replace(/\/+$/, '');
  let registration = null;
  let vapidPublicKey = '';
  let lastSyncedState = '';
  let syncTimer = null;
  let syncing = false;

  const base64UrlToBytes = (value) => {
    let text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
    text += '='.repeat((4 - (text.length % 4)) % 4);
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  };

  const showStatus = (message) => {
    const settings = document.getElementById('ps');
    if (settings) settings.textContent = typeof tr === 'function' ? tr(message) : message;
    const workout = document.getElementById('reminderStatus');
    if (workout) workout.textContent = typeof tr === 'function' ? tr(message) : message;
  };

  const request = async (path, body) => {
    const server = SERVER();
    if (!server) throw new Error('Сервер уведомлений ещё не подключён.');
    const options = body === undefined ? { method: 'GET', cache: 'no-store' } : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(body)
    };
    const response = await fetch(server + path, options);
    const text = await response.text();
    if (!response.ok) {
      let detail = text;
      try { detail = JSON.parse(text).error || text; } catch (_) {}
      throw new Error(`Сервер уведомлений: HTTP ${response.status}${detail ? ` — ${detail}` : ''}`);
    }
    return text;
  };

  const ensureRegistration = async () => {
    if (!('serviceWorker' in navigator)) throw new Error('Этот браузер не поддерживает Service Worker.');
    if (!registration) {
      try {
        await navigator.serviceWorker.register('./sw.js', { scope: './' });
      } catch (error) {
        throw new Error(`Не удалось зарегистрировать Service Worker: ${error.message || error}`);
      }
      registration = await navigator.serviceWorker.ready;
    }
    return registration;
  };

  const ensureVapidKey = async () => {
    if (vapidPublicKey) return vapidPublicKey;
    const raw = (await request('/key')).trim();
    const bytes = base64UrlToBytes(raw);
    if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('Сервер вернул некорректный публичный VAPID-ключ.');
    vapidPublicKey = raw;
    return vapidPublicKey;
  };

  const language = () => {
    const value = S.lang;
    if (value === 1 || value === '1' || value === 'en') return 1;
    if (value === 2 || value === '2' || value === 'hy') return 2;
    return 0;
  };

  const todayIso = () => typeof iso === 'function' ? iso(new Date()) : new Date().toISOString().slice(0, 10);
  const waterToday = () => {
    const records = S.water && typeof S.water === 'object' ? S.water : {};
    return Math.max(0, Number(records[todayIso()]) || 0);
  };

  const currentState = () => {
    const date = todayIso();
    const settings = P();
    const log = S.log && Array.isArray(S.log[date]) ? S.log[date] : [];
    const loggedMeals = [...new Set(log.map((item) => Number(item?.m ?? 2)).filter((meal) => [0, 2, 4].includes(meal)))];
    const doneMap = S.done && typeof S.done === 'object' ? S.done : {};
    const workoutDays = Array.isArray(S.workoutDays)
      ? [...new Set(S.workoutDays.map(Number).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))]
      : [];

    return {
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      lang: language(),
      cfg: { ...settings, days: workoutDays },
      done: { d: date, m: loggedMeals, w: waterToday(), t: Object.prototype.hasOwnProperty.call(doneMap, date) }
    };
  };

  const sync = async (force = false) => {
    if (!P().on || !registration || !SERVER() || syncing) return false;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      P().on = false;
      if (typeof save === 'function') save();
      lastSyncedState = '';
      return false;
    }

    const state = currentState();
    const signature = JSON.stringify(state);
    if (!force && signature === lastSyncedState) return true;
    syncing = true;
    try {
      await request('/sync', { sub: subscription.toJSON(), ...state });
      lastSyncedState = signature;
      return true;
    } catch (error) {
      console.warn('[armkcall push] sync failed:', error);
      showStatus(error.message || 'Не удалось синхронизировать расписание.');
      return false;
    } finally {
      syncing = false;
    }
  };

  const prepare = async () => {
    if (!SERVER()) throw new Error('Сервер уведомлений ещё не подключён.');
    await ensureRegistration();
    await ensureVapidKey();
  };

  const isInstalled = () => !!(
    window.navigator.standalone ||
    window.matchMedia('(display-mode: standalone)').matches
  );

  const pushOn = async () => {
    try {
      if (!window.armkWebNotifications.isInstalled()) throw new Error('Сначала добавьте ARMKCALL на экран «Домой» и откройте его с иконки.');
      if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) throw new Error('На этом устройстве Web Push не поддерживается.');
      if (!SERVER()) throw new Error('Сервер уведомлений ещё не подключён.');
      if (!vapidPublicKey) throw new Error('Откройте настройки уведомлений ещё раз, чтобы подготовить ключ сервера.');

      // This permission request is deliberately the first async operation in the click handler.
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Разрешение на уведомления не выдано. Разрешите их в настройках iPhone.');

      const reg = registration || await ensureRegistration();
      let subscription = await reg.pushManager.getSubscription();
      if (!subscription) {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToBytes(vapidPublicKey)
        });
      }

      P().on = true;
      if (typeof save === 'function') save();
      lastSyncedState = '';
      const synced = await sync(true);
      if (!synced) throw new Error('Push-подписка создана, но сервер не подтвердил сохранение. Проверьте интернет и повторите синхронизацию.');
      showStatus('Подписка сохранена на сервере');
      if (typeof window.openPush === 'function') await window.openPush();
      return true;
    } catch (error) {
      showStatus(error.message || 'Не удалось включить уведомления.');
      return false;
    }
  };

  const pushOff = async () => {
    try {
      const reg = registration || await ensureRegistration();
      const subscription = await reg.pushManager.getSubscription();
      if (subscription) {
        try { await request('/off', { endpoint: subscription.endpoint }); }
        finally { await subscription.unsubscribe(); }
      }
      P().on = false;
      if (typeof save === 'function') save();
      lastSyncedState = '';
      showStatus('Уведомления выключены');
      await window.openPush();
    } catch (error) {
      showStatus(error.message || 'Не удалось выключить уведомления.');
    }
  };

  const pushTest = async () => {
    try {
      const reg = registration || await ensureRegistration();
      const subscription = await reg.pushManager.getSubscription();
      if (!subscription) throw new Error('Сначала включите уведомления.');
      if (!P().on) P().on = true;
      if (typeof save === 'function') save();
      const synced = await sync(true);
      if (!synced) throw new Error('Не удалось сохранить подписку на сервере.');
      await request('/test', { endpoint: subscription.endpoint });
      showStatus('Сервер принял тест. Проверьте экран блокировки.');
      return true;
    } catch (error) {
      showStatus(error.message || 'Тестовое уведомление не отправлено.');
      return false;
    }
  };

  const set = (key, value) => {
    P()[key] = value;
    if (typeof save === 'function') save();
    lastSyncedState = '';
    void sync(true);
  };

  window.pset = set;
  window.pmeal = (index, value) => {
    const meals = [...P().meals];
    meals[index] = value;
    set('meals', meals);
  };
  window.pushOn = pushOn;
  window.pushOff = pushOff;
  window.pushTest = pushTest;

  window.openPush = async () => {
    const p = P();
    let setupError = '';
    try { await prepare(); } catch (error) { setupError = error.message || String(error); }
    const checkbox = (key, label) => `<label class="ck"><input type="checkbox" ${p[key] ? 'checked' : ''} onchange="pset('${key}',this.checked)"> <span>${label}</span></label>`;
    const timeInput = (value, handler) => `<input type="time" value="${value}" onchange="${handler}">`;
    const serverStatus = setupError
      ? `<p id="ps" class="ai-error">${setupError}</p>`
      : '<p id="ps">Подписка и расписание хранятся отдельно для этого iPhone.</p>';

    if (typeof sub !== 'function') {
      showStatus('Не найден контейнер интерфейса приложения.');
      return;
    }

    sub(`<h1>Уведомления</h1>
      <div class="card">
        ${p.on
          ? '<button onclick="pushTest()">Проверить</button><button class="alt" onclick="pushOff()">Выключить</button>'
          : '<button onclick="pushOn()" ' + (setupError ? 'disabled' : '') + '>Включить уведомления</button>'}
        ${serverStatus}
      </div>
      <div class="card">${checkbox('meal', 'Напоминать о еде')}
        <small>Завтрак</small>${timeInput(p.meals[0], "pmeal(0,this.value)")}
        <small>Обед</small>${timeInput(p.meals[1], "pmeal(1,this.value)")}
        <small>Ужин</small>${timeInput(p.meals[2], "pmeal(2,this.value)")}
      </div>
      <div class="card">${checkbox('water', 'Напоминать о воде')}
        <small>Каждые (часов)</small><input type="number" min="1" max="6" value="${p.every}" onchange="pset('every',+this.value||2)">
        <small>С</small>${timeInput(p.from, "pset('from',this.value)")}
        <small>До</small>${timeInput(p.to, "pset('to',this.value)")}
        <small>Вода за день, мл</small><input type="number" min="250" max="10000" value="${p.goal}" onchange="pset('goal',+this.value||2000)">
      </div>
      <div class="card">${checkbox('workout', 'Напоминать о тренировке')}
        <small>Время напоминания</small>${timeInput(p.time, "pset('time',this.value)")}
        <small>Дни тренировок выбираются в разделе «Тренировки».</small>
      </div>
      <div class="card">${checkbox('smart', 'Умный режим: не напоминать, если уже записано')}</div>`);
  };

  // Expose the real server-backed controls to existing buttons in v2.js.
  // Existing Workouts buttons open the notification settings first; the user
  // then taps the dedicated subscribe button so iOS sees a direct gesture.
  window.enableArmkNotifications = window.openPush;
  window.testArmkNotification = pushTest;
  window.armkWebNotifications.enable = pushOn;
  window.armkWebNotifications.test = pushTest;

  const addWater = (amount) => {
    const date = todayIso();
    if (!S.water || typeof S.water !== 'object') S.water = {};
    S.water[date] = Math.max(0, waterToday() + Number(amount || 0));
    if (typeof save === 'function') save();
    if (typeof render === 'function') render();
    lastSyncedState = '';
    void sync(true);
  };
  window.addWater = addWater;

  const originalRender = window.render;
  if (typeof originalRender === 'function') {
    window.render = (...args) => {
      const result = originalRender.apply(window, args);
      if (S.goal && tab === 'd' && document.querySelector('nav')) {
        document.querySelector('nav').insertAdjacentHTML('beforebegin',
          `<div class="card"><div class="mhead"><div class="grow"><small>Вода</small><br><b>${waterToday()} / ${P().goal} мл</b></div><button class="add" onclick="addWater(-250)" aria-label="Убрать 250 мл">−</button><button class="add" onclick="addWater(250)" aria-label="Добавить 250 мл">+</button></div></div>`
        );
      }
      return result;
    };
  }

  const originalSetup = window.setup;
  if (typeof originalSetup === 'function') {
    window.setup = (...args) => {
      const result = originalSetup.apply(window, args);
      const app = document.getElementById('app');
      if (app && !app.querySelector('[data-armk-push-entry]')) {
        app.insertAdjacentHTML('afterbegin', '<button data-armk-push-entry class="alt" onclick="openPush()">Уведомления</button>');
      }
      return result;
    };
  }

  const init = async () => {
    try {
      await ensureRegistration();
      const subscription = await registration.pushManager.getSubscription();
      if (subscription && Notification.permission === 'granted') {
        P().on = true;
        if (typeof save === 'function') save();
        void ensureVapidKey().then(() => sync(true)).catch((error) => console.warn('[armkcall push] init:', error));
      } else if (P().on && !subscription) {
        P().on = false;
        if (typeof save === 'function') save();
      }
    } catch (error) {
      console.warn('[armkcall push] initialization:', error);
    }
  };

  void init();
  if (syncTimer) clearInterval(syncTimer);
  syncTimer = setInterval(() => { void sync(false); }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      lastSyncedState = '';
      void sync(true);
    }
  });
  // The workout-day picker lives in v2.js; sync its saved weekday array as soon
  // as the user presses its existing Save button.
  document.addEventListener('click', (event) => {
    if (event.target?.closest?.('button[onclick*=\"saveWorkoutReminderSettings\"]')) {
      setTimeout(() => { lastSyncedState = ''; void sync(true); }, 0);
    }
  });

  if (typeof render === 'function') render();
})();
