/* Giải phẫu răng – Hệ thống ôn thi. Không cần server, không cần API key. */
'use strict';
const STORE_KEY = 'gpr_exam_system_v1';
const SRC_LABEL = { LECTURER_ORIGINAL: 'Giảng viên', STUDY_GUIDE_DERIVED: 'Study Guide', EXTENDED: 'Mở rộng', PREDICTED: 'Đề dự đoán' };
const SRC_CLS = { LECTURER_ORIGINAL: 'src-L', STUDY_GUIDE_DERIVED: 'src-S', EXTENDED: 'src-E', PREDICTED: 'src-S' };
const DIFF_LABEL = { easy: 'Dễ', medium: 'Trung bình', hard: 'Khó' };
const TABS = [
  ['dashboard', '🏠', 'Tổng quan'], ['bank', '📚', 'Câu hỏi'], ['practice', '✏️', 'Luyện'],
  ['mock', '⏱️', 'Thi thử'], ['flash', '🃏', 'Thẻ'], ['wrong', '❌', 'Câu sai'],
  ['stats', '📊', 'Thống kê'], ['settings', '⚙️', 'Cài đặt']
];

let Q = [], QMAP = {}, MOCKS = [], CHAPTERS = [];
let S = null;          // persisted state
let view = 'dashboard';
let P = null;          // practice session
let E = null;          // running exam (mirrors S.examInProgress)
let F = null;          // flashcard session
let timerHandle = null;

