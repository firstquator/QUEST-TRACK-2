// 화면 코드. 데이터베이스와 주고받는 일은 모두 db.js 에 맡긴다.
import {
  signIn,
  createRoom,
  joinRoom,
  myNameIn,
  enterRoom,
  normalizeRoomCode,
  isRoomCode,
  pauseConnection,
  resumeConnection,
  describeError,
} from "./db.js";

const $ = (id) => document.getElementById(id);
const el = {
  status: $("status"),
  error: $("error"),
  lobby: $("lobby"),
  createBtn: $("create-btn"),
  created: $("created"),
  createdCode: $("created-code"),
  joinForm: $("join-form"),
  codeInput: $("code-input"),
  nameInput: $("name-input"),
  joinBtn: $("join-btn"),
  room: $("room"),
  roomCode: $("room-code"),
  leaveBtn: $("leave-btn"),
  peopleCount: $("people-count"),
  peopleList: $("people-list"),
  quizNote: $("quiz-note"),
  quizInitials: $("quiz-initials"),
  quizInfo: $("quiz-info"),
  quizSolved: $("quiz-solved"),
  quizForm: $("quiz-form"),
  quizInput: $("quiz-input"),
  quizBtn: $("quiz-btn"),
  messageList: $("message-list"),
  noMessages: $("no-messages"),
  sendForm: $("send-form"),
  textInput: $("text-input"),
  sendBtn: $("send-btn"),
};

const BASE_TITLE = document.title;
let room = null; // 지금 들어가 있는 방 (db.js 의 enterRoom 결과)
let roomCode = null;
let routing = Promise.resolve();

// ── 알림 글 ─────────────────────────────────────────────────

function showError(what, err) {
  console.error(err);
  el.error.textContent = `${what} ${describeError(err)}`;
  el.error.hidden = false;
}

function clearError() {
  el.error.hidden = true;
  el.error.textContent = "";
}

function setStatus(text, tone = "") {
  el.status.textContent = text;
  el.status.dataset.tone = tone;
}

// ── 주소의 #방코드 로 지금 있는 곳을 정한다 ─────────────────
// 방에 들어가면 주소가 …/#ABCD 가 된다. 뒤로 가면 방에서 나오고, 앞으로 가면 다시 들어간다.

function codeFromHash() {
  const code = normalizeRoomCode(decodeURIComponent(location.hash.slice(1)));
  return isRoomCode(code) ? code : null;
}

function lobbyUrl() {
  return location.pathname + location.search;
}

function route() {
  routing = routing.then(applyRoute, applyRoute);
  return routing;
}

async function applyRoute() {
  const code = codeFromHash();
  if (code && code === roomCode) return;
  leaveRoom();
  if (!code) {
    showLobby();
    return;
  }

  setStatus("방을 확인하는 중…");
  let name;
  try {
    name = await myNameIn(code);
  } catch (err) {
    showLobby();
    showError("방에 들어가지 못했어요.", err);
    return;
  }
  if (codeFromHash() !== code) return; // 그 사이 주소가 바뀌었다

  if (!name) {
    // 아직 이 방의 사람이 아니다. 별명부터 적게 한다.
    history.replaceState(null, "", lobbyUrl());
    showLobby();
    el.codeInput.value = code;
    el.nameInput.focus();
    return;
  }
  openRoom(code);
}

function goToRoom(code) {
  if (codeFromHash() === code) route();
  else location.hash = code;
}

// ── 대기실: 방 만들기와 들어가기 ────────────────────────────

function showLobby() {
  el.room.hidden = true;
  el.lobby.hidden = false;
  document.title = BASE_TITLE;
  setStatus("로그인됨", "ok");
}

el.codeInput.addEventListener("input", () => {
  el.codeInput.value = normalizeRoomCode(el.codeInput.value);
});

el.createBtn.addEventListener("click", async () => {
  el.createBtn.disabled = true;
  el.createBtn.textContent = "만드는 중…";
  try {
    const code = await createRoom();
    clearError();
    el.createdCode.textContent = code;
    el.created.hidden = false;
    el.codeInput.value = code;
    el.nameInput.focus();
  } catch (err) {
    showError("방을 만들지 못했어요.", err);
  } finally {
    el.createBtn.disabled = false;
    el.createBtn.textContent = "방 만들기";
  }
});

el.joinForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  el.joinBtn.disabled = true;
  el.joinBtn.textContent = "들어가는 중…";
  try {
    const code = await joinRoom(el.codeInput.value, el.nameInput.value);
    clearError();
    goToRoom(code);
  } catch (err) {
    showError("방에 들어가지 못했어요.", err);
  } finally {
    el.joinBtn.disabled = false;
    el.joinBtn.textContent = "들어가기";
  }
});

