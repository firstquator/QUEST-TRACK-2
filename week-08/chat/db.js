// ─────────────────────────────────────────────────────────────
// 데이터베이스와 주고받는 코드는 모두 이 파일 한곳에 모아 둔다.
// 화면 코드(app.js)는 Firebase 를 직접 부르지 않고, 여기 있는 함수만 쓴다.
//
// 이 파일이 지키는 것
// - 주고받는 값은 모두 Realtime Database 의 apps/firstquator/rooms/<방 코드> 아래에 둔다.
// - 화면에는 서버가 받아 준 값만 넘긴다. 내가 쓴 값은 서버가 받았다고 답할 때까지 숨긴다.
// - 보안 규칙은 선생님이 게시한 것(../database.rules.json)에 맞춘다. 규칙은 고치지 않는다.
// ─────────────────────────────────────────────────────────────

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import {
  getAuth,
  signInAnonymously,
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  push,
  remove,
  onValue,
  query,
  limitToLast,
  onDisconnect,
  runTransaction,
  serverTimestamp,
  goOffline,
  goOnline,
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-database.js";

// 선생님이 우리 반에 만들어 준 Firebase 프로젝트.
// 웹 앱용 설정값은 공개해도 되는 이름표다. 데이터는 보안 규칙이 지킨다.
const firebaseConfig = {
  apiKey: "AIzaSyBHAxOD0IbfXH7YK6uY4gI8bxf7dS3gszE",
  authDomain: "quest08-realtime-test.firebaseapp.com",
  databaseURL: "https://quest08-realtime-test-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "quest08-realtime-test",
  storageBucket: "quest08-realtime-test.firebasestorage.app",
  messagingSenderId: "318241573036",
  appId: "1:318241573036:web:ef37549ffaf0fe5adb7709",
};

// 반 친구들과 같은 데이터베이스를 쓰므로, 내 방은 모두 내 GitHub 아이디(소문자) 아래에 만든다.
const APP_ID = "firstquator";
const ROOMS_PATH = `apps/${APP_ID}/rooms`;

// 보안 규칙과 같은 한계
const ROOM_CODE_PATTERN = /^[A-Z0-9]{4}$/;
export const NAME_MAX = 10;
export const TEXT_MAX = 200;

// 방 코드에 쓸 글자. 헷갈리는 O·0·I·1 은 뺐다. (32글자라 고르게 뽑힌다)
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
// 화면에 보여 줄 최근 대화 수
const MESSAGE_LIMIT = 100;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

// 이 파일이 직접 만드는 오류. message 는 화면에 그대로 보여 줄 수 있는 글이다.
export class ChatError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ChatError";
    this.code = code;
  }
}

function roomRef(code, path = "") {
  return ref(db, `${ROOMS_PATH}/${code}${path ? `/${path}` : ""}`);
}

function myUid() {
  const user = auth.currentUser;
  if (!user) throw new ChatError("not-signed-in", "아직 로그인이 안 됐어요. 페이지를 새로 고쳐 주세요.");
  return user.uid;
}

function isPermissionDenied(err) {
  return /permission[_ ]denied/i.test(`${err?.code ?? ""} ${err?.message ?? ""}`);
}

// ── 로그인 ───────────────────────────────────────────────────

// 익명으로 로그인한다. 같은 브라우저로 돌아오면 저장된 로그인을 그대로 써서 같은 사람으로 알아본다.
export async function signIn() {
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser.uid;
  const credential = await signInAnonymously(auth);
  return credential.user.uid;
}

// ── 입력값 다듬기와 검사 (보안 규칙과 같은 기준) ───────────────

export function normalizeRoomCode(text) {
  return String(text ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
}

function checkRoomCode(code) {
  if (!ROOM_CODE_PATTERN.test(code)) {
    throw new ChatError("bad-code", "방 코드는 영어 대문자와 숫자 네 글자예요.");
  }
}

function checkName(name) {
  if (name.length < 1) throw new ChatError("no-name", "별명을 적어 주세요.");
  if (name.length > NAME_MAX) throw new ChatError("long-name", `별명은 ${NAME_MAX}글자까지예요.`);
}

function checkText(text) {
  if (text.length < 1) throw new ChatError("no-text", "보낼 말을 적어 주세요.");
  if (text.length > TEXT_MAX) throw new ChatError("long-text", `한 번에 ${TEXT_MAX}글자까지 보낼 수 있어요.`);
}

export function isRoomCode(text) {
  return ROOM_CODE_PATTERN.test(String(text ?? ""));
}

// ── 초성 퀴즈 도우미 ─────────────────────────────────────────

// 문제로 낼 낱말: 띄어쓰기 없는 한글 2~10글자
const WORD_PATTERN = /^[가-힣]{2,10}$/;
export const WORD_MAX = 10;
const INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";

// 띄어쓰기를 모두 뺀다. "바 나 나" 도 "바나나" 로 본다.
function compact(text) {
  return String(text ?? "").replace(/\s+/g, "");
}

function checkWord(word) {
  if (!WORD_PATTERN.test(word)) {
    throw new ChatError("bad-word", `낱말은 한글 2~${WORD_MAX}글자로 적어 주세요. (영어·숫자·자음만은 안 돼요)`);
  }
}

// "사과" → "ㅅㄱ"
function toInitials(word) {
  return Array.from(word, (ch) => INITIALS[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)]).join("");
}

