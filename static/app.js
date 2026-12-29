"use strict";
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const root = $("#app");
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const clone = (v) => JSON.parse(JSON.stringify(v));
const freshId = () => crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map(v=>v.toString(16).padStart(2,'0')).join('');
const letters = ["A", "B", "C", "D", "E", "F"];
function ruCount(n, forms) {
  const v = n % 100,
    k = n % 10;
  return (
    n +
    " " +
    forms[v >= 11 && v <= 14 ? 2 : k === 1 ? 0 : k >= 2 && k <= 4 ? 1 : 2]
  );
}
let toastTimer;
function toast(s) {
  $("#toast").textContent = s;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 4000);
}
async function api(url, body, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    ...(body !== undefined
      ? { method: "POST", body: JSON.stringify(body) }
      : {}),
  });
  const data = await res
    .json()
    .catch(() => ({ error: "Сервер вернул непонятный ответ" }));
  if (!res.ok) {
    const e = new Error(data.error || "Не удалось выполнить запрос");
    e.status = res.status;
    throw e;
  }
  return data;
}
function on(selector, event, fn) {
  const el = $(selector);
  if (el) el.addEventListener(event, fn);
}
function brand() {
  return '<a class="logo" href="/host">SHU<span> / </span>QUIZ</a>';
}
function topbar(active = "Игры") {
  const local = hostData?.mode === "desktop";
  return `<div class="topbar">${brand()}<div class="nav"><button id="nav-games" class="${active === "Игры" ? "active" : ""}">Мои игры</button><button id="nav-sessions" class="${active === "Сессии" ? "active" : ""}">Проведения</button></div><div class="row"><span class="workspace-mode">${local ? "Локальная мастерская" : "На сервере"}</span><a class="button-link small" href="/api/backup">Пакет для сервера</a>${local ? "" : '<button id="logout" class="ghost small">Выйти</button>'}</div></div>`;
}
let hostData,
  edit,
  editIndex = 0,
  selected = "title",
  inspectorTab = "slide",
  dirty = false,
  phonePreview = false,
  liveCode = "",
  liveState = null;