// ── 방 안 ───────────────────────────────────────────────────

function openRoom(code) {
  clearError();
  roomCode = code;
  el.roomCode.textContent = code;
  el.peopleList.replaceChildren();
  el.peopleCount.textContent = "";
  el.messageList.replaceChildren();
  el.noMessages.hidden = true;
  el.sendBtn.disabled = true;
  el.quizBtn.disabled = true;
  renderQuiz(null);
  el.lobby.hidden = true;
  el.room.hidden = false;
  document.title = `${code} · ${BASE_TITLE}`;
  setStatus("서버에 연결하는 중…");

  room = enterRoom(code, {
    onPeople: renderPeople,
    onMessages: renderMessages,
    onQuiz: renderQuiz,
    onConnection: renderConnection,
    onError: (err) => showError("방 소식을 주고받지 못했어요.", err),
  });
  el.textInput.focus({ preventScroll: true }); // 초성 메모지가 화면 밖으로 밀리지 않게
  window.scrollTo(0, 0);
}

function leaveRoom() {
  if (!room) return;
  room.leave();
  room = null;
  roomCode = null;
}

el.leaveBtn.addEventListener("click", () => {
  history.pushState(null, "", lobbyUrl());
  route();
});

function renderConnection(state) {
  if (state === "connected") setStatus("연결됨", "ok");
  else if (state === "reconnecting") setStatus("연결이 끊겼어요. 다시 연결하는 중…", "warn");
  else setStatus("서버에 연결하는 중…");
}

// 사람마다 스티커 색을 하나 고른다 (산호·노랑·청록). 같은 사람은 늘 같은 색.
function stickerTone(uid) {
  let sum = 0;
  for (const ch of uid) sum = (sum + ch.charCodeAt(0)) % 997;
  return ["coral", "yellow", "teal"][sum % 3];
}

function starIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("star");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M12 2.6l2.8 5.9 6.5.8-4.8 4.5 1.2 6.4L12 17l-5.7 3.2 1.2-6.4-4.8-4.5 6.5-.8z");
  svg.append(path);
  return svg;
}

function renderPeople(people) {
  people.sort((a, b) => Number(b.me) - Number(a.me) || Number(b.here) - Number(a.here) || a.name.localeCompare(b.name, "ko"));
  const items = people.map((person) => {
    const li = document.createElement("li");
    li.className = person.here ? "person here" : "person away";

    // 별명 첫 글자를 넣은 동그란 스티커. 들어와 있으면 청록 점이 붙는다.
    const sticker = document.createElement("span");
    sticker.className = `sticker tone-${stickerTone(person.uid)}`;
    sticker.setAttribute("aria-hidden", "true");
    sticker.textContent = Array.from(person.name || "?")[0];
    const dot = document.createElement("span");
    dot.className = "dot";
    sticker.append(dot);

    const info = document.createElement("span");
    info.className = "person-info";
    const name = document.createElement("span");
    name.className = "person-name";
    name.textContent = person.name || "(별명 없음)";
    if (person.me) {
      const me = document.createElement("span");
      me.className = "me-tag";
      me.textContent = "나";
      name.append(" ", me);
    }
    const state = document.createElement("span");
    state.className = "person-state";
    state.textContent = person.here ? "들어와 있음" : person.checking ? "확인하는 중…" : "나가 있음";
    info.append(name, state);

    // 점수: 노란 별 옆에 숫자
    const score = document.createElement("span");
    score.className = "score";
    const number = document.createElement("span");
    number.textContent = String(person.score);
    const unit = document.createElement("span");
    unit.className = "sr-only";
    unit.textContent = "점";
    score.append(starIcon(), number, unit);

    li.append(sticker, info, score);
    return li;
  });
  el.peopleList.replaceChildren(...items);
  const hereCount = people.filter((p) => p.here).length;
  el.peopleCount.textContent = `${hereCount}/${people.length}`;
  el.sendBtn.disabled = false;
  el.quizBtn.disabled = false;
}

// ── 초성 퀴즈 ───────────────────────────────────────────────

// 바로 전에 화면에 그린 문제. 보고 있던 문제를 누가 맞힌 순간을 알아내는 데 쓴다.
let shownQuiz = null;

// 애니메이션을 처음부터 다시 틀기
function replay(node, className) {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
}

function setInitials(text) {
  el.quizInitials.textContent = text;
  // 글자 수에 맞춰 메모지 안에 꽉 차게 크기를 정한다
  el.quizInitials.style.setProperty("--len", String(Math.max(2, Array.from(text).length)));
}