// 정답 글자를 state 칸에 그대로 두면 누구나 개발자 도구로 볼 수 있다.
// 그래서 문제 번호와 정답을 섞은 지문(SHA-256)만 둔다. 답이 맞는지는 같은 지문이 나오는지로 본다.
async function answerHash(quizId, word) {
  const bytes = new TextEncoder().encode(`${quizId}:${word}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// state 칸은 방 사람 누구나 아무 값이나 쓸 수 있으므로, 읽을 때 모양을 확인한다.
function readQuiz(state) {
  const q = state?.quiz;
  if (!q || typeof q !== "object") return null;
  if (typeof q.id !== "string" || typeof q.initials !== "string" || typeof q.hash !== "string") return null;
  const s = q.solved && typeof q.solved === "object" ? q.solved : null;
  return {
    id: q.id,
    by: String(q.by ?? ""),
    byName: String(q.byName ?? ""),
    initials: q.initials,
    hash: q.hash,
    solved: s ? { uid: String(s.uid ?? ""), name: String(s.name ?? ""), answer: String(s.answer ?? "") } : null,
  };
}

function readScores(state) {
  const scores = state?.scores;
  return scores && typeof scores === "object" ? scores : {};
}

function scoreOf(scores, id) {
  const n = Number(scores[id]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// ── 방 만들기와 들어가기 ─────────────────────────────────────

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join("");
}

// 새 방을 만들고 방 코드를 돌려준다. 서버가 받아 준 뒤에만 코드를 돌려준다.
export async function createRoom() {
  const uid = myUid();
  for (let tries = 0; tries < 5; tries += 1) {
    const code = randomCode();
    const ownerRef = roomRef(code, "owner");
    if ((await get(ownerRef)).exists()) continue; // 이미 누가 쓰는 코드
    await set(ownerRef, uid);
    return code;
  }
  throw new ChatError("no-free-code", "빈 방 코드를 찾지 못했어요. 한 번 더 눌러 주세요.");
}

// 별명을 적고 방의 사람이 된다.
export async function joinRoom(rawCode, rawName) {
  const code = normalizeRoomCode(rawCode);
  const name = String(rawName ?? "").trim();
  checkRoomCode(code);
  checkName(name);
  const uid = myUid();
  if (!(await get(roomRef(code, "owner"))).exists()) {
    throw new ChatError("no-room", `${code} 방이 없어요. 방 코드를 다시 확인해 주세요.`);
  }
  await set(roomRef(code, `members/${uid}`), { name });
  return code;
}

// 내가 이 방의 사람인지 서버에 물어본다. 사람이면 별명을, 아니면 null 을 돌려준다.
export async function myNameIn(code) {
  checkRoomCode(code);
  try {
    const snap = await get(roomRef(code, `members/${myUid()}`));
    const name = snap.child("name").val();
    return typeof name === "string" && name ? name : null;
  } catch (err) {
    if (isPermissionDenied(err)) return null; // 방의 사람이 아니면 읽을 수 없다
    throw err;
  }
}

// ── 방 안 ────────────────────────────────────────────────────

// 방에 들어가 사람·접속·대화·퀴즈를 받아 온다.
// handlers.onPeople(people)      사람 목록 [{ uid, name, me, here, checking, score }]
// handlers.onMessages(messages)  대화 목록 [{ id, uid, name, text, at, mine }]
// handlers.onQuiz(quiz)          지금 문제. 없으면 null
//                                { id, initials, byName, byMe, byHere, solved: { name, answer, me } | null }
// handlers.onConnection(state)   "connecting" | "connected" | "reconnecting"
// handlers.onError(err)
// 돌려주는 값: { send(text), postQuiz(word), leave() }
//
// state 칸 모양
//   quiz:   { id, by, byName, initials, hash, solved?: { uid, name, answer } }
//   scores: { <uid>: 맞힌 수 }
export function enterRoom(code, handlers) {
  checkRoomCode(code);
  const uid = myUid();

  let members = {};
  let online = {};
  let messages = [];
  let state = null;
  let myConnection = null;
  let marking = false; // "들어와 있음" 을 적고 서버의 답을 기다리는 중
  let everConnected = false;
  let closed = false;
  // 내가 썼지만 서버가 아직 받아 주지 않은 값의 키. 화면에 넘기지 않는다.
  const waiting = new Set();

  const fail = (err) => {
    if (!closed) handlers.onError(err);
  };

  const isHere = (id) => {
    const value = online[id];
    if (value && typeof value === "object") {
      return Object.keys(value).some((key) => !waiting.has(key));
    }
    return Boolean(value);
  };

  const nameOf = (id) => {
    const name = members[id]?.name;
    return typeof name === "string" ? name : "";
  };

  const showPeople = () => {
    if (closed) return;
    const scores = readScores(state);
    const people = Object.keys(members).map((id) => {
      const here = isHere(id);
      return {
        uid: id,
        name: nameOf(id),
        me: id === uid,
        here,
        checking: id === uid && !here && marking, // 서버가 아직 답하지 않았다
        score: scoreOf(scores, id),
      };
    });
    handlers.onPeople(people);
  };

  const showQuiz = () => {
    if (closed) return;
    const q = readQuiz(state);
    if (!q) {
      handlers.onQuiz(null);
      return;
    }
    handlers.onQuiz({
      id: q.id,
      initials: q.initials,
      byName: nameOf(q.by) || q.byName,
      byMe: q.by === uid,
      byHere: isHere(q.by),
      solved: q.solved
        ? { name: nameOf(q.solved.uid) || q.solved.name, answer: q.solved.answer, me: q.solved.uid === uid }
        : null,
    });
  };

  const stateRef = roomRef(code, "state");

  // 맞힌 사람 기록과 점수 올리기. 여러 사람이 동시에 맞혀도 먼저 서버에 닿은 한 사람만 맞힌 것이 된다.
  // applyLocally: false — 서버가 받아 주기 전에는 내 화면에도 바뀐 값을 보이지 않는다.
  const solve = async (quizId, answer) => {
    const name = nameOf(uid);
    await runTransaction(
      stateRef,
      (current) => {
        const q = readQuiz(current);
        if (!q || q.id !== quizId || q.solved || q.by === uid) return undefined; // 이미 맞혔거나 문제가 바뀌었다
        const scores = readScores(current);
        return {
          ...current,
          quiz: { ...current.quiz, solved: { uid, name, answer } },
          scores: { ...scores, [uid]: scoreOf(scores, uid) + 1 },
        };
      },
      { applyLocally: false },
    );
  };

  const showMessages = () => {
    if (closed) return;
    handlers.onMessages(messages.filter((m) => !waiting.has(m.id)));
  };

  // 지금 이 탭이 방에 들어와 있다고 적는다.
  // 탭마다 따로 적으므로, 탭 두 개 중 하나만 닫으면 남은 탭 덕분에 계속 들어와 있는 것으로 보인다.
  // 연결이 끊기면(탭 닫기, 다른 주소로 가기 등) 서버가 이 표시를 지운다.
  const markHere = async () => {
    const connection = push(roomRef(code, `online/${uid}`));
    myConnection = connection;
    waiting.add(connection.key);
    marking = true;
    try {
      await onDisconnect(connection).remove();
      if (closed) return; // 그 사이 방에서 나왔으면 적지 않는다
      await set(connection, true);
    } catch (err) {
      fail(err);
    } finally {
      waiting.delete(connection.key);
      if (myConnection === connection) marking = false;
      showPeople();
    }
  };

  const stops = [
    onValue(
      roomRef(code, "members"),
      (snap) => {
        members = snap.val() ?? {};
        showPeople();
        showQuiz();
      },
      fail,
    ),
    onValue(
      roomRef(code, "online"),
      (snap) => {
        online = snap.val() ?? {};
        showPeople();
        showQuiz();
      },
      fail,
    ),
    onValue(
      stateRef,
      (snap) => {
        state = snap.val();
        showPeople();
        showQuiz();
      },
      fail,
    ),
    onValue(
      query(roomRef(code, "messages"), limitToLast(MESSAGE_LIMIT)),
      (snap) => {
        const list = [];
        snap.forEach((child) => {
          const m = child.val();
          if (!m || typeof m.text !== "string") return;
          list.push({
            id: child.key,
            uid: m.uid,
            name: typeof m.name === "string" ? m.name : "",
            text: m.text,
            at: typeof m.at === "number" ? m.at : null,
            mine: m.uid === uid,
          });
        });
        list.sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || (a.id < b.id ? -1 : 1));
        messages = list;
        showMessages();
      },
      fail,
    ),
    onValue(ref(db, ".info/connected"), (snap) => {
      if (closed) return;
      const connected = snap.val() === true;
      handlers.onConnection(connected ? "connected" : everConnected ? "reconnecting" : "connecting");
      if (connected) {
        everConnected = true;
        markHere();
      }
    }),
  ];

  const myName = () => {
    const name = nameOf(uid);
    if (!name) throw new ChatError("not-member", "이 방의 별명을 찾지 못했어요. 방에 다시 들어가 주세요.");
    return name;
  };

  return {
    // 말을 보낸다. 보낸 시각은 서버가 받는 순간의 서버 시각으로 적힌다.
    // 지금 문제의 정답이면, 말이 올라간 뒤 맞힌 사람과 점수를 state 칸에 적는다.
    async send(rawText) {
      const text = String(rawText ?? "").trim();
      checkText(text);
      const name = myName();

      const quiz = readQuiz(state);
      let isAnswer = false;
      if (quiz && !quiz.solved) {
        isAnswer = (await answerHash(quiz.id, compact(text))) === quiz.hash;
        if (isAnswer && quiz.by === uid) {
          // 보내면 친구들에게 정답이 보이므로 보내지 않는다.
          throw new ChatError("own-quiz", "내가 낸 문제는 맞힐 수 없어요. 정답이 보이지 않게 이 말은 보내지 않았어요.");
        }
      }

      const messageRef = push(roomRef(code, "messages"));
      waiting.add(messageRef.key);
      try {
        await set(messageRef, { uid, name, text, at: serverTimestamp() });
      } finally {
        waiting.delete(messageRef.key);
        showMessages();
      }

      if (isAnswer) {
        // 말은 이미 올라갔으므로, 여기서 실패하면 보내기 실패가 아니라 따로 알린다.
        solve(quiz.id, compact(text)).catch((err) =>
          fail(new ChatError("solve-failed", `정답을 보냈지만 맞힌 것을 적지 못했어요. ${describeError(err)}`)),
        );
      }
    },

    // 새 문제를 낸다. 모두의 화면에는 초성만 보인다.
    // 다른 사람이 낸 문제를 아직 아무도 못 맞혔고 그 사람이 방에 있으면 낼 수 없다.
    async postQuiz(rawWord) {
      const word = compact(rawWord);
      checkWord(word);
      const name = myName();
      const id = crypto.randomUUID();
      const hash = await answerHash(id, word);
      const initials = toInitials(word);

      let busyWith = "";
      const result = await runTransaction(
        stateRef,
        (current) => {
          busyWith = "";
          const q = readQuiz(current);
          if (q && !q.solved && q.by !== uid && isHere(q.by)) {
            busyWith = nameOf(q.by) || q.byName || "다른 사람";
            return undefined; // 그만둔다
          }
          const base = current && typeof current === "object" ? current : {};
          return { ...base, quiz: { id, by: uid, byName: name, initials, hash } };
        },
        { applyLocally: false },
      );
      if (!result.committed) {
        throw new ChatError("quiz-busy", `아직 ${busyWith} 님의 문제를 푸는 중이에요. 누가 맞히면 새 문제를 낼 수 있어요.`);
      }
    },

    // 방에서 나온다. 들어와 있다는 표시를 지운다.
    leave() {
      if (closed) return;
      closed = true;
      stops.forEach((stop) => stop());
      if (myConnection) remove(myConnection).catch((err) => handlers.onError(err));
    },
  };
}

// ── 페이지를 떠날 때와 돌아올 때 ─────────────────────────────

// 탭을 닫거나, 뒤로 가거나, 다른 주소로 갈 때 연결을 바로 끊는다.
// 연결이 끊기면 서버가 곧바로 "들어와 있음" 표시를 지운다.
export function pauseConnection() {
  goOffline(db);
}

// 뒤로 갔다가 다시 돌아오면 연결을 다시 잇는다. 이어지면 "들어와 있음" 을 다시 적는다.
export function resumeConnection() {
  goOnline(db);
}

// ── 오류를 화면에 보여 줄 글로 바꾸기 ────────────────────────

export function describeError(err) {
  if (err instanceof ChatError) return err.message;
  const code = String(err?.code ?? "");
  const text = `${code} ${err?.message ?? ""}`;
  let message;
  if (/permission[_ ]denied/i.test(text)) {
    message = "데이터베이스가 허락하지 않았어요.";
  } else if (code === "auth/operation-not-allowed" || code === "auth/admin-restricted-operation") {
    message = "익명 로그인이 꺼져 있어요. 선생님께 알려 주세요.";
  } else if (code === "auth/network-request-failed" || /offline/i.test(text)) {
    message = "인터넷에 연결되어 있지 않아요. 연결을 확인하고 다시 해 주세요.";
  } else if (code === "auth/too-many-requests") {
    message = "요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.";
  } else {
    message = `문제가 생겼어요: ${err?.message ?? err}`;
  }
  return code ? `${message} (${code})` : message;
}