function bindNav() {
  on("#nav-games", "click", () => dashboard());
  on("#nav-sessions", "click", () => dashboard(true));
  on("#logout", "click", async () => {
    await api("/api/logout", {});
    location.reload();
  });
}
async function startHost() {
  try {
    hostData = await api("/api/host");
    dashboard();
  } catch (e) {
    if (e.status === 401) loginScreen();
    else root.innerHTML = `<div class="auth">${esc(e.message)}</div>`;
  }
}
function loginScreen() {
  root.innerHTML = `<div class="auth">${brand()}<div class="eyebrow">Пульт ведущего</div><h1>Всё готово<br>к хорошей игре.</h1><p class="muted">Войди, чтобы собрать квиз или начать проведение.</p><form id="login"><label for="password">Пароль ведущего</label><input id="password" type="password" autocomplete="current-password" required minlength="10"><button class="primary">Войти в пульт</button></form><p class="hint">Гостям пароль не нужен — они входят по QR-коду с экрана.</p></div>`;
  on("#login", "submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/login", { password: $("#password").value });
      await startHost();
    } catch (err) {
      toast(err.message);
    }
  });
}
async function dashboard(sessions = false) {
  liveCode = "";
  liveState = null;
  try {
    hostData = await api("/api/host");
  } catch (e) {
    return loginScreen();
  }
  root.innerHTML = `<div class="shell">${topbar(sessions ? "Сессии" : "Игры")}<div class="hero"><div><div class="eyebrow">${sessions ? "История игр" : "Подготовка к хорошему вечеру"}</div><h1>${sessions ? "Твои проведения" : "Мастерская квизов"}</h1><p class="muted">${sessions ? "Каждый запуск хранит свои ответы и результаты. Можно продолжить игру или скачать итоги." : "Собери слайды, добавь живые картинки и проверь игру перед выходом к гостям."}</p></div>${!sessions ? '<div class="row"><button id="import-game">Импорт игры</button><button id="new-game" class="primary">Создать квиз</button></div>' : ""}</div>${!sessions ? `<div class="workflow-note"><span>01 <b>Подготовь</b> вопросы и оформление</span><span>02 <b>Проверь</b> в репетиции</span><span>03 <b>Проведи</b> на большом экране</span></div>` : ""}<div class="cards">${sessions ? sessionCards() : quizCards()}</div><div class="status-line">${hostData.mode === "desktop" ? "Все изменения сохраняются на этом компьютере. На сервер перенесём готовую игру вместе с медиа." : "Гости подключаются по QR без регистрации. Редактор доступен только ведущему."}</div></div>`;
  bindNav();
  $$("[data-edit]").forEach(
    (b) => (b.onclick = () => openEditor(b.dataset.edit)),
  );
  $$("[data-launch]").forEach(
    (b) => (b.onclick = () => launch(b.dataset.launch)),
  );
  $$("[data-live]").forEach(
    (b) => (b.onclick = () => openLive(b.dataset.live)),
  );
  $$("[data-copy]").forEach(
    (b) =>
      (b.onclick = async () => {
        const q = clone(hostData.quizzes.find((q) => q.id === b.dataset.copy));
        delete q.id;
        q.name += " — копия";
        try {
          await api("/api/quizzes", { doc: q });
          dashboard();
        } catch (e) {
          toast(e.message);
        }
      }),
  );
  on("#new-game", "click", () => {
    edit = {
      name: "Новая игра",
      theme: {
        bg: "#101828",
        accent: "#e7b46b",
        background: "",
        font: "system",
        audio: {},
      },
      slides: [newSlide("question")],
    };
    editIndex = 0;
    selected = "title";
    dirty = true;
    editor();
  });
  on("#import-game", "click", () => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".zip,.json";
    inp.onchange = async () => {
      try {
        let r;
        if (inp.files[0].name.toLowerCase().endsWith(".zip"))
          r = await api("/api/import", undefined, {
            method: "POST",
            headers: { "Content-Type": "application/zip" },
            body: inp.files[0],
          });
        else {
          const doc = JSON.parse(await inp.files[0].text());
          delete doc.id;
          r = await api("/api/quizzes", { doc });
        }
        hostData = await api("/api/host");
        openEditor(r.id);
        toast("Игра импортирована");
      } catch (e) {
        toast(e.message);
      }
    };
    inp.click();
  });
}
function quizCards() {
  return hostData.quizzes
    .map((q) => {
      const first = q.slides.find((s) => s.type === "question") || q.slides[0];
      const thumb =
        first.type === "leaderboard"
          ? '<div class="thumbnail-caption">Таблица лидеров</div>'
          : slideHTML(first, q.theme, { state: null });
      return `<article class="card quiz-card"><div class="card-preview"><div class="stage-wrap"><div class="stage ${stageBase(q.theme)}" style="${themeStyle(q.theme)}">${thumb}</div></div><span class="preview-tag">${ruCount(q.slides.filter((s) => s.type === "question").length, ["вопрос", "вопроса", "вопросов"])}</span></div><div class="quiz-card-body"><div class="row spread"><span class="small muted">${ruCount(q.slides.length, ["слайд", "слайда", "слайдов"])} · индивидуальная игра</span><button class="ghost small" data-copy="${esc(q.id)}" title="Создать копию">Копия</button></div><h2>${esc(q.name)}</h2><div class="row"><button class="primary" data-edit="${esc(q.id)}">Редактировать</button><button data-launch="${esc(q.id)}">Репетиция</button></div></div></article>`;
    })
    .join("");
}
function sessionCards() {
  return hostData.sessions.length
    ? hostData.sessions
        .map(
          (s) =>
            `<div class="card quiz-card"><span class="pill">Код ${esc(s.code)} · ${phaseLabel(s.phase)}</span><h2>${esc(s.name)}</h2><div class="row"><button class="primary" data-live="${esc(s.code)}">Открыть пульт</button><a class="small" href="/api/host/session/${esc(s.code)}/export">Результаты CSV</a></div></div>`,
        )
        .join("")
    : '<div class="empty">Пока ни одного проведения. Открой игру и нажми «Провести игру».</div>';
}
function newSlide(type) {
  return {
    id: freshId(),
    type,
    title:
      type === "question"
        ? "Твой следующий вопрос"
        : type === "info"
          ? "Небольшая пауза"
          : "Таблица лидеров",
    ...(type === "question"
      ? {
          options: [
            "Первый вариант",
            "Второй вариант",
            "Третий вариант",
            "Четвёртый вариант",
          ],
          correct: 0,
          duration: 15,
          explanation: "",
        }
      : type === "info"
        ? { body: "Добавь текст, картинку или анимацию." }
        : { final: false }),
    media: "",
    layout: {},
  };
}
function openEditor(id) {
  edit = clone(hostData.quizzes.find((q) => q.id === id));
  edit.settings ??= {
    countdown: 5,
    minPoints: 100,
    maxPoints: 1000,
    scoreMode: "speed",
  };
  editIndex = 0;
  selected = "title";
  inspectorTab = "slide";
  dirty = false;
  phonePreview = false;
  editor();
}
function markDirty() {
  dirty = true;
  const el = $("#save-state");
  if (el) el.textContent = "Не сохранено";
}
async function saveEdit() {
  const doc = clone(edit);
  delete doc.id;
  const r = await api("/api/quizzes", { id: edit.id, doc });
  edit.id = r.id;
  dirty = false;
  if ($("#save-state")) $("#save-state").textContent = "Сохранено";
  return r.id;
}
function editor() {
  liveCode = "";
  root.innerHTML = `<div class="editor-shell"><header class="editor-header"><div class="row"><button id="back" class="ghost">Мои игры</button><input id="quiz-name" aria-label="Название игры" value="${esc(edit.name)}"></div><div class="row"><span id="save-state" class="save-state">${dirty ? "Не сохранено" : "Сохранено"}</span><button id="export-game">ZIP с медиа</button><button id="save" class="primary">Сохранить</button><button id="editor-launch">Репетиция</button></div></header><div class="editor-grid"><aside class="slide-list">${edit.slides.map((s, i) => `<button class="slide-item ${i === editIndex ? "active" : ""}" data-slide="${i}"><span class="num">${String(i + 1).padStart(2, "0")} · ${typeLabel(s.type)}</span><span class="title">${esc(s.title)}</span></button>`).join("")}<div class="stack"><button id="add-question">+ Вопрос</button><button id="add-info">+ Заставка</button><button id="add-ranking">+ Рейтинг</button></div></aside><section class="editor-center"><div class="row spread"><span class="small muted">${phonePreview ? "Телефон · адаптивная компоновка" : "Экран зала · 16:9 · свободный макет"}</span><button id="phone-preview" class="ghost small">${phonePreview ? "Экран зала" : "Вид телефона"}</button></div><div id="canvas"></div><div class="toolbar"><button id="move-up">Выше</button><button id="move-down">Ниже</button><button id="duplicate-slide">Дублировать</button><button id="delete-slide" class="danger">Удалить слайд</button></div><p class="hint">Перетаскивай элементы. Нижний правый угол меняет размер. Точные координаты и размер текста — справа.</p></section><aside class="inspector"><div class="tabs"><button id="tab-slide" class="${inspectorTab === "slide" ? "active" : ""}">Слайд</button><button id="tab-theme" class="${inspectorTab === "theme" ? "active" : ""}">Тема и звук</button></div><div id="inspector"></div></aside></div></div>`;
  renderCanvas();
  renderInspector();
  on("#quiz-name", "input", (e) => {
    edit.name = e.target.value;
    markDirty();
  });
  on("#back", "click", () => {
    if (
      !dirty ||
      confirm("Есть несохранённые изменения. Выйти без сохранения?")
    )
      dashboard();
  });
  on("#save", "click", async () => {
    try {
      await saveEdit();
      toast("Игра сохранена");
    } catch (e) {
      toast(e.message);
    }
  });
  on("#editor-launch", "click", async () => {
    try {
      await launch(await saveEdit());
    } catch (e) {
      toast(e.message);
    }
  });
  on("#export-game", "click", async () => {
    try {
      const id = await saveEdit();
      const a = document.createElement("a");
      a.href = "/api/quizzes/" + encodeURIComponent(id) + "/package";
      a.download = "SHU_QUIZ_game.zip";
      a.click();
    } catch (e) {
      toast(e.message);
    }
  });
  $$("[data-slide]").forEach(
    (b) =>
      (b.onclick = () => {
        editIndex = Number(b.dataset.slide);
        selected = "title";
        editor();
      }),
  );
  ["question", "info", "leaderboard"].forEach((t, i) =>
    on(["#add-question", "#add-info", "#add-ranking"][i], "click", () => {
      const added = newSlide(t);
      if (t === "question") added.duration = edit.settings?.defaultDuration ?? 15;
      edit.slides.splice(editIndex + 1, 0, added);
      editIndex++;
      selected = "title";
      markDirty();
      editor();
    }),
  );
  on("#phone-preview", "click", () => {
    phonePreview = !phonePreview;
    editor();
  });
  on("#tab-slide", "click", () => {
    inspectorTab = "slide";
    editor();
  });
  on("#tab-theme", "click", () => {
    inspectorTab = "theme";
    editor();
  });
  on("#duplicate-slide", "click", () => {
    const s = clone(edit.slides[editIndex]);
    s.id = freshId();
    edit.slides.splice(++editIndex, 0, s);
    markDirty();
    editor();
  });
  on("#delete-slide", "click", () => {
    if (edit.slides.length < 2) return toast("Оставь хотя бы один слайд");
    if (confirm("Удалить этот слайд?")) {
      edit.slides.splice(editIndex, 1);
      editIndex = Math.min(editIndex, edit.slides.length - 1);
      markDirty();
      editor();
    }
  });
  [-1, 1].forEach((d, i) =>
    on(["#move-up", "#move-down"][i], "click", () => {
      const j = editIndex + d;
      if (j < 0 || j >= edit.slides.length) return;
      [edit.slides[j], edit.slides[editIndex]] = [
        edit.slides[editIndex],
        edit.slides[j],
      ];
      editIndex = j;
      markDirty();
      editor();
    }),
  );
}
function typeLabel(t) {
  return (
    { question: "Вопрос", info: "Заставка", leaderboard: "Рейтинг" }[t] || t
  );
}
function phaseLabel(t) {
  return (
    {
      lobby: "Сбор гостей",
      countdown: "Подготовка",
      question: "Идут ответы",
      closed: "Ответы закрыты",
      reveal: "Разбор ответа",
      leaderboard: "Лидеры",
      info: "Заставка",
      finished: "Игра завершена",
    }[t] || t
  );
}
function boxes(slide) {
  const has = !!slide.media,
    n = slide.options?.length || 4;
  const out = {
    title: { x: 5, y: 9, w: has ? 55 : 82, h: 22, font: 3.6 },
    media: { x: 65, y: 9, w: 30, h: 47, font: 2 },
    body: { x: 5, y: 36, w: has ? 55 : 90, h: 42, font: 2.3 },
    timer: { x: 87, y: 3, w: 8, h: 10, font: 2.5 },
  };
  for (let i = 0; i < n; i++)
    out["option" + i] = {
      x: 5 + (i % 2) * 46,
      y: 57 + Math.floor(i / 2) * (n > 4 ? 11 : 15),
      w: 44,
      h: n > 4 ? 9 : 13,
      font: 2,
    };
  return out;
}
function boxFor(s, key) {
  return { ...boxes(s)[key], ...(s.layout?.[key] || {}) };
}
function boxStyle(s, key) {
  const b = boxFor(s, key);
  return `left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%;font-size:${b.font}cqw`;
}
function stageBase(theme) {
  const font = ["system", "serif", "rounded"].includes(theme.font)
    ? theme.font
    : "system";
  return `font-${font}`;
}
function themeStyle(theme) {
  return `--stage-bg:${/^#[a-f\d]{6}$/i.test(theme.bg) ? theme.bg : "#101828"};--stage-accent:${/^#[a-f\d]{6}$/i.test(theme.accent) ? theme.accent : "#e7b46b"};`;
}
function safeMedia(url) {
  return typeof url === "string" &&
    /^\/media\/[\w-]+\.(png|jpe?g|webp|gif|mp4|webm|mp3|wav|ogg|m4a)$/i.test(
      url,
    )
    ? url
    : "";
}
const BACKGROUND_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm";
const BACKGROUND_ROLES = [
  ["intro", "Заставка и вход"],
  ["question", "Вопросы и отсчёт"],
  ["leaderboard", "Промежуточный рейтинг"],
  ["final", "Финал"],
];
function backgroundRole(s, phase) {
  if (phase === "finished") return "final";
  if (s?.type === "leaderboard") return s.final ? "final" : "leaderboard";
  if (
    s?.type === "question" ||
    ["countdown", "question", "closed", "reveal"].includes(phase)
  )
    return "question";
  return "intro";
}
function backgroundSource(s, theme, phase) {
  const role = backgroundRole(s, phase);
  const own =
    phase === "finished" && !(s?.type === "leaderboard" && s.final)
      ? ""
      : s?.background;
  return safeMedia(own || theme.backgrounds?.[role] || theme.background);
}
function backdrop(s, theme, phase) {
  const url = backgroundSource(s, theme, phase),
    video = /\.(mp4|webm)$/i.test(url);
  const scene = video
    ? `<video class="background-video" src="${esc(url)}" muted autoplay loop playsinline preload="auto" aria-hidden="true"></video>`
    : "";
  return `<div class="stage-bg${video ? " has-video" : ""}" ${url && !video ? `style="background-image:url('${esc(url)}')"` : ""}>${scene}</div><div class="stage-decor"></div><div class="stage-line"></div><div class="stage-brand">SHU / QUIZ</div>`;
}
function currentBackground(container) {
  return container?.querySelector("video.background-video") || null;
}
function restoreBackground(container, previous) {
  if (!previous) return;
  const next = container?.querySelector("video.background-video");
  if (next && next.getAttribute("src") === previous.getAttribute("src")) {
    next.replaceWith(previous);
    previous.muted = true;
    previous.defaultMuted = true;
    previous.play().catch(() => {});
  }
}
function backgroundDescription(url) {
  return !url
    ? "Не выбран"
    : /\.(mp4|webm)$/i.test(url)
      ? "Зацикленное видео"
      : "Изображение";
}
function slideBackgroundControl(slide) {
  return `<section class="background-control"><label>Фон этого слайда</label><p class="hint">${slide.background ? backgroundDescription(slide.background) : "Используется фон типа слайда"}</p><label class="file-label">${slide.background ? "Заменить фон" : "Выбрать картинку или видео"}<input id="s-background" type="file" accept="${BACKGROUND_ACCEPT}" aria-label="Фон слайда: картинка или видео"></label>${slide.background ? '<button id="clear-slide-bg" class="ghost small">Вернуть фон типа слайда</button>' : ""}</section>`;
}
function themeBackgroundControls(theme) {
  const controls = BACKGROUND_ROLES.map(
    ([key, label]) =>
      `<section class="background-control"><label>${label}</label><p class="hint">${theme.backgrounds?.[key] ? backgroundDescription(theme.backgrounds[key]) : "Общий фон игры"}</p><label class="file-label">${theme.backgrounds?.[key] ? "Заменить фон" : "Выбрать картинку или видео"}<input data-role-background="${key}" type="file" accept="${BACKGROUND_ACCEPT}" aria-label="${label}: картинка или видео"></label>${theme.backgrounds?.[key] ? `<button data-clear-role-background="${key}" class="ghost small">Вернуть общий фон</button>` : ""}</section>`,
  ).join("");
  return `<h3>Фоны экранов</h3><section class="background-control"><label>Общий фон игры</label><p class="hint">${theme.background ? backgroundDescription(theme.background) : "Основной цвет, пока не выбран файл"}</p><label class="file-label">${theme.background ? "Заменить фон" : "Выбрать картинку или видео"}<input id="theme-background" type="file" accept="${BACKGROUND_ACCEPT}" aria-label="Общий фон: картинка или видео"></label>${theme.background ? '<button id="clear-bg" class="ghost small">Убрать общий фон</button>' : ""}</section>${controls}<p class="hint">MP4 / WebM воспроизводятся по кругу без звука. Для отдельного слайда фон можно переопределить во вкладке «Слайд». Музыка настраивается ниже.</p>`;
}
function mediaHTML(url) {
  url = safeMedia(url);
  if (!url) return "";
  return /\.(mp4|webm)$/i.test(url)
    ? `<video src="${esc(url)}" muted autoplay loop playsinline preload="auto"></video>`
    : `<img src="${esc(url)}" alt="Иллюстрация к вопросу" draggable="false">`;
}
function element(s, key, content, classes = "", tag = "div", attrs = "") {
  return `<${tag} data-el="${key}" class="stage-element ${classes}" style="${boxStyle(s, key)}" ${attrs}>${content}</${tag}>`;
}
function slideHTML(
  s,
  theme,
  { editing = false, player = false, state = null } = {},
) {
  let html = backdrop(s, theme, state?.phase);
  html += element(s, "title", esc(s.title));
  if (s.type === "info") html += element(s, "body", esc(s.body));
  if (s.media || (editing && selected === "media"))
    html += element(
      s,
      "media",
      s.media
        ? mediaHTML(s.media)
        : '<div class="media-placeholder">Картинка, GIF<br>или видео</div>',
    );
  if (s.type === "question") {
    html += element(
      s,
      "timer",
      editing ? s.duration : '<span class="clock">…</span>',
    );
    const revealed = state?.phase === "reveal",
      my = state?.myAnswer,
      total = state?.count || 0;
    (s.options || []).forEach((opt, i) => {
      const correct = revealed && (s.correctAnswers || [s.correct]).includes(i),
        wrong = revealed && !(s.correctAnswers || [s.correct]).includes(i),
        chosen = my?.choice === i;
      let cls =
        "stage-option" +
        (correct ? " correct" : "") +
        (wrong ? " wrong" : "") +
        (chosen ? " selected-answer" : "");
      const count = state?.distribution?.[i] || 0,
        pct = total ? Math.round((count / total) * 100) : 0;
      html += element(
        s,
        "option" + i,
        `<span class="letter">${correct ? "✓" : letters[i]}</span><span class="answer-text">${esc(opt)}</span>${revealed ? `<span class="stat">${count} · ${pct}%</span><span class="bar" style="width:${pct}%"></span>` : ""}`,
        cls,
        player ? "button" : "div",
        player
          ? `autocomplete="off" data-choice="${i}" ${state?.phase !== "question" || my ? "disabled" : ""}`
          : "",
      );
    });
    if (revealed && s.explanation)
      html += `<div class="explanation">${esc(s.explanation)}</div>`;
  }
  if (state && !player)
    html += `<div class="slide-footer">${s.type === "question" ? `${state.answerCount ?? 0} / ${state.count} ответов` : `${state.idx + 1} / ${state.total}`}</div>`;
  return html;
}
function renderCanvas() {
  const previousBackground = currentBackground($("#canvas"));
  const s = edit.slides[editIndex];
  if (s.type === "leaderboard") {
    const fake = {
      slide: s,
      ranking: [
        { name: "Первый участник", points: 3200 },
        { name: "Второй участник", points: 2900 },
        { name: "Третий участник", points: 2450 },
      ],
      theme: edit.theme,
    };
    $("#canvas").innerHTML =
      `<div class="stage-wrap"><div class="stage ${stageBase(edit.theme)}" style="${themeStyle(edit.theme)}">${backdrop(s, edit.theme)}${rankingHTML(fake)}</div></div>`;
    restoreBackground($("#canvas"), previousBackground);
    return;
  }
  $("#canvas").innerHTML = phonePreview
    ? `<div class="preview-phone"><div class="stage player-stage ${stageBase(edit.theme)}" style="${themeStyle(edit.theme)}">${slideHTML(s, edit.theme, { player: true, state: { phase: s.type === "question" ? "question" : "info", count: 0 } })}</div></div>`
    : `<div class="stage-wrap"><div class="stage editable ${stageBase(edit.theme)}" style="${themeStyle(edit.theme)}">${slideHTML(s, edit.theme, { editing: true })}</div></div>`;
  restoreBackground($("#canvas"), previousBackground);
  if (phonePreview) {
    const timer = $("#canvas .clock");
    if (timer) timer.textContent = s.duration ?? "";
  }
  if (!phonePreview) {
    $$(".editable [data-el]").forEach((el) => {
      if (el.dataset.el === selected) {
        el.classList.add("selected");
        el.insertAdjacentHTML(
          "beforeend",
          '<span class="resize-handle"></span>',
        );
      }
      el.addEventListener("pointerdown", dragStart);
    });
  }
}
function dragStart(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  const el = e.currentTarget,
    key = el.dataset.el,
    s = edit.slides[editIndex],
    stage = el.closest(".stage"),
    rect = stage.getBoundingClientRect();
  const resize = e.target.classList.contains("resize-handle"),
    initial = boxFor(s, key),
    sx = e.clientX,
    sy = e.clientY;
  selected = key;
  $$(".editable .stage-element").forEach((n) => {
    n.classList.toggle("selected", n === el);
    n.querySelector(".resize-handle")?.remove();
  });
  el.insertAdjacentHTML("beforeend", '<span class="resize-handle"></span>');
  renderInspector();
  el.setPointerCapture(e.pointerId);
  function move(ev) {
    const dx = ((ev.clientX - sx) / rect.width) * 100,
      dy = ((ev.clientY - sy) / rect.height) * 100;
    const b = { ...initial };
    if (resize) {
      b.w = Math.max(4, Math.min(100 - b.x, initial.w + dx));
      b.h = Math.max(4, Math.min(100 - b.y, initial.h + dy));
    } else {
      b.x = Math.max(0, Math.min(100 - b.w, initial.x + dx));
      b.y = Math.max(0, Math.min(100 - b.h, initial.y + dy));
    }
    s.layout ??= {};
    s.layout[key] = b;
    el.style.cssText = boxStyle(s, key);
    markDirty();
  }
  function end() {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", end);
    el.removeEventListener("pointercancel", end);
    renderInspector();
  }
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}
function renderInspector() {
  if (!$("#inspector")) return;
  const s = edit.slides[editIndex];
  if (inspectorTab === "theme") {
    themeInspector();
    return;
  }
  $("#inspector").innerHTML =
    `<h3>${typeLabel(s.type)}</h3><label>Заголовок / вопрос</label><textarea id="s-title" maxlength="500">${esc(s.title)}</textarea>${s.type === "question" ? `<label>Время ответа, секунд</label><input id="s-duration" type="number" min="5" max="300" value="${s.duration}"><p class="hint">Подготовка перед вопросом: ${edit.settings?.countdown ?? 5} сек. Ответ выбирается один раз.</p><label>Варианты · отметь правильный</label><div id="option-fields">${s.options.map((o, i) => `<div class="option-edit"><input type="radio" name="correct" value="${i}" aria-label="Верный вариант ${letters[i]}" ${s.correct === i ? "checked" : ""}><input data-option="${i}" value="${esc(o)}" maxlength="240" aria-label="Вариант ${letters[i]}"><button data-remove-option="${i}" class="ghost" title="Удалить вариант">×</button></div>`).join("")}</div>${s.options.length < 6 ? '<button id="add-option" class="ghost small">+ Вариант ответа</button>' : ""}<label>Пояснение после ответа</label><textarea id="s-explanation">${esc(s.explanation || "")}</textarea>` : ""}${s.type === "info" ? `<label>Текст заставки</label><textarea id="s-body">${esc(s.body || "")}</textarea>` : ""}${s.type === "leaderboard" ? `<label class="row"><input type="checkbox" id="s-final" ${s.final ? "checked" : ""}> Финальный пьедестал</label><p class="hint">Обычный рейтинг показывает 8 лидеров на экране зала. Каждый игрок видит полный список у себя.</p>` : `<label>Картинка, GIF или немое видео</label><label class="file-label">${s.media ? "Заменить медиа" : "Загрузить файл"}<input id="s-media" type="file" accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm"></label>${s.media ? '<button id="clear-media" class="ghost small">Убрать медиа</button>' : ""}<details open><summary>Расположение элементов</summary><label>Элемент</label><select id="selected-el">${["title", ...(s.media ? ["media"] : ["media"]), ...(s.type === "info" ? ["body"] : ["timer", ...s.options.map((_, i) => "option" + i)])].map((k) => `<option value="${k}" ${k === selected ? "selected" : ""}>${elementName(k)}</option>`).join("")}</select><div id="coord-fields"></div>${s.type === "question" ? '<label>Расположить варианты</label><select id="options-layout"><option value="">Выбрать раскладку</option value="grid">Две колонки</option><option value="row">В один ряд</option><option value="column">Вертикально</option></select>' : ""}<button id="reset-layout" class="ghost small">Сбросить макет слайда</button><p class="hint">На телефоне элементы автоматически идут вертикально. Свободный макет относится к экрану зала.</p></details>`}`;
  const layoutDetails = $("#inspector details");
  if (layoutDetails)
    layoutDetails.insertAdjacentHTML("beforebegin", slideBackgroundControl(s));
  else
    $("#inspector").insertAdjacentHTML("beforeend", slideBackgroundControl(s));
  function textBinding(id, key) {
    on(id, "input", (e) => {
      s[key] = e.target.value;
      markDirty();
      renderCanvas();
    });
  }
  textBinding("#s-title", "title");
  textBinding("#s-body", "body");
  textBinding("#s-explanation", "explanation");
  on("#s-duration", "change", (e) => {
    s.duration = Math.max(5, Math.min(300, Number(e.target.value) || 15));
    e.target.value = s.duration;
    markDirty();
    renderCanvas();
  });
  $$("[data-option]").forEach(
    (inp) =>
      (inp.oninput = () => {
        s.options[Number(inp.dataset.option)] = inp.value;
        markDirty();
        renderCanvas();
      }),
  );
  $$("input[name=correct]").forEach(
    (inp) =>
      (inp.onchange = () => {
        const index=Number(inp.value);
        const checked=[...new Set(s.correctAnswers || [s.correct])];
        s.correctAnswers=inp.checked?[...new Set([...checked,index])]:checked.filter(i=>i!==index);
        if(!s.correctAnswers.length){s.correctAnswers=[index];inp.checked=true;toast("Оставь хотя бы один правильный ответ");}
        s.correct = s.correctAnswers[0];
        markDirty();
      }),
  );
  $$("[data-remove-option]").forEach(
    (btn) =>
      (btn.onclick = () => {
        if (s.options.length <= 2) return toast("Нужно хотя бы 2 варианта");
        const i = Number(btn.dataset.removeOption);
        const corrects=s.correctAnswers || [s.correct];
        s.options.splice(i, 1);
        s.optionColors?.splice(i, 1);
        if (s.correct === i) s.correct = 0;
        else if (s.correct > i) s.correct--;
        s.correctAnswers=corrects.filter(j=>j!==i).map(j=>j>i?j-1:j);
        if(!s.correctAnswers.length)s.correctAnswers=[0];
        s.correct=s.correctAnswers[0];
        s.layout = {};
        markDirty();
        editor();
      }),
  );
  on("#add-option", "click", () => {
    s.options.push("Новый вариант");
    s.layout = {};
    markDirty();
    editor();
  });
  on("#s-final", "change", (e) => {
    s.final = e.target.checked;
    markDirty();
    renderCanvas();
  });
  on("#s-media", "change", async (e) => {
    try {
      s.media = await uploadFile(e.target.files[0]);
      markDirty();
      renderCanvas();
      renderInspector();
    } catch (err) {
      toast(err.message);
    }
  });
  on("#s-background", "change", async (e) => {
    try {
      s.background = await uploadFile(e.target.files[0]);
      markDirty();
      renderCanvas();
      renderInspector();
    } catch (err) {
      toast(err.message);
    }
  });
  on("#clear-media", "click", () => {
    s.media = "";
    markDirty();
    renderCanvas();
    renderInspector();
  });
  on("#clear-slide-bg", "click", () => {
    s.background = "";
    markDirty();
    renderCanvas();
    renderInspector();
  });
  on("#selected-el", "change", (e) => {
    selected = e.target.value;
    renderCanvas();
    coordinateFields();
  });
  coordinateFields();
  on("#reset-layout", "click", () => {
    s.layout = {};
    markDirty();
    renderCanvas();
    coordinateFields();
  });
  on("#options-layout", "change", (e) => {
    const mode = e.target.value;
    if (!mode) return;
    const n = s.options.length;
    s.layout ??= {};
    for (let i = 0; i < n; i++) {
      let b = boxFor(s, "option" + i);
      if (mode === "row")
        Object.assign(b, {
          x: 5 + (i * 90) / n,
          y: 65,
          w: 90 / n - 1.5,
          h: 19,
          font: 1.55,
        });
      if (mode === "column")
        Object.assign(b, {
          x: 5,
          y: 34 + (i * 54) / n,
          w: 55,
          h: 54 / n - 1.5,
          font: 1.8,
        });
      if (mode === "grid") b = boxes(s)["option" + i];
      s.layout["option" + i] = b;
    }
    markDirty();
    renderCanvas();
    coordinateFields();
  });
}
function elementName(k) {
  return (
    {
      title: "Текст вопроса",
      media: "Картинка / GIF",
      body: "Текст заставки",
      timer: "Таймер",
    }[k] || "Вариант " + letters[Number(k.replace("option", ""))]
  );
}
function coordinateFields() {
  if (!$("#coord-fields")) return;
  const s = edit.slides[editIndex],
    b = boxFor(s, selected);
  if (!b) return;
  $("#coord-fields").innerHTML = `<div class="coords">${[
    ["x", "Слева, %"],
    ["y", "Сверху, %"],
    ["w", "Ширина, %"],
    ["h", "Высота, %"],
    ["font", "Текст, % ширины"],
  ]
    .map(
      ([key, title]) =>
        `<div><label>${title}</label><input data-coordinate="${key}" type="number" step="0.1" value="${Math.round(b[key] * 10) / 10}"></div>`,
    )
    .join("")}</div>`;
  $$("[data-coordinate]").forEach(
    (inp) =>
      (inp.onchange = () => {
        const key = inp.dataset.coordinate;
        let value = Number(inp.value);
        if (!Number.isFinite(value)) return;
        value = Math.max(
          key === "font" ? 0.6 : 0,
          Math.min(key === "font" ? 15 : 100, value),
        );
        s.layout ??= {};
        s.layout[selected] = { ...boxFor(s, selected), [key]: value };
        markDirty();
        renderCanvas();
        coordinateFields();
      }),
  );
}
function themeInspector() {
  const questions = edit.slides.filter(slide => slide.type === "question");
  const times = new Set(questions.map(q => q.duration));
  const common = times.size === 1 ? questions[0].duration :
    times.size ? "" : edit.settings?.defaultDuration ?? 15;
  const t = edit.theme;
  t.audio ??= {};
  t.backgrounds ??= {};
  $("#inspector").innerHTML =
    `<h3>Правила игры</h3>
    <label for="all-duration">Время ответа для всех вопросов, сек.</label>
    <div class="duration-row"><input id="all-duration" type="number" inputmode="numeric" min="5" max="300" required value="${common}" placeholder="Разное"><button id="apply-duration">Применить ко всем</button></div>
    <p class="hint" id="duration-note" role="status">От 5 до 300 секунд. Время отдельного вопроса можно изменить на его слайде.</p><label>Подготовка перед вопросом, сек.</label><input id="rule-countdown" type="number" min="0" max="15" value="${edit.settings?.countdown ?? 5}"><label>Начисление очков</label><select id="rule-mode"><option value="speed" ${edit.settings?.scoreMode !== "flat" ? "selected" : ""}>Правильность + скорость</option><option value="flat" ${edit.settings?.scoreMode === "flat" ? "selected" : ""}>Только правильность</option></select><div class="coords"><div><label>Максимум очков</label><input id="rule-max" type="number" min="1" max="10000" value="${edit.settings?.maxPoints ?? 1000}"></div><div><label>Минимум очков</label><input id="rule-min" type="number" min="0" max="10000" value="${edit.settings?.minPoints ?? 100}"></div></div><p class="hint">Время ответа задаётся отдельно у каждого вопроса. Изменения правил применяются к следующим запускам игры.</p><h3>Оформление игры</h3><div class="coords"><div><label>Основной фон</label><input id="theme-bg" type="color" value="${esc(t.bg)}"></div><div><label>Акцент</label><input id="theme-accent" type="color" value="${esc(t.accent)}"></div></div><label>Шрифт</label><select id="theme-font"><option value="system" ${t.font === "system" ? "selected" : ""}>Современный</option><option value="serif" ${t.font === "serif" ? "selected" : ""}>Классический</option><option value="rounded" ${t.font === "rounded" ? "selected" : ""}>Мягкий</option></select>${themeBackgroundControls(t)}<h3>Звук экрана зала</h3><p class="hint">Короткие сигналы уже встроены. Можно заменить своими. Фоновая музыка — только твой файл. На телевизионном окне включи звук кнопкой.</p>${[
      ["background", "Фоновая музыка"],
      ["countdown", "Подготовка / отсчёт"],
      ["click", "Поступил ответ"],
      ["reveal", "Правильный ответ"],
      ["winner", "Лидеры и финал"],
    ]
      .map(
        ([key, label]) =>
          `<label>${label}${t.audio[key] ? " · свой файл" : ""}</label><div class="sound-row"><label class="file-label">${t.audio[key] ? "Заменить" : "Загрузить звук"}<input data-audio="${key}" type="file" accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4"></label><button data-clear-audio="${key}" title="Сбросить">×</button></div>`,
      )
      .join(
        "",
      )}<p class="hint">Все файлы хранятся на твоём сервере. Внешние GIF-сервисы и рекламные вставки не нужны.</p>`;
  edit.settings ??= {
    countdown: 5,
    minPoints: 100,
    maxPoints: 1000,
    scoreMode: "speed",
  };
  const duration = $("#all-duration");
  function applyDuration() {
    if (!duration.reportValidity()) return;
    const seconds = duration.valueAsNumber;
    questions.forEach(q => { q.duration = seconds; });
    edit.settings.defaultDuration = seconds;
    markDirty();
    renderCanvas();
    $("#duration-note").textContent = "Установлено " + seconds + " сек. для всех вопросов, включая новые.";
  }
  on("#apply-duration", "click", applyDuration);
  on("#all-duration", "keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); applyDuration(); }
  });
  [
    ["#rule-countdown", "countdown"],
    ["#rule-min", "minPoints"],
    ["#rule-max", "maxPoints"],
  ].forEach(([id, key]) =>
    on(id, "change", (e) => {
      edit.settings[key] = Math.max(0, Math.round(Number(e.target.value) || 0));
      markDirty();
    }),
  );
  on("#rule-mode", "change", (e) => {
    edit.settings.scoreMode = e.target.value;
    markDirty();
  });
  ["bg", "accent", "font"].forEach((key) =>
    on("#theme-" + key, "input", (e) => {
      t[key] = e.target.value;
      markDirty();
      renderCanvas();
    }),
  );
  on("#theme-background", "change", async (e) => {
    try {
      t.background = await uploadFile(e.target.files[0]);
      markDirty();
      renderCanvas();
      themeInspector();
    } catch (err) {
      toast(err.message);
    }
  });
  on("#clear-bg", "click", () => {
    t.background = "";
    markDirty();
    renderCanvas();
    themeInspector();
  });
  $$("[data-role-background]").forEach(
    (input) =>
      (input.onchange = async () => {
        const key = input.dataset.roleBackground;
        try {
          t.backgrounds[key] = await uploadFile(input.files[0]);
          markDirty();
          renderCanvas();
          themeInspector();
        } catch (e) {
          toast(e.message);
        }
      }),
  );
  $$("[data-clear-role-background]").forEach(
    (button) =>
      (button.onclick = () => {
        t.backgrounds[button.dataset.clearRoleBackground] = "";
        markDirty();
        renderCanvas();
        themeInspector();
      }),
  );
  $$("[data-audio]").forEach(
    (inp) =>
      (inp.onchange = async () => {
        try {
          t.audio[inp.dataset.audio] = await uploadFile(inp.files[0]);
          markDirty();
          themeInspector();
        } catch (e) {
          toast(e.message);
        }
      }),
  );
  $$("[data-clear-audio]").forEach(
    (b) =>
      (b.onclick = () => {
        t.audio[b.dataset.clearAudio] = "";
        markDirty();
        themeInspector();
      }),
  );
}
async function uploadFile(file) {
  if (!file) throw new Error("Файл не выбран");
  if (file.size > 35 * 1024 * 1024) throw new Error("Файл больше 35 МБ");
  toast("Загружаю файл…");
  const r = await api("/api/upload", undefined, {
    method: "POST",
    headers: { "X-Filename": encodeURIComponent(file.name) },
    body: file,
  });
  toast("Файл загружен");
  return r.url;
}
function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type })),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function launch(id) {
  try {
    const r = await api("/api/sessions", { quiz_id: id });
    openLive(r.code);
  } catch (e) {
    toast(e.message);
  }
}
async function openLive(code) {
  liveCode = code;
  liveState = null;
  try {
    const sent = performance.now();
    const s = await api("/api/host/session/" + code, undefined, clockOptions());
    if (liveCode !== code) return;
    applyHost(s, sent);
  } catch (e) {
    toast(e.message);
  }
}
function renderLive() {
  const s = liveState;
  root.innerHTML = `<div class="shell">${topbar("Сессии")}<div class="row spread"><div><div class="eyebrow">Прямой эфир · код ${s.code}</div><h2>${esc(s.name)}</h2></div><div class="row"><a href="/display/${s.code}" target="_blank" rel="noopener"><button>Экран зала</button></a><a href="/api/host/session/${s.code}/export"><button>Результаты CSV</button></a></div></div><div class="rehearsal-bar"><span>Репетиция в отдельных окнах</span><button id="test-player" class="small">Тестовый игрок</button><span class="hint">Создаст отдельное участие в новой вкладке.</span></div><div class="live-grid"><section><div id="live-canvas"></div><div class="status-line" id="live-status"></div><div class="live-actions" id="live-actions"></div><div class="timeline">${s.slides.map((slide, i) => `<button data-goto="${i}" class="${i === s.idx ? "active" : ""}"><span class="accent-text">${i + 1} · ${typeLabel(slide.type)}</span><br>${esc(slide.title.slice(0, 42))}</button>`).join("")}</div><p class="hint">Экран зала перенеси на телевизор, включи полноэкранный режим и звук. Этот пульт остаётся на ноутбуке. Подготовка перед вопросом: ${s.settings?.countdown ?? 5} сек.</p></section><aside class="live-sidebar"><div id="finish-zone"></div><div class="card"><p class="small muted">Участники</p><div class="live-counter" id="player-count"></div><div id="player-list" class="player-list"></div></div><div class="card" style="margin-top:16px"><h3>Приглашение</h3><p class="hint" id="join-url"></p><button id="copy-link" class="small">Скопировать ссылку</button><p class="hint">Для новой репетиции создай новое проведение. Очки предыдущей игры сохранятся отдельно.</p><button id="archive-session" class="ghost danger small">Завершить и убрать из списка</button></div></aside></div></div>`;
  bindNav();
  updateLive(true);
  on("#test-player", "click", () =>
    window.open("/play/" + s.code + "?test=" + freshId(), "_blank", "noopener"),
  );
  on("#copy-link", "click", async () => {
    try {
      await navigator.clipboard.writeText(s.joinUrl);
      toast("Ссылка скопирована");
    } catch {
      toast(s.joinUrl);
    }
  });
  on("#archive-session", "click", async () => {
    if (
      confirm(
        "Завершить игру и убрать её из списка? Результаты останутся на сервере.",
      )
    ) {
      await hostControl("archive");
      dashboard(true);
    }
  });
  $$("[data-goto]").forEach(
    (b) =>
      (b.onclick = () =>
        hostControl("goto", { index: Number(b.dataset.goto) })),
  );
}
let hostRenderKey = "";
function updateLive(force = false) {
  if (!$("#live-canvas") || !liveState) return;
  const s = liveState,
    key = [s.code, s.idx, s.phase, s.phase === "lobby" ? s.players.map((p) => p.id).join(",") : ""].join("|");
  if (force || key !== hostRenderKey) {
    hostRenderKey = key;
    const previousBackground = currentBackground($("#live-canvas"));
    $("#live-canvas").innerHTML =
      `<div class="stage-wrap"><div class="stage ${stageBase(s.theme)}" style="${themeStyle(s.theme)}">${screenHTML(s)}</div></div>`;
    restoreBackground($("#live-canvas"), previousBackground);
    $("#live-actions").innerHTML =
      s.phase === "lobby"
        ? '<button class="primary" data-command="next">Начать игру</button>'
        : `<button class="primary" data-command="next" ${["countdown", "question", "closed"].includes(s.phase) || s.idx >= s.total - 1 ? "disabled" : ""}>Следующий слайд</button>${["countdown", "question"].includes(s.phase) ? '<button data-command="close">Закрыть ответы</button>' : ""}${s.phase === "closed" ? '<button class="primary" data-command="reveal">Показать правильный ответ</button>' : ""}`;
    $("#finish-zone").innerHTML = ["lobby", "finished"].includes(s.phase) ? "" :
      '<button class="finish-game" data-command="finish">Завершить игру</button>';
    $$("[data-command]").forEach(
      (b) =>
        (b.onclick = () => {
          if (
            b.dataset.command === "finish" &&
            !confirm("Завершить игру и показать итоговый рейтинг?")
          )
            return;
          hostControl(b.dataset.command);
        }),
    );
    $$("[data-goto]").forEach((b) =>
      b.classList.toggle("active", Number(b.dataset.goto) === s.idx),
    );
  }
  $("#live-status").innerHTML =
    `<span class="online">● Соединение есть</span> · ${phaseLabel(s.phase)} · слайд ${s.idx + 1} / ${s.total}${s.slide?.type === "question" ? ` · ответили ${s.answerCount || 0} / ${s.count}` : ""}`;
  const footer = $("#live-canvas .slide-footer");
  if (footer && s.slide?.type === "question")
    footer.textContent = `${s.answerCount || 0} / ${s.count} ответов`;
  $("#player-count").textContent = s.count + " / " + s.capacity;
  const players = s.players
    .map(
      (p) =>
        `<div class="player-row"><span>${esc(p.name)}</span><button class="ghost danger" data-remove-player="${esc(p.id)}">Убрать</button></div>`,
    )
    .join("");
  if ($("#player-list").innerHTML !== players) {
    $("#player-list").innerHTML = players;
    $$("[data-remove-player]").forEach(
      (b) =>
        (b.onclick = () => {
          if (confirm("Убрать этого участника из игры?"))
            hostControl("remove", { player_id: b.dataset.removePlayer });
        }),
    );
  }
  $("#join-url").textContent = s.joinUrl;
  syncClock(s);
}
async function hostControl(action, extra = {}) {
  if (!liveCode) return;
  try {
    const s = await api(`/api/host/session/${liveCode}/control`, {
      action,
      ...extra,
    });
    applyHost(s);
  } catch (e) {
    toast(e.message);
  }
}
// Anchor server time to the monotonic clock. A push has no measured
// round trip, so it can bootstrap the clock but never reset a good sample.
let offset = null, bestRTT = Infinity, sampledAt = -Infinity;
const clockOptions = () => ({signal: window.AbortSignal?.timeout?.(6000)});
function syncOffset(s, sent) {
  const now = performance.now();
  if (!Number.isFinite(s.serverTime)) return;
  if (offset === null) offset = s.serverTime * 1000 - now;
  const rtt = now - sent;
  if (!Number.isFinite(rtt) || rtt < 0 || rtt >= 1800) return;
  if (now - sampledAt < 30000 && rtt >= bestRTT) return;
  offset = s.serverTime * 1000 - (sent + now) / 2;
  bestRTT = rtt;
  sampledAt = now;
}
function applyHost(s, sent) {
  if (s.code !== liveCode || s.serverTime < (liveState?.serverTime || 0)) return;
  syncOffset(s, sent);
  liveState = s;
  connection(true);
  if ($("#live-canvas")) updateLive();
  else renderLive();
}
function remaining(s) {
  const target = s.phase === "countdown" ? s.starts : s.ends;
  return Math.max(0, Math.ceil((target * 1000 - (performance.now() + offset)) / 1000));
}
function syncClock(s) {
  if (!s) return;
  $$(".clock").forEach((el) => (el.textContent = remaining(s)));
  $$("[data-countdown]").forEach(
    (el) => (el.textContent = Math.max(1, remaining(s))),
  );
}
function rankingHTML(s, mobile = false) {
  const ranking = s.ranking || [],
    final = s.phase === "finished" || s.slide?.final,
    title =
      s.phase === "finished"
        ? "Наши победители"
        : s.slide?.title || "Таблица лидеров";
  let html = `<div class="${mobile ? "mobile-ranking" : "ranking-content"}"><h1>${esc(title)}</h1>`;
  if (final && ranking.length)
    html += `<div class="podium">${ranking
      .slice(0, 3)
      .map(
        (p, i) =>
          `<div class="podium-place"><b>${i + 1}</b><span>${esc(p.name)}</span><small>${p.points} очков</small></div>`,
      )
      .join("")}</div>`;
  const rows = mobile ? ranking : ranking.slice(final ? 3 : 0, final ? 6 : 8);
  html += rows
    .map(
      (p, i) =>
        `<div class="rank-row ${s.me?.id === p.id ? "mine" : ""}"><span class="rank">${mobile ? i + 1 : final ? i + 4 : i + 1}</span><span class="person">${esc(p.name)}${s.me?.id === p.id ? " · ты" : ""}</span><strong>${p.points}</strong></div>`,
    )
    .join("");
  if (!ranking.length) html += "<p>Пока нет участников</p>";
  return html + "</div>";
}
function stableHash(value) {
  let hash = 0;
  for (const char of String(value || "")) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}
function lobbyPlayersHTML(s) {
  const players = [...(s.players || [])].sort((a, b) => stableHash(a.id) - stableHash(b.id));
  const colors = ["amber", "blue", "violet", "coral", "cyan", "pink"];
  return players.map((player, index) => {
    const hash = stableHash(player.id || player.name),
      col = index % 5,
      row = Math.floor(index / 5),
      jitterX = (hash % 7) - 3,
      jitterY = ((hash >>> 3) % 5) - 2,
      rotate = (hash % 9) - 4,
      color = colors[hash % colors.length];
    return '<span class="lobby-player-pill ' + color + '" style="--pill-x:' + (8 + col * 18 + jitterX) + '%;--pill-y:' + (8 + row * 17 + jitterY) + '%;--pill-r:' + rotate + 'deg;--pill-delay:' + Math.min(index, 14) * 45 + 'ms">' + esc(player.name) + '</span>';
  }).join("");
}
function screenHTML(s) {
  if (s.phase === "lobby")
    return `${backdrop(s.slide, s.theme, s.phase)}<div class="lobby-content"><div class="lobby-left"><div class="eyebrow" style="font-size:1.2cqw">Играем каждый за себя</div><h1>${esc(s.name)}</h1><p>Наведи камеру. Введи имя.<br>И покажи, кто здесь всё знает.</p><div class="lobby-code">${s.code}</div><div class="lobby-count"><strong>${s.count}</strong> / ${s.capacity}<span>участников присоединилось</span></div><div class="lobby-player-field"><div class="lobby-player-field-label">Участники</div>${lobbyPlayersHTML(s)}</div></div><div class="qr-card"><img src="/api/qr/${s.code}" alt="QR-код для входа в игру"><p>Сканируй камерой — приложение не нужно</p></div></div>`;
  if (s.phase === "countdown")
    return `${backdrop(s.slide, s.theme, s.phase)}<div class="countdown-content"><p>Сейчас будет вопрос</p><div class="countdown-number" data-countdown>${remaining(s)}</div><p>Телефоны наготове</p></div>`;
  if (s.phase === "leaderboard" || s.phase === "finished")
    return backdrop(s.slide, s.theme, s.phase) + rankingHTML(s);
  return s.slide
    ? slideHTML(s.slide, s.theme, { state: s })
    : backdrop(s.slide, s.theme, s.phase);
}
let publicCode = "",
  publicState = null,
  publicKey = "",
  isPlayer = false,
  playerToken = "",
  joined = false,
  requestingAnswer = false,
  publicStopped = false,
  networkFailures = 0;
function connection(ok) {
  if (ok) {
    networkFailures = 0;
    $("#connection")?.remove();
  } else {
    networkFailures++;
    if (networkFailures >= 3 && !$("#connection"))
      document.body.insertAdjacentHTML(
        "afterbegin",
        '<div class="connection" id="connection">Связь прервалась. Пробуем подключиться снова…</div>',
      );
  }
}
let tokenStorage = localStorage;
let tokenKey = "";
async function startPublic(code, player) {
  publicCode = code;
  const testId = new URLSearchParams(location.search).get("test");
  tokenStorage = testId ? sessionStorage : localStorage;
  tokenKey = "shu-player-" + code + (testId ? "-test-" + testId : "");
  isPlayer = player;
  playerToken = player ? tokenStorage.getItem(tokenKey) || "" : "";
  joined = !!playerToken;
  root.innerHTML = '<div class="auth muted">Подключаемся к игре…</div>';
  await pollPublic();
}
let warmed = [], warmKey = "";
function applyPublic(s, sent) {
  if (publicStopped || s.code !== publicCode || (joined && !s.me) ||
      s.serverTime < (publicState?.serverTime || 0)) return;
  syncOffset(s, sent);
  connection(true);
  publicState = s;
  if (!isPlayer && s.phase === "countdown" && warmKey !== s.code + ":" + s.starts) {
    warmKey = s.code + ":" + s.starts;
    warmed = [...new Set((s.preload || []).map(safeMedia).filter(Boolean))].map(url => {
      const video = /\.(mp4|webm)$/i.test(url);
      const el = video ? document.createElement("video") : new Image();
      if (video) { el.muted = true; el.preload = "auto"; el.playsInline = true; }
      el.src = url;
      return el;
    });
  }
  if (isPlayer && !joined) return joinScreen(s);
  renderPublic(s);
  if (!isPlayer) audioState(s);
}
async function pollPublic() {
  if (!publicCode || publicStopped) return;
  const token = playerToken, code = publicCode;
  try {
    const sent = performance.now();
    const s = await api("/api/session/" + code, undefined, {
      ...clockOptions(),
      headers: token ? { "X-Player-Token": token } : {},
    });
    if (token === playerToken && code === publicCode) applyPublic(s, sent);
  } catch (e) {
    if (token !== playerToken || code !== publicCode) return;
    if (e.status === 403) {
      publicStopped = true;
      root.innerHTML = `<div class="auth"><h2>${esc(e.message)}</h2><p class="muted">Обратись к ведущему.</p></div>`;
    } else if (e.status === 401) {
      tokenStorage.removeItem(tokenKey);
      playerToken = "";
      joined = false;
      publicKey = "";
    } else if (e.status === 404) {
      publicStopped = true;
      root.innerHTML = `<div class="auth"><h2>${esc(e.message)}</h2><a href="/">Ввести код игры</a></div>`;
    } else connection(false);
  }
}
function joinScreen(s) {
  if ($("#join-form")) {
    $("#join-count").textContent = `Уже в игре: ${s.count} / ${s.capacity}`;
    return;
  }
  root.innerHTML = `<div class="join-shell">${brand()}<h1>${esc(s.name)}</h1><p class="muted">Каждый играет сам. Правильнее и быстрее — выше в рейтинге.</p><form id="join-form"><label for="player-name">Как тебя представить?</label><input id="player-name" autocomplete="nickname" maxlength="32" minlength="2" placeholder="Твоё имя" required><button class="primary">Я в игре</button></form><p id="join-count" class="hint">Уже в игре: ${s.count} / ${s.capacity}</p><p class="hint">Сохрани эту вкладку: по ней восстановится участие. Имя будет видно на общем экране.</p></div>`;
  on("#join-form", "submit", async (e) => {
    e.preventDefault();
    const b = $("#join-form button");
    b.disabled = true;
    try {
      const r = await api(`/api/session/${publicCode}/join`, {
        name: $("#player-name").value,
      });
      playerToken = r.token;
      tokenStorage.setItem(tokenKey, r.token);
      joined = true;
      publicKey = "";
      await pollPublic();
    } catch (err) {
      toast(err.message);
    } finally {
      if (b.isConnected) b.disabled = false;
    }
  });
}
function syncPublicStats(s) {
  const footer = $(".display-mode .slide-footer");
  if (footer && s.slide?.type === "question")
    footer.textContent = `${s.answerCount || 0} / ${s.count} ответов`;
  const count = $(".lobby-count");
  if (count) {
    const number = count.querySelector("strong");
    if (number) number.textContent = s.count;
  }
  const mobileCount = $(".player-wait .big-code");
  if (mobileCount) mobileCount.textContent = `${s.count} / ${s.capacity}`;
}
function renderPublic(s) {
  const key = JSON.stringify([
    s.idx,
    s.phase,
    s.myAnswer,
    s.slide?.id,
    s.phase === "leaderboard" || s.phase === "finished" ? s.ranking : null,
    s.phase === "lobby" ? s.players?.map((p) => p.id).join(",") : null,
  ]);
  if (key === publicKey) {
    syncPublicStats(s);
    syncClock(s);
    return;
  }
  publicKey = key;
  const previousBackground = currentBackground(root);
  if (!isPlayer) {
    root.innerHTML = `<div class="display-mode" style="${themeStyle(s.theme)}"><div class="display-tools row"><button id="fullscreen">Полный экран</button></div><div class="stage-wrap"><div class="stage ${stageBase(s.theme)}" style="${themeStyle(s.theme)}">${screenHTML(s)}</div></div></div>`;
    ensureAudioButton();
    on("#fullscreen", "click", () => {
      if (!document.fullscreenElement)
        document.documentElement
          .requestFullscreen()
          .catch(() => toast("Используй F11 в браузере"));
      else document.exitFullscreen();
    });
  } else {
    let content = "";
    if (s.phase === "lobby")
      content = `${backdrop(s.slide, s.theme, s.phase)}<div class="player-wait"><div class="eyebrow">Ты на месте</div><h1>Привет, ${esc(s.me?.name)}!</h1><p class="muted">Ждём остальных и сигнал ведущего.</p><div class="big-code">${s.count} / ${s.capacity}</div><p>Телефон — твой игровой пульт.<br>Во время вопросов выбирай один ответ.</p></div>`;
    else if (s.phase === "countdown")
      content = `${backdrop(s.slide, s.theme, s.phase)}<div class="player-wait"><h1>Приготовься!</h1><div class="countdown-number" data-countdown>${remaining(s)}</div><p>Вопрос появится через несколько секунд</p></div>`;
    else if (s.phase === "leaderboard" || s.phase === "finished")
      content = backdrop(s.slide, s.theme, s.phase) + rankingHTML(s, true);
    else {
      let status = "";
      if (s.phase === "question" && s.myAnswer)
        status = "Ответ принят. Ждём остальных.";
      if (s.phase === "closed")
        status = "Время вышло. Сейчас узнаем правильный ответ.";
      if (s.phase === "reveal")
        status = s.myAnswer
          ? `${s.myAnswer.points > 0 ? "Верно!" : "В этот раз мимо."} +${s.myAnswer.points} очков`
          : "В этом вопросе ты не ответил.";
      content = `<div class="stage player-stage ${stageBase(s.theme)}" style="${themeStyle(s.theme)}">${status ? `<div class="player-status">${esc(status)}</div>` : ""}${slideHTML(s.slide, s.theme, { player: true, state: s })}</div>`;
    }
    root.innerHTML = `<div class="player-shell" style="${themeStyle(s.theme)}"><div class="player-topbar"><span>${esc(s.me?.name)}</span><strong>${s.phase === "question" ? '<span class="clock"></span> сек.' : phaseLabel(s.phase)}</strong></div>${content}</div>`;
    $$("[data-choice]").forEach(
      (b) => (b.onclick = () => submitAnswer(Number(b.dataset.choice))),
    );
  }
  restoreBackground(root, previousBackground);
  syncClock(s);
}
async function submitAnswer(choice) {
  if (
    requestingAnswer ||
    publicState?.phase !== "question" ||
    publicState.myAnswer
  )
    return;
  requestingAnswer = true;
  $$("[data-choice]").forEach((b) => (b.disabled = true));
  try {
    const s = publicState;
    await api(
      `/api/session/${publicCode}/answer`,
      { choice, slide_id: s.slide.id },
      { headers: { "X-Player-Token": playerToken } },
    );
    publicKey = "";
    await pollPublic();
  } catch (e) {
    toast(e.message);
    publicKey = "";
    await pollPublic();
  } finally {
    requestingAnswer = false;
  }
}
function entryScreen() {
  root.innerHTML = `<div class="join-shell">${brand()}<div class="eyebrow" style="margin-top:50px">Игра начинается здесь</div><h1>Есть код?<br>Ты почти в игре.</h1><p class="muted">Введи шесть цифр с экрана ведущего.</p><form id="code-form"><label for="entry-code">Код игры</label><input id="entry-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000" required><button class="primary">Присоединиться</button></form></div>`;
  on("#code-form", "submit", (e) => {
    e.preventDefault();
    location.href = "/play/" + $("#entry-code").value;
  });
}
let audioOn = false,
  bgAudio = null,
  bgSource = "",
  audioLastKey = "",
  lastAnswerCount = 0,
  lastCountdown = -1;
function ensureAudioButton() {
  if ($("#audio-toggle")) return;
  const b = document.createElement("button");
  b.id = "audio-toggle";
  b.className = "audio-toggle";
  b.textContent = audioOn ? "Звук включён" : "Включить звук";
  document.body.appendChild(b);
  b.onclick = () => {
    audioOn = !audioOn;
    if (audioOn) sound("click", publicState?.theme || {});
    else bgAudio?.pause();
    b.textContent = audioOn ? "Звук включён" : "Включить звук";
    b.classList.toggle("is-on", audioOn);
    if (publicState) audioState(publicState, true);
  };
}
function sound(key, theme) {
  if (!audioOn) return;
  const custom = safeMedia(theme.audio?.[key]);
  const builtins = {
    countdown: "/static/builtins/countdown.mp3",
    click: "/static/builtins/click.mp3",
    reveal: "/static/builtins/reveal.mp3",
    winner: "/static/builtins/winner.mp3",
  };
  const url = custom || builtins[key];
  if (!url) return;
  const a = new Audio(url);
  a.volume = key === "click" ? 0.32 : 0.65;
  a.play().catch(() => {});
}
function audioState(s, force = false) {
  if (!audioOn) return;
  const source = safeMedia(s.theme.audio?.background || "");
  if (source !== bgSource) {
    bgAudio?.pause();
    bgSource = source;
    bgAudio = source ? new Audio(source) : null;
    if (bgAudio) bgAudio.loop = true;
  }
  if (bgAudio) {
    bgAudio.volume = ["question", "countdown"].includes(s.phase) ? 0.09 : 0.18;
    if (s.phase === "finished") bgAudio.pause();
    else if (bgAudio.paused) bgAudio.play().catch(() => {});
  }
  const key = [s.idx, s.phase].join("|");
  if (key !== audioLastKey || force) {
    audioLastKey = key;
    lastCountdown = -1;
    if (s.phase === "reveal") sound("reveal", s.theme);
    if (s.phase === "leaderboard" || s.phase === "finished")
      sound("winner", s.theme);
    lastAnswerCount = s.answerCount || 0;
  }
  if (s.phase === "question" && (s.answerCount || 0) > lastAnswerCount) {
    sound("click", s.theme);
    lastAnswerCount = s.answerCount;
  }
  if (s.phase === "countdown") {
    const n = remaining(s);
    if (n !== lastCountdown && n > 0) {
      lastCountdown = n;
      sound("countdown", s.theme);
    }
  }
}
let polling = false;
setInterval(async () => {
  if (window.quizRealtimeReady?.()) return;
  if (polling) return;
  polling = true;
  try {
    if (liveCode) {
      const sent = performance.now();
      const s = await api("/api/host/session/" + liveCode, undefined, clockOptions());
      applyHost(s, sent);
    } else if (publicCode) await pollPublic();
  } catch (e) {
    connection(false);
  } finally {
    polling = false;
  }
}, 650);
setInterval(() => {
  syncClock(liveCode ? liveState : publicState);
  if (publicState && !isPlayer) audioState(publicState);
}, 100);
document.addEventListener("keydown", (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === "s" &&
    edit &&
    $("#save")
  ) {
    e.preventDefault();
    saveEdit()
      .then(() => toast("Игра сохранена"))
      .catch((err) => toast(err.message));
  }
});
window.addEventListener("beforeunload", (e) => {
  if (dirty && $("#save")) {
    e.preventDefault();
    e.returnValue = "";
  }
});
const path = location.pathname.split("/").filter(Boolean);
if (path[0] === "host") startHost();
else if (["play", "display"].includes(path[0]) && /^\d{6}$/.test(path[1]))
  startPublic(path[1], path[0] === "play");
else entryScreen();