/* ---------- storage ---------- */
function blankState() {
  return { v: 1, answers: {}, wrong: {}, flash: {}, exams: [], history: [], settings: { examMinutes: 60, examOnePerPage: true }, examInProgress: null };
}
function safeGet() {
  try { const raw = localStorage.getItem(STORE_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { toast('Không lưu được tiến độ (bộ nhớ trình duyệt bị chặn).'); } }
function loadState() {
  const s = safeGet(); const b = blankState();
  S = s && typeof s === 'object' ? Object.assign(b, s) : b;
  S.settings = Object.assign(blankState().settings, S.settings || {});
}

/* ---------- helpers ---------- */
const $ = sel => document.querySelector(sel);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (a, b) => b ? Math.round(a * 100 / b) : 0;
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function ask(msg, okText) {
  return new Promise(res => {
    const w = document.createElement('div'); w.className = 'modal';
    w.innerHTML = `<div class="card dlg" role="dialog" aria-modal="true"><p>${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-x="0">Hủy</button><button class="btn pri" data-x="1">${esc(okText || 'Đồng ý')}</button></div></div>`;
    w.addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (!b && e.target !== w) return; w.remove(); res(!!b && b.dataset.x === '1'); });
    document.body.appendChild(w); w.querySelector('[data-x="1"]').focus();
  });
}
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }
function fmtTime(sec) { sec = Math.max(0, Math.floor(sec)); const m = Math.floor(sec / 60), s = sec % 60; return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`; }
function fmtDate(ts) { const d = new Date(ts); return d.toLocaleDateString('vi-VN') + ' ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }); }
function chShort(n) { return 'Ch.' + n; }
function chName(n) { const q = Q.find(x => x.chapterNo === n); return q ? q.chapter : 'Chương ' + n; }

function tags(q) {
  let h = `<span class="tag ${SRC_CLS[q.source]}">${SRC_LABEL[q.source]}</span><span class="tag">${chShort(q.chapterNo)}</span>`;
  if (q.difficulty) h += `<span class="tag">${DIFF_LABEL[q.difficulty]}</span>`;
  if (q.warning) h += `<span class="tag warn">⚠ ${q.reviewStatus === 'AMBIGUOUS' ? 'Có thể nhiều đáp án' : 'Cần giảng viên xác nhận'}</span>`;
  return h;
}
function warnBox(q) { return q.warning ? `<div class="warnbox"><b>Lưu ý:</b> ${esc(q.reviewNote)}</div>` : ''; }
function imgTag(q) { return q.image ? `<img class="q-img" src="${esc(q.image)}" alt="Hình minh họa câu ${esc(q.originalNumber)}">` : ''; }

function recordAnswer(qid, choice, mode) {
  const q = QMAP[qid]; const ok = choice === q.correctAnswer;
  const a = S.answers[qid] || { n: 0, c: 0 };
  a.n++; if (ok) a.c++; a.last = ok; a.ts = Date.now(); S.answers[qid] = a;
  if (!ok) S.wrong[qid] = (S.wrong[qid] || 0) + 1;
  S.history.push({ ts: Date.now(), m: mode, q: qid, ok });
  if (S.history.length > 3000) S.history = S.history.slice(-3000);
  return ok;
}

/* ---------- data load ---------- */
async function loadData() {
  if (window.__GPR_DATA__) { Q = window.__GPR_DATA__.questions; MOCKS = window.__GPR_DATA__.mocks; }
  else {
    const [a, b] = await Promise.all([fetch('questions.json'), fetch('mock-exams.json')]);
    if (!a.ok || !b.ok) throw new Error('Không tải được dữ liệu câu hỏi.');
    Q = await a.json(); MOCKS = await b.json();
  }
  QMAP = Object.fromEntries(Q.map(q => [q.id, q]));
  CHAPTERS = [...new Set(Q.map(q => q.chapterNo))].sort((a, b) => a - b);
}

/* ---------- shell ---------- */
function renderTabs() {
  $('#tabs').innerHTML = TABS.map(([k, ic, l]) => `<button class="${k === view ? 'on' : ''}" data-tab="${k}"><span class="ic">${ic}</span>${l}</button>`).join('');
}
async function go(v) {
  if (E && v !== 'mock' && !(await ask('Bài thi đang làm sẽ được lưu lại, bạn có thể quay lại tiếp tục. Rời trang thi?', 'Rời trang'))) return;
  if (v !== 'mock') { stopTimer(); if (E) { save(); E = null; } }
  view = v; renderTabs(); render(); window.scrollTo(0, 0);
}
function render() {
  const fn = { dashboard: vDashboard, bank: vBank, practice: vPractice, mock: vMock, flash: vFlash, wrong: vWrong, stats: vStats, settings: vSettings }[view];
  $('#main').innerHTML = fn();
}

/* ---------- Dashboard ---------- */
function chapterProgress() {
  return CHAPTERS.map(ch => {
    const qs = Q.filter(q => q.chapterNo === ch);
    const done = qs.filter(q => S.answers[q.id]).length;
    const att = qs.reduce((s, q) => s + (S.answers[q.id] ? S.answers[q.id].n : 0), 0);
    const cor = qs.reduce((s, q) => s + (S.answers[q.id] ? S.answers[q.id].c : 0), 0);
    return { ch, total: qs.length, done, att, cor, acc: pct(cor, att) };
  });
}
function vDashboard() {
  const total = Q.length, done = Object.keys(S.answers).filter(id => QMAP[id]).length;
  const att = Object.values(S.answers).reduce((s, a) => s + a.n, 0), cor = Object.values(S.answers).reduce((s, a) => s + a.c, 0);
  const wrongN = Object.keys(S.wrong).filter(id => QMAP[id]).length;
  const cp = chapterProgress(); const chDone = cp.filter(c => c.done === c.total).length;
  const last = S.exams[S.exams.length - 1];
  return `<h2>Tổng quan</h2>
  <div class="grid">
    <div class="card stat"><div class="n">${total}</div><div class="l">Tổng số câu</div></div>
    <div class="card stat"><div class="n">${done}</div><div class="l">Câu đã làm</div></div>
    <div class="card stat"><div class="n">${total - done}</div><div class="l">Câu chưa làm</div></div>
    <div class="card stat"><div class="n">${pct(cor, att)}%</div><div class="l">Tỷ lệ đúng (${cor}/${att} lượt)</div></div>
    <div class="card stat"><div class="n">${wrongN}</div><div class="l">Câu trả lời sai</div></div>
    <div class="card stat"><div class="n">${chDone}/${CHAPTERS.length}</div><div class="l">Chương đã làm hết</div></div>
    <div class="card stat" style="grid-column:span 2"><div class="n">${last ? last.score.toFixed(1) + '/10' : '—'}</div><div class="l">${last ? 'Thi thử gần nhất: ' + esc(last.title) + ' · ' + fmtDate(last.ts) : 'Chưa có bài thi thử'}</div></div>
  </div>
  <div class="card"><div class="row" style="justify-content:space-between"><b>Tiến độ học tập</b><span class="muted">${pct(done, total)}%</span></div><div class="bar" style="margin-top:8px"><i style="width:${pct(done, total)}%"></i></div></div>
  <div class="card"><b>Theo chương</b>
   ${cp.map(c => `<div style="margin-top:10px"><div class="row" style="justify-content:space-between;font-size:14px"><span>${esc(chName(c.ch))}</span><span class="muted">${c.done}/${c.total}${c.att ? ' · đúng ' + c.acc + '%' : ''}</span></div><div class="bar"><i style="width:${pct(c.done, c.total)}%"></i></div></div>`).join('')}
  </div>
  <div class="row"><button class="btn pri" data-act="quick-practice">Luyện 20 câu ngẫu nhiên</button><button class="btn" data-tab="mock">Vào thi thử</button></div>`;
}

/* ---------- filters ---------- */
function filterForm(prefix, f) {
  const topics = [...new Set(Q.filter(q => !f.ch || q.chapterNo == f.ch).map(q => q.topic))].sort();
  return `<div class="card"><div class="row">
   <label class="f">Chương<select id="${prefix}-ch"><option value="">Tất cả chương</option>${CHAPTERS.map(c => `<option value="${c}" ${f.ch == c ? 'selected' : ''}>${esc(chName(c))}</option>`).join('')}</select></label>
   <label class="f">Chủ đề<select id="${prefix}-topic"><option value="">Tất cả chủ đề</option>${topics.map(t => `<option ${f.topic === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
   <label class="f">Nguồn<select id="${prefix}-src"><option value="">Tất cả nguồn</option>${Object.entries(SRC_LABEL).map(([k, v]) => `<option value="${k}" ${f.src === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
   <label class="f">Độ khó<select id="${prefix}-diff"><option value="">Mọi độ khó</option>${Object.entries(DIFF_LABEL).map(([k, v]) => `<option value="${k}" ${f.diff === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
  </div></div>`;
}
function readFilter(prefix) {
  const g = id => { const el = document.getElementById(prefix + '-' + id); return el ? el.value : ''; };
  return { ch: g('ch'), topic: g('topic'), src: g('src'), diff: g('diff'), text: g('text') };
}
function applyFilter(f) {
  const t = (f.text || '').trim().toLowerCase();
  return Q.filter(q => (!f.ch || q.chapterNo == f.ch) && (!f.topic || q.topic === f.topic) && (!f.src || q.source === f.src) && (!f.diff || q.difficulty === f.diff)
    && (!t || (q.question + ' ' + Object.values(q.options).join(' ') + ' ' + q.id).toLowerCase().includes(t)));
}

/* ---------- Question bank ---------- */
let bankF = { ch: '', topic: '', src: '', diff: '', text: '' }, bankOpen = {};
function vBank() {
  const list = applyFilter(bankF);
  return `<h2>Ngân hàng câu hỏi</h2>${filterForm('bk', bankF)}
  <div class="card"><label class="f">Tìm kiếm<input type="search" id="bk-text" value="${esc(bankF.text)}" placeholder="Từ khóa, mã câu…"></label>
  <div class="row" style="margin-top:8px"><span class="muted">${list.length} câu</span><button class="btn sm" data-act="bank-apply">Lọc</button><button class="btn sm" data-act="bank-practice">Luyện các câu này</button></div></div>
  <div class="card">${list.map(q => `<div class="list-q"><div>${tags(q)}<span class="muted">${q.id}</span></div><div style="margin:4px 0">${esc(q.question)}</div>
    ${bankOpen[q.id] ? `${imgTag(q)}${['A', 'B', 'C', 'D'].map(L => `<div class="${L === q.correctAnswer ? 'tag' : ''}" style="${L === q.correctAnswer ? 'display:block;font-size:13px;padding:4px 8px' : 'font-size:13px;padding:2px 8px'}">${L}. ${esc(q.options[L])}</div>`).join('')}${warnBox(q)}<div class="expl">${esc(q.explanation)}<br><span class="muted">Nguồn: ${esc(q.sourceRef)}</span></div>` : ''}
    <button class="btn sm" data-act="bank-toggle" data-id="${q.id}">${bankOpen[q.id] ? 'Ẩn đáp án' : 'Xem đáp án'}</button></div>`).join('') || '<div class="muted">Không có câu phù hợp.</div>'}</div>`;
}

/* ---------- Practice ---------- */
let pracF = { ch: '', topic: '', src: '', diff: '' }, pracShuffle = true, pracOnlyNew = false;
function startPractice(list, title) {
  if (!list.length) { toast('Không có câu nào phù hợp.'); return; }
  P = { title, ids: (pracShuffle ? shuffle(list) : list).map(q => q.id), i: 0, chosen: {} };
  view = 'practice'; renderTabs(); render(); window.scrollTo(0, 0);
}
function vPractice() {
  if (!P) {
    return `<h2>Luyện tập</h2>${filterForm('pr', pracF)}
    <div class="card"><div class="row">
      <label class="row" style="font-size:14px"><input type="checkbox" id="pr-shuf" ${pracShuffle ? 'checked' : ''}> Trộn ngẫu nhiên</label>
      <label class="row" style="font-size:14px"><input type="checkbox" id="pr-new" ${pracOnlyNew ? 'checked' : ''}> Chỉ câu chưa làm</label></div>
      <div class="row" style="margin-top:10px"><button class="btn pri" data-act="prac-start">Bắt đầu</button></div></div>
    <div class="card"><b>Luyện nhanh</b><div class="row" style="margin-top:8px">
      <button class="btn sm" data-act="prac-src" data-src="">Toàn bộ ${Q.length} câu</button>
      <button class="btn sm" data-act="prac-src" data-src="LECTURER_ORIGINAL">Câu giảng viên</button>
      <button class="btn sm" data-act="prac-src" data-src="STUDY_GUIDE_DERIVED">Câu Study Guide</button>
      <button class="btn sm" data-act="prac-src" data-src="EXTENDED">Câu mở rộng</button></div></div>`;
  }
  const q = QMAP[P.ids[P.i]], ch = P.chosen[q.id];
  return `<div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(P.title)}</h2><button class="btn sm" data-act="prac-exit">Kết thúc</button></div>
  <div class="muted" style="margin:6px 0">Câu ${P.i + 1}/${P.ids.length} · đúng ${Object.entries(P.chosen).filter(([id, c]) => c === QMAP[id].correctAnswer).length}/${Object.keys(P.chosen).length}</div>
  <div class="bar" style="margin-bottom:12px"><i style="width:${pct(P.i + 1, P.ids.length)}%"></i></div>
  ${qCard(q, ch, !!ch, 'prac-pick')}
  <div class="row" style="justify-content:space-between"><button class="btn" data-act="prac-prev" ${P.i === 0 ? 'disabled' : ''}>← Trước</button><button class="btn pri" data-act="prac-next" ${P.i === P.ids.length - 1 ? 'disabled' : ''}>Tiếp →</button></div>`;
}
function qCard(q, chosen, reveal, act) {
  return `<div class="card">${tags(q)}<span class="muted">${q.id}</span>
   <div class="q-stem">${esc(q.question)}</div>${imgTag(q)}${reveal ? warnBox(q) : ''}
   ${['A', 'B', 'C', 'D'].map(L => {
    let cls = 'opt'; if (chosen === L) cls += ' sel';
    if (reveal) { if (L === q.correctAnswer) cls = 'opt ok'; else if (chosen === L) cls = 'opt bad'; }
    return `<button class="${cls}" data-act="${act}" data-l="${L}" ${reveal && act === 'prac-pick' ? 'disabled' : ''}><b>${L}.</b><span>${esc(q.options[L])}</span></button>`;
  }).join('')}
   ${reveal ? `<div class="expl"><b>${chosen === q.correctAnswer ? '✔ Đúng' : chosen ? '✘ Sai' : 'Chưa trả lời'}</b> · Đáp án: ${q.correctAnswer}<br>${esc(q.explanation)}<br><span class="muted">Nguồn: ${esc(q.sourceRef)}</span></div>` : ''}</div>`;
}

/* ---------- Mock exams ---------- */
function vMock() {
  if (E) return vExamRunning();
  if (S.lastResult) return vExamResult(S.lastResult);
  return `<h2>Thi thử</h2>
  <div class="card"><div class="row"><label class="f">Thời gian (phút)<input type="number" id="mk-min" min="5" max="180" value="${S.settings.examMinutes}"></label>
    <label class="f">Hiển thị<select id="mk-one"><option value="1" ${S.settings.examOnePerPage ? 'selected' : ''}>Từng câu</option><option value="0" ${!S.settings.examOnePerPage ? 'selected' : ''}>Toàn bộ đề</option></select></label></div>
    <p class="muted" style="margin-bottom:0">Đáp án không hiện trong lúc làm bài. Câu có nhãn ⚠ là câu gốc giảng viên đang chờ xác nhận đáp án.</p></div>
  ${S.examInProgress ? `<div class="card" style="border-color:var(--warn)"><b>Bạn có bài thi chưa nộp:</b> ${esc(S.examInProgress.title)}<div class="row" style="margin-top:8px"><button class="btn pri" data-act="exam-resume">Tiếp tục</button><button class="btn" data-act="exam-discard">Hủy bài này</button></div></div>` : ''}
  ${MOCKS.map(m => {
    const hist = S.exams.filter(x => x.examId === m.id); const best = hist.length ? Math.max(...hist.map(x => x.score)) : null;
    return `<div class="card"><b>${esc(m.title)}</b><div class="muted">${esc(m.description)}</div><div class="muted">${m.questionCount} câu · ${hist.length} lần làm${best != null ? ' · cao nhất ' + best.toFixed(1) + '/10' : ''}</div>
     <div class="row" style="margin-top:8px"><button class="btn pri" data-act="exam-start" data-id="${m.id}" ${S.examInProgress ? 'disabled' : ''}>Bắt đầu</button></div></div>`;
  }).join('')}`;
}
function startExam(id) {
  const m = MOCKS.find(x => x.id === id);
  const mins = Math.min(180, Math.max(5, parseInt(($('#mk-min') || {}).value, 10) || S.settings.examMinutes));
  S.settings.examMinutes = mins; S.settings.examOnePerPage = ($('#mk-one') || { value: '1' }).value === '1';
  S.examInProgress = { examId: id, title: m.title, ids: m.questionIds.slice(), ans: {}, flag: {}, i: 0, start: Date.now(), end: Date.now() + mins * 60000, minutes: mins };
  S.lastResult = null; save(); E = S.examInProgress; startTimer(); render(); window.scrollTo(0, 0);
}
function startTimer() {
  stopTimer();
  timerHandle = setInterval(() => {
    if (!E) return stopTimer();
    const left = (E.end - Date.now()) / 1000; const el = $('#ex-timer');
    if (el) { el.textContent = fmtTime(left); el.classList.toggle('low', left < 300); }
    if (left <= 0) { stopTimer(); toast('Hết giờ – bài đã được nộp.'); submitExam(); }
  }, 1000);
}
function stopTimer() { if (timerHandle) clearInterval(timerHandle); timerHandle = null; }
function examQ(q, idx) {
  const ch = E.ans[q.id];
  return `<div class="card" id="exq-${idx}"><div class="row" style="justify-content:space-between"><b>Câu ${idx + 1}</b>
    <button class="btn sm" data-act="exam-flag" data-id="${q.id}">${E.flag[q.id] ? '🚩 Bỏ đánh dấu' : '🏳️ Đánh dấu xem lại'}</button></div>
    ${q.warning ? `<span class="tag warn">⚠ Câu chờ xác nhận đáp án</span>` : ''}
    <div class="q-stem">${esc(q.question)}</div>${imgTag(q)}
    ${['A', 'B', 'C', 'D'].map(L => `<button class="opt ${ch === L ? 'sel' : ''}" data-act="exam-pick" data-id="${q.id}" data-l="${L}"><b>${L}.</b><span>${esc(q.options[L])}</span></button>`).join('')}</div>`;
}
function vExamRunning() {
  const n = E.ids.length, answered = E.ids.filter(id => E.ans[id]).length;
  const grid = `<div class="navgrid">${E.ids.map((id, k) => `<button class="${E.ans[id] ? 'ans' : ''} ${E.flag[id] ? 'flag' : ''} ${S.settings.examOnePerPage && k === E.i ? 'cur' : ''}" data-act="exam-goto" data-i="${k}">${k + 1}</button>`).join('')}</div>`;
  const head = `<div class="sticky-exam"><div class="card" style="margin:0"><div class="row" style="justify-content:space-between"><b>${esc(E.title)}</b><span id="ex-timer" class="timer">${fmtTime((E.end - Date.now()) / 1000)}</span></div>
    <div class="muted">Đã trả lời ${answered}/${n} · đánh dấu ${Object.values(E.flag).filter(Boolean).length}</div><div class="bar" style="margin-top:6px"><i style="width:${pct(answered, n)}%"></i></div></div></div>`;
  const body = S.settings.examOnePerPage
    ? examQ(QMAP[E.ids[E.i]], E.i) + `<div class="row" style="justify-content:space-between"><button class="btn" data-act="exam-prev" ${E.i === 0 ? 'disabled' : ''}>← Trước</button><button class="btn" data-act="exam-next" ${E.i === n - 1 ? 'disabled' : ''}>Tiếp →</button></div>`
    : E.ids.map((id, k) => examQ(QMAP[id], k)).join('');
  return head + `<div class="card">${grid}</div>` + body + `<div class="card"><button class="btn pri" data-act="exam-submit" style="width:100%">Nộp bài</button></div>`;
}
function submitExam() {
  if (!E) return;
  stopTimer();
  const res = { examId: E.examId, title: E.title, ts: Date.now(), durationSec: Math.round((Math.min(Date.now(), E.end) - E.start) / 1000), items: [], byChapter: {} };
  let c = 0, w = 0, b = 0;
  E.ids.forEach(id => {
    const q = QMAP[id], a = E.ans[id] || null; let ok = null;
    if (!a) b++; else { ok = recordAnswer(id, a, 'exam'); ok ? c++ : w++; }
    res.items.push({ id, a, ok });
    const bc = res.byChapter[q.chapterNo] || [0, 0]; bc[1]++; if (ok) bc[0]++; res.byChapter[q.chapterNo] = bc;
  });
  Object.assign(res, { correct: c, wrong: w, blank: b, total: E.ids.length, score: Math.round(c * 100 / E.ids.length) / 10 });
  S.exams.push({ examId: res.examId, title: res.title, ts: res.ts, score: res.score, correct: c, wrong: w, blank: b, total: res.total, durationSec: res.durationSec, byChapter: res.byChapter });
  S.examInProgress = null; S.lastResult = res; E = null; save(); view = 'mock'; renderTabs(); render(); window.scrollTo(0, 0);
}
let reviewFilter = 'all';
function vExamResult(r) {
  const weak = Object.entries(r.byChapter).map(([ch, [c, t]]) => ({ ch: +ch, c, t, p: pct(c, t) })).sort((a, b) => a.p - b.p);
  const items = r.items.filter(it => reviewFilter === 'all' || (reviewFilter === 'wrong' && it.ok === false) || (reviewFilter === 'blank' && !it.a));
  return `<h2>Kết quả: ${esc(r.title)}</h2>
  <div class="grid"><div class="card stat"><div class="n">${r.score.toFixed(1)}</div><div class="l">Điểm /10</div></div>
   <div class="card stat"><div class="n" style="color:var(--ok)">${r.correct}</div><div class="l">Đúng</div></div>
   <div class="card stat"><div class="n" style="color:var(--bad)">${r.wrong}</div><div class="l">Sai</div></div>
   <div class="card stat"><div class="n">${r.blank}</div><div class="l">Chưa trả lời</div></div></div>
  <div class="card"><b>Phân tích theo chương</b><table class="t"><tr><th>Chương</th><th>Đúng</th><th>%</th></tr>
   ${weak.map(x => `<tr><td>${esc(chName(x.ch))}</td><td>${x.c}/${x.t}</td><td style="color:${x.p < 50 ? 'var(--bad)' : x.p >= 80 ? 'var(--ok)' : 'inherit'}">${x.p}%</td></tr>`).join('')}</table>
   <p class="muted">Thời gian làm: ${fmtTime(r.durationSec)}. Chương yếu nhất: ${esc(chName(weak[0].ch))}.</p></div>
  <div class="card"><div class="row"><b>Xem lại</b>
   <button class="btn sm ${reviewFilter === 'all' ? 'pri' : ''}" data-act="rv" data-f="all">Tất cả</button><button class="btn sm ${reviewFilter === 'wrong' ? 'pri' : ''}" data-act="rv" data-f="wrong">Câu sai</button><button class="btn sm ${reviewFilter === 'blank' ? 'pri' : ''}" data-act="rv" data-f="blank">Chưa trả lời</button></div>
   <div class="navgrid" style="margin-top:10px">${r.items.map((it, k) => `<button class="${it.ok === true ? 'ok' : it.ok === false ? 'bad' : ''}" data-act="rv-goto" data-k="${k}">${k + 1}</button>`).join('')}</div></div>
  ${items.map(it => `<div id="rv-${r.items.indexOf(it)}"><div class="muted">Câu ${r.items.indexOf(it) + 1}</div>${qCard(QMAP[it.id], it.a, true, 'none')}</div>`).join('')}
  <div class="row"><button class="btn pri" data-act="exam-close">Về danh sách đề</button></div>`;
}

/* ---------- Flashcards ---------- */
let flashF = { ch: '', topic: '', src: '', diff: '' }, flashMode = 'all';
function vFlash() {
  if (!F) {
    const known = Object.values(S.flash).filter(v => v === 'known').length;
    return `<h2>Flashcard</h2><p class="muted">Mặt trước là câu hỏi, mặt sau là đáp án đúng, giải thích và nguồn. Chạm vào thẻ để lật.</p>${filterForm('fl', flashF)}
    <div class="card"><label class="f">Bộ thẻ<select id="fl-mode"><option value="all">Tất cả</option><option value="unknown" ${flashMode === 'unknown' ? 'selected' : ''}>Chưa nhớ / chưa học</option><option value="known" ${flashMode === 'known' ? 'selected' : ''}>Đã nhớ</option></select></label>
    <div class="muted" style="margin-top:6px">Đã nhớ: ${known}/${Q.length}</div><div class="row" style="margin-top:10px"><button class="btn pri" data-act="flash-start">Bắt đầu</button></div></div>`;
  }
  const q = QMAP[F.ids[F.i]], st = S.flash[q.id];
  return `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Flashcard ${F.i + 1}/${F.ids.length}</h2><button class="btn sm" data-act="flash-exit">Thoát</button></div>
  <div class="flash ${F.flip ? 'flip' : ''}" data-act="flash-flip" style="margin:12px 0"><div class="in">
    <div class="face front">${tags(q)}<div class="q-stem">${esc(q.question)}</div>${imgTag(q)}<div class="muted">Chạm để xem đáp án</div></div>
    <div class="face back"><div class="tag">Đáp án ${q.correctAnswer}</div><div class="q-stem">${esc(q.options[q.correctAnswer])}</div>${warnBox(q)}<div class="expl">${esc(q.explanation)}</div><div class="muted" style="margin-top:6px">Chủ đề: ${esc(q.topic)} · ${esc(q.sourceRef)}</div></div>
  </div></div>
  <div class="muted">Trạng thái: ${st === 'known' ? 'Đã nhớ' : st === 'unknown' ? 'Chưa nhớ' : 'Chưa đánh dấu'}</div>
  <div class="row" style="margin-top:8px"><button class="btn" data-act="flash-mark" data-v="unknown">✘ Chưa nhớ</button><button class="btn pri" data-act="flash-mark" data-v="known">✔ Đã nhớ</button></div>
  <div class="row" style="justify-content:space-between;margin-top:10px"><button class="btn" data-act="flash-prev" ${F.i === 0 ? 'disabled' : ''}>← Trước</button><button class="btn" data-act="flash-next" ${F.i === F.ids.length - 1 ? 'disabled' : ''}>Tiếp →</button></div>`;
}

/* ---------- Wrong questions ---------- */
let wrongCh = '';
function vWrong() {
  const ids = Object.keys(S.wrong).filter(id => QMAP[id] && (!wrongCh || QMAP[id].chapterNo == wrongCh)).sort((a, b) => S.wrong[b] - S.wrong[a]);
  return `<h2>Câu sai</h2><div class="card"><div class="row"><label class="f">Lọc theo chương<select id="wr-ch"><option value="">Tất cả chương</option>${CHAPTERS.map(c => `<option value="${c}" ${wrongCh == c ? 'selected' : ''}>${esc(chName(c))}</option>`).join('')}</select></label></div>
   <div class="row" style="margin-top:10px"><span class="muted">${ids.length} câu</span><button class="btn pri sm" data-act="wrong-redo" ${ids.length ? '' : 'disabled'}>Làm lại các câu này</button></div></div>
  <div class="card">${ids.map(id => { const q = QMAP[id]; return `<div class="list-q">${tags(q)}<span class="tag warn">Sai ${S.wrong[id]} lần</span><div style="margin:4px 0">${esc(q.question)}</div>
    <div class="muted">Đáp án: ${q.correctAnswer}. ${esc(q.options[q.correctAnswer])}</div><button class="btn sm" data-act="wrong-del" data-id="${id}" style="margin-top:6px">Đã nắm vững – xóa khỏi danh sách</button></div>`; }).join('') || '<div class="muted">Chưa có câu sai nào.</div>'}</div>`;
}

/* ---------- Statistics ---------- */
function vStats() {
  const att = Object.values(S.answers).reduce((s, a) => s + a.n, 0), cor = Object.values(S.answers).reduce((s, a) => s + a.c, 0);
  const cp = chapterProgress().filter(c => c.att >= 3).sort((a, b) => b.acc - a.acc);
  const days = {}; S.history.forEach(h => { const d = new Date(h.ts).toLocaleDateString('vi-VN'); const x = days[d] || [0, 0]; x[1]++; if (h.ok) x[0]++; days[d] = x; });
  return `<h2>Thống kê</h2>
  <div class="grid"><div class="card stat"><div class="n">${Object.keys(S.answers).length}</div><div class="l">Câu đã làm</div></div>
   <div class="card stat"><div class="n">${att}</div><div class="l">Lượt trả lời</div></div>
   <div class="card stat"><div class="n">${pct(cor, att)}%</div><div class="l">Chính xác</div></div>
   <div class="card stat"><div class="n">${S.exams.length}</div><div class="l">Lần thi thử</div></div></div>
  <div class="card"><b>Chương tốt nhất / yếu nhất</b> <span class="muted">(cần ≥ 3 lượt trả lời)</span>
   ${cp.length ? `<p>👍 ${esc(chName(cp[0].ch))}: ${cp[0].acc}%<br>👎 ${esc(chName(cp[cp.length - 1].ch))}: ${cp[cp.length - 1].acc}%</p>` : '<p class="muted">Chưa đủ dữ liệu.</p>'}
   <table class="t"><tr><th>Chương</th><th>Đã làm</th><th>Đúng</th></tr>${chapterProgress().map(c => `<tr><td>${esc(chName(c.ch))}</td><td>${c.done}/${c.total}</td><td>${c.att ? c.acc + '%' : '—'}</td></tr>`).join('')}</table></div>
  <div class="card"><b>Điểm các lần thi thử</b>${S.exams.length ? `<table class="t"><tr><th>Đề</th><th>Ngày</th><th>Điểm</th><th>Đ/S/T</th></tr>${S.exams.slice().reverse().map(x => `<tr><td>${esc(x.title.replace('Mock Exam ', 'Đề '))}</td><td>${fmtDate(x.ts)}</td><td>${x.score.toFixed(1)}</td><td>${x.correct}/${x.wrong}/${x.blank}</td></tr>`).join('')}</table>` : '<p class="muted">Chưa có.</p>'}</div>
  <div class="card"><b>Lịch sử luyện tập</b>${Object.keys(days).length ? `<table class="t"><tr><th>Ngày</th><th>Lượt</th><th>Đúng</th></tr>${Object.entries(days).reverse().slice(0, 30).map(([d, [c, t]]) => `<tr><td>${d}</td><td>${t}</td><td>${pct(c, t)}%</td></tr>`).join('')}</table>` : '<p class="muted">Chưa có.</p>'}</div>`;
}

/* ---------- Settings / backup ---------- */
function vSettings() {
  return `<h2>Cài đặt & sao lưu</h2>
  <div class="card"><b>Xuất dữ liệu</b><div class="row" style="margin-top:8px"><button class="btn" data-act="exp-csv">Xuất câu hỏi (CSV)</button><button class="btn" data-act="exp-json">Xuất tiến độ (JSON)</button><button class="btn" data-act="copy-json">Sao chép tiến độ</button></div><p class="muted" style="margin-bottom:0">Nếu trình duyệt chặn tải file, dùng “Sao chép tiến độ” rồi dán vào ghi chú để lưu.</p></div>
  <div class="card"><b>Nhập / khôi phục tiến độ</b><p class="muted">Chọn file JSON đã xuất trước đó. Dữ liệu được kiểm tra trước khi ghi đè.</p><input type="file" id="imp-file" accept="application/json,.json"><div class="row" style="margin-top:8px"><button class="btn pri" data-act="imp-json">Nhập từ file</button></div>
   <label class="f" style="margin-top:10px">Hoặc dán dữ liệu JSON<textarea id="imp-text" rows="3" style="font:14px var(--font);padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink)"></textarea></label><div class="row" style="margin-top:8px"><button class="btn" data-act="paste-json">Nhập từ dữ liệu dán</button></div></div>
  <div class="card"><b>Xóa tiến độ</b><p class="muted">Xóa toàn bộ câu đã làm, câu sai, flashcard và điểm thi trên thiết bị này.</p><button class="btn" data-act="reset" style="color:var(--bad)">Xóa tiến độ</button></div>
  <div class="card muted">Ngân hàng: ${Q.length} câu (${Q.filter(q => q.source === 'LECTURER_ORIGINAL').length} câu gốc giảng viên, ${Q.filter(q => q.source === 'STUDY_GUIDE_DERIVED').length} câu từ Study Guide, ${Q.filter(q => q.source === 'EXTENDED').length} câu mở rộng). ${Q.filter(q => q.warning).length} câu gốc có nhãn ⚠ chờ giảng viên xác nhận đáp án. Tiến độ lưu bằng LocalStorage trên trình duyệt này.</div>`;
}
function download(name, text, type) {
  const blob = new Blob([text], { type }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function exportCSV() {
  const cols = ['id', 'chapterNo', 'chapter', 'topic', 'source', 'difficulty', 'bloom', 'question', 'A', 'B', 'C', 'D', 'correctAnswer', 'explanation', 'reviewStatus', 'reviewNote', 'sourceRef'];
  const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = Q.map(q => cols.map(c => cell('ABCD'.includes(c) && c.length === 1 ? q.options[c] : q[c])).join(','));
  download('giai-phau-rang-cau-hoi.csv', '﻿' + cols.join(',') + '\n' + rows.join('\n'), 'text/csv;charset=utf-8');
}
function validateImport(d) {
  if (!d || typeof d !== 'object') return 'File không phải JSON hợp lệ.';
  if (d.app !== 'gpr_exam_system' || !d.state) return 'File không phải bản sao lưu của ứng dụng này.';
  const s = d.state;
  for (const k of ['answers', 'wrong', 'flash']) if (s[k] && (typeof s[k] !== 'object' || Array.isArray(s[k]))) return 'Trường ' + k + ' không hợp lệ.';
  for (const k of ['exams', 'history']) if (s[k] && !Array.isArray(s[k])) return 'Trường ' + k + ' không hợp lệ.';
  for (const [id, a] of Object.entries(s.answers || {})) if (typeof a !== 'object' || typeof a.n !== 'number' || typeof a.c !== 'number') return 'Dữ liệu câu ' + id + ' không hợp lệ.';
  return null;
}
function importJSON() {
  const f = ($('#imp-file') || {}).files; if (!f || !f[0]) { toast('Chưa chọn file.'); return; }
  const r = new FileReader();
  r.onload = () => applyImport(r.result);
  r.readAsText(f[0]);
}
async function applyImport(text) {
  let d; try { d = JSON.parse(text); } catch (e) { toast('Dữ liệu không phải JSON hợp lệ.'); return; }
  const err = validateImport(d); if (err) { toast(err); return; }
  if (!(await ask('Ghi đè tiến độ hiện tại bằng dữ liệu này?', 'Ghi đè'))) return;
  S = Object.assign(blankState(), d.state); S.examInProgress = null; S.lastResult = null; E = null; save(); toast('Đã khôi phục tiến độ.'); render();
}
function progressJSON() { return JSON.stringify({ app: 'gpr_exam_system', version: 1, exportedAt: new Date().toISOString(), state: Object.assign({}, S, { lastResult: null }) }); }
async function copyText(t) { try { await navigator.clipboard.writeText(t); toast('Đã sao chép.'); } catch (e) { toast('Trình duyệt không cho sao chép; hãy dùng nút tải file.'); } }

/* ---------- events ---------- */
document.addEventListener('click', async ev => {
  const t = ev.target.closest('[data-tab],[data-act]'); if (!t) return;
  if (t.dataset.tab) return go(t.dataset.tab);
  const a = t.dataset.act, d = t.dataset;
  switch (a) {
    case 'quick-practice': pracShuffle = true; startPractice(shuffle(Q).slice(0, 20), '20 câu ngẫu nhiên'); break;
    case 'bank-apply': bankF = readFilter('bk'); render(); break;
    case 'bank-toggle': bankOpen[d.id] = !bankOpen[d.id]; render(); break;
    case 'bank-practice': bankF = readFilter('bk'); startPractice(applyFilter(bankF), 'Luyện theo bộ lọc'); break;
    case 'prac-start': {
      pracF = readFilter('pr'); pracShuffle = $('#pr-shuf').checked; pracOnlyNew = $('#pr-new').checked;
      let list = applyFilter(pracF); if (pracOnlyNew) list = list.filter(q => !S.answers[q.id]);
      startPractice(list, pracF.ch ? chName(+pracF.ch) : 'Luyện tập'); break;
    }
    case 'prac-src': pracShuffle = true; startPractice(Q.filter(q => !d.src || q.source === d.src), d.src ? 'Câu ' + SRC_LABEL[d.src] : 'Toàn bộ ngân hàng'); break;
    case 'prac-pick': { const q = QMAP[P.ids[P.i]]; if (P.chosen[q.id]) break; P.chosen[q.id] = d.l; recordAnswer(q.id, d.l, 'practice'); save(); render(); break; }
    case 'prac-prev': P.i = Math.max(0, P.i - 1); render(); break;
    case 'prac-next': P.i = Math.min(P.ids.length - 1, P.i + 1); render(); window.scrollTo(0, 0); break;
    case 'prac-exit': P = null; render(); break;
    case 'exam-start': startExam(d.id); break;
    case 'exam-resume': E = S.examInProgress; if (E.end <= Date.now()) { submitExam(); break; } startTimer(); render(); break;
    case 'exam-discard': if (await ask('Hủy bài thi chưa nộp?', 'Hủy bài')) { S.examInProgress = null; save(); render(); } break;
    case 'exam-pick': E.ans[d.id] = d.l; save(); render(); break;
    case 'exam-flag': E.flag[d.id] = !E.flag[d.id]; save(); render(); break;
    case 'exam-goto': if (S.settings.examOnePerPage) { E.i = +d.i; save(); render(); } else { const el = document.getElementById('exq-' + d.i); if (el) el.scrollIntoView({ behavior: 'smooth' }); } break;
    case 'exam-prev': E.i = Math.max(0, E.i - 1); save(); render(); break;
    case 'exam-next': E.i = Math.min(E.ids.length - 1, E.i + 1); save(); render(); break;
    case 'exam-submit': { const left = E.ids.filter(id => !E.ans[id]).length; if (await ask(left ? `Còn ${left} câu chưa trả lời. Nộp bài?` : 'Nộp bài?', 'Nộp bài')) submitExam(); break; }
    case 'rv': reviewFilter = d.f; render(); break;
    case 'rv-goto': { reviewFilter = 'all'; render(); const el = document.getElementById('rv-' + d.k); if (el) el.scrollIntoView({ behavior: 'smooth' }); break; }
    case 'exam-close': S.lastResult = null; save(); render(); break;
    case 'flash-start': {
      flashF = readFilter('fl'); flashMode = $('#fl-mode').value;
      let list = applyFilter(flashF);
      if (flashMode === 'known') list = list.filter(q => S.flash[q.id] === 'known'); else if (flashMode === 'unknown') list = list.filter(q => S.flash[q.id] !== 'known');
      if (!list.length) { toast('Không có thẻ phù hợp.'); break; }
      F = { ids: shuffle(list).map(q => q.id), i: 0, flip: false }; render(); break;
    }
    case 'flash-flip': F.flip = !F.flip; render(); break;
    case 'flash-mark': S.flash[F.ids[F.i]] = d.v; save(); if (F.i < F.ids.length - 1) { F.i++; F.flip = false; } render(); break;
    case 'flash-prev': F.i = Math.max(0, F.i - 1); F.flip = false; render(); break;
    case 'flash-next': F.i = Math.min(F.ids.length - 1, F.i + 1); F.flip = false; render(); break;
    case 'flash-exit': F = null; render(); break;
    case 'wrong-redo': { const ids = Object.keys(S.wrong).filter(id => QMAP[id] && (!wrongCh || QMAP[id].chapterNo == wrongCh)); pracShuffle = true; startPractice(ids.map(id => QMAP[id]), 'Làm lại câu sai'); break; }
    case 'wrong-del': delete S.wrong[d.id]; save(); render(); break;
    case 'exp-csv': exportCSV(); break;
    case 'exp-json': download('giai-phau-rang-tien-do.json', progressJSON(), 'application/json'); break;
    case 'copy-json': copyText(progressJSON()); break;
    case 'paste-json': { const t = ($('#imp-text') || {}).value || ''; if (!t.trim()) { toast('Chưa dán dữ liệu.'); break; } applyImport(t); break; }
    case 'imp-json': importJSON(); break;
    case 'reset': if (await ask('Xóa toàn bộ tiến độ trên thiết bị này?', 'Xóa')) { S = blankState(); E = null; P = null; F = null; save(); toast('Đã xóa tiến độ.'); render(); } break;
  }
});
document.addEventListener('change', ev => {
  const id = ev.target.id;
  if (id === 'bk-ch' || id === 'pr-ch' || id === 'fl-ch') { const pre = id.slice(0, 2); const f = readFilter(pre); f.topic = '';
    if (pre === 'bk') bankF = Object.assign(bankF, f); else if (pre === 'pr') pracF = f; else flashF = f; render(); }
  if (id === 'wr-ch') { wrongCh = ev.target.value; render(); }
  if (id === 'mk-min') { const v = parseInt(ev.target.value, 10); if (v >= 5 && v <= 180) { S.settings.examMinutes = v; save(); } }
  if (id === 'mk-one') { S.settings.examOnePerPage = ev.target.value === '1'; save(); }
});
document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.id === 'bk-text') { bankF = readFilter('bk'); render(); } });

/* ---------- boot ---------- */
(async function boot() {
  loadState();
  try { await loadData(); } catch (e) { $('#main').innerHTML = `<div class="card">${esc(e.message)} Nếu bạn mở file trực tiếp (file://), hãy chạy qua GitHub Pages hoặc một máy chủ tĩnh.</div>`; return; }
  if (S.examInProgress) { E = null; }
  renderTabs(); render();
})();