function renderQuiz(quiz) {
  const before = shownQuiz;
  shownQuiz = quiz ? { id: quiz.id, solved: Boolean(quiz.solved) } : null;

  if (!quiz) {
    setInitials("?");
    el.quizInitials.classList.add("blank");
    el.quizInfo.textContent = "아직 문제가 없어요. 아래에 낱말을 적어 첫 문제를 내 보세요.";
    el.quizSolved.hidden = true;
    return;
  }

  setInitials(quiz.initials);
  el.quizInitials.classList.remove("blank");

  if (quiz.solved) {
    el.quizSolved.replaceChildren();
    const who = document.createElement("strong");
    who.textContent = `${quiz.solved.name || "(별명 없음)"} 님이 맞혔습니다`;
    const answer = document.createElement("span");
    answer.textContent = `정답: ${quiz.solved.answer}`;
    el.quizSolved.append(who, answer);
    el.quizSolved.hidden = false;
    if (before && before.id === quiz.id && !before.solved) {
      // 보고 있던 문제를 방금 누가 맞혔다: 메모지가 튀어 오르고 도장이 찍힌다
      replay(el.quizNote, "jump");
      replay(el.quizSolved, "stamped");
    }
    el.quizInfo.textContent = "누구나 새 문제를 낼 수 있어요.";
    return;
  }

  el.quizSolved.hidden = true;
  if (!before || before.id !== quiz.id) replay(el.quizNote, "fresh"); // 새 문제가 붙었다
  if (quiz.byMe) {
    el.quizInfo.textContent = "내가 낸 문제예요. 친구들이 대화창에 답을 쓸 때까지 기다려요.";
  } else if (quiz.byHere) {
    el.quizInfo.textContent = `${quiz.byName || "(별명 없음)"} 님이 낸 문제예요. 대화창에 답을 써 보세요.`;
  } else {
    el.quizInfo.textContent = `${quiz.byName || "(별명 없음)"} 님이 낸 문제예요. 대화창에 답을 써 보세요. 문제 낸 사람이 나가 있어서 새 문제를 낼 수도 있어요.`;
  }
}

el.quizForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!room) return;
  el.quizBtn.disabled = true;
  el.quizBtn.textContent = "내는 중…";
  try {
    await room.postQuiz(el.quizInput.value);
    el.quizInput.value = "";
    clearError();
  } catch (err) {
    showError("문제를 내지 못했어요.", err);
  } finally {
    el.quizBtn.disabled = false;
    el.quizBtn.textContent = "문제 내기";
  }
});

const timeFormat = new Intl.DateTimeFormat("ko-KR", { hour: "numeric", minute: "2-digit" });
const dayTimeFormat = new Intl.DateTimeFormat("ko-KR", {
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function formatAt(at) {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return (today ? timeFormat : dayTimeFormat).format(date);
}

function renderMessages(messages) {
  const list = el.messageList;
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const lastBefore = list.lastElementChild?.dataset.id;

  const items = messages.map((m) => {
    const li = document.createElement("li");
    li.className = m.mine ? "message mine" : "message";
    li.dataset.id = m.id;

    const meta = document.createElement("div");
    meta.className = "meta";
    const who = document.createElement("span");
    who.className = "who";
    who.textContent = m.name || "(별명 없음)";
    meta.append(who);
    if (m.at !== null) {
      const time = document.createElement("time");
      time.dateTime = new Date(m.at).toISOString();
      time.textContent = formatAt(m.at);
      meta.append(time);
    }

    const text = document.createElement("p");
    text.className = "text";
    text.textContent = m.text;

    li.append(meta, text);
    return li;
  });
  list.replaceChildren(...items);
  el.noMessages.hidden = messages.length > 0;

  const last = messages.at(-1);
  const newMine = last && last.mine && last.id !== lastBefore;
  if (nearBottom || newMine) list.scrollTop = list.scrollHeight;
}

el.sendForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!room) return;
  const text = el.textInput.value;
  if (!text.trim()) return;
  el.textInput.value = "";
  try {
    await room.send(text);
    clearError();
  } catch (err) {
    if (!el.textInput.value) el.textInput.value = text; // 못 보낸 말은 돌려놓는다
    showError("말을 보내지 못했어요.", err);
  }
});

// ── 페이지를 떠날 때와 돌아올 때 ────────────────────────────

window.addEventListener("pagehide", () => pauseConnection());
window.addEventListener("pageshow", (event) => {
  if (event.persisted) resumeConnection();
});
window.addEventListener("hashchange", route);

// ── 시작 ───────────────────────────────────────────────────

async function start() {
  setStatus("로그인하는 중…");
  try {
    await signIn();
  } catch (err) {
    setStatus("로그인하지 못했어요", "warn");
    showError("로그인하지 못했어요.", err);
    return;
  }
  el.createBtn.disabled = false;
  el.joinBtn.disabled = false;
  route();
}

start();
