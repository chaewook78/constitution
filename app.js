(() => {
  'use strict';
  const DATA = window.STUDY_DATA;
  const MNEMONICS = window.MNEMONIC_DATA || [];
  const STORE_KEY = 'constitution-study-v1';
  const DAY = 24 * 60 * 60 * 1000;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const dateKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

  function freshState() {
    return { version: 1, questions: {}, cards: {}, sessions: [], mnemonicProgress: {}, mnemonicDraft: null, mnemonicLastSession: null, mnemonicLastScore: null, lastActive: dateKey(), totalAnswers: 0, totalCorrect: 0 };
  }
  function loadState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (parsed && parsed.version === 1) return { ...freshState(), ...parsed, questions: parsed.questions || {}, cards: parsed.cards || {}, sessions: parsed.sessions || [], mnemonicProgress: parsed.mnemonicProgress || {} };
    } catch (e) { console.warn('저장된 학습기록을 읽지 못했습니다.', e); }
    return freshState();
  }
  let state = loadState();
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  function qState(id) { return state.questions[id] || { seen: 0, correct: 0, wrong: 0, streak: 0, dueAt: 0, lastReviewed: 0, wrongFlag: false, lastAnswer: null }; }
  function cState(id) { return state.cards[id] || { seen: 0, easy: 0, hard: 0, again: 0, streak: 0, dueAt: 0, lastReviewed: 0 }; }
  function dueQuestionCount() { return DATA.questions.filter(x => { const p = qState(x.id); return p.seen > 0 && (p.dueAt || 0) <= Date.now(); }).length; }
  function dueCardCount() { return DATA.cards.filter(x => { const p = cState(x.id); return p.seen > 0 && (p.dueAt || 0) <= Date.now(); }).length; }
  function totalSeen() { return Object.values(state.questions).reduce((n,p) => n + (p.seen || 0), 0); }
  function totalWrongFlags() { return DATA.questions.filter(x => qState(x.id).wrongFlag).length; }
  function totalAccuracy() { const n = state.totalAnswers || 0; return n ? Math.round((state.totalCorrect || 0) / n * 100) : null; }

  // Navigation
  function showView(name) {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    if (name === 'home') renderHome();
    if (name === 'wrong') renderWrong();
    if (name === 'notes') renderNotes();
    if (name === 'stats') renderStats();
    if (name === 'flash') { if (!flashDeck.length) buildFlashDeck(); renderFlash(); }
    if (name === 'mnemonic') renderMnemonicHome();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => showView(b.dataset.go)));

  // Populate unit selectors
  function fillUnitSelect(select, firstLabel) {
    select.innerHTML = `<option value="all">${esc(firstLabel)}</option>` + DATA.units.map(u => `<option value="${u.id}">${esc(u.title)}</option>`).join('');
  }
  fillUnitSelect($('quizUnit'), '전체 단원');
  fillUnitSelect($('cardUnit'), '전체 암기 카드');

  // Home
  function renderHome() {
    const dueQ = dueQuestionCount();
    const unseenQ = DATA.questions.filter(x => qState(x.id).seen === 0).length;
    $('dueCount').textContent = dueQ || unseenQ;
    $('dueLabel').textContent = dueQ ? '복습 예정 OX' : '새로 풀 OX';
    $('startToday').textContent = dueQ ? 'OX 복습 시작' : '새 OX 학습 시작';
    $('dueCardHint').textContent = `암기카드 복습 예정 ${dueCardCount()}개 · 미학습 카드 ${DATA.cards.filter(x => cState(x.id).seen === 0).length}개`;
    $('statSeen').textContent = totalSeen();
    $('statAccuracy').textContent = totalAccuracy() === null ? '—' : `${totalAccuracy()}%`;
    $('statWrong').textContent = totalWrongFlags();
    $('unitGrid').innerHTML = DATA.units.map(u => {
      const qs = DATA.questions.filter(x => x.unit === u.id);
      const seen = qs.reduce((n,x) => n + (qState(x.id).seen > 0 ? 1 : 0), 0);
      const pct = qs.length ? Math.round(seen / qs.length * 100) : 0;
      return `<button class="unit-card" data-unit="${u.id}"><span class="unit-no">${esc(u.short)}</span><strong>${esc(u.title)}</strong><small>${esc(u.pages)} · ${qs.length}문항 · ${seen}/${qs.length} 확인</small><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></button>`;
    }).join('');
    document.querySelectorAll('[data-unit]').forEach(b => b.addEventListener('click', () => { $('quizUnit').value = b.dataset.unit; showView('quiz'); startQuiz({ unit: b.dataset.unit, mode: 'unit', count: 15, order: 'due' }); }));
    $('homeCorrections').innerHTML = DATA.corrections.map(c => `<div class="correction"><strong>${esc(c.title)}</strong><div><del>${esc(c.before)}</del> → <span class="after">${esc(c.after)}</span></div><div class="tiny muted">${esc(c.note)}</div></div>`).join('');
  }

  // Quiz state
  let quizList = [];
  let quizIndex = 0;
  let session = { correct: 0, wrong: 0, answered: [], label: '' };
  let currentQuestion = null;
  let answered = false;
  function startQuiz(opts = {}) {
    const unit = opts.unit ?? $('quizUnit').value ?? 'all';
    const source = opts.source ?? $('quizSource').value ?? 'all';
    const count = opts.count ?? $('quizCount').value ?? '15';
    const order = opts.order ?? $('quizOrder').value ?? 'random';
    let list = DATA.questions.filter(x => (unit === 'all' || x.unit === unit) && (source === 'all' || x.kind === source));
    if (opts.mode === 'wrong') list = list.filter(x => qState(x.id).wrongFlag);
    if (opts.mode === 'due') {
      const due = list.filter(x => qState(x.id).seen > 0 && qState(x.id).dueAt <= Date.now());
      const unseen = list.filter(x => qState(x.id).seen === 0);
      list = due.length ? due.concat(unseen) : (unseen.length ? unseen : list);
    }
    if (opts.ids) list = list.filter(x => opts.ids.includes(x.id));
    if (order === 'random') list = shuffle(list);
    else if (order === 'due') list.sort((a,b) => {
      const pa=qState(a.id), pb=qState(b.id);
      const da=pa.wrongFlag ? 0 : (pa.seen ? pa.dueAt : 1);
      const db=pb.wrongFlag ? 0 : (pb.seen ? pb.dueAt : 1);
      return da-db;
    });
    if (count !== 'all' && Number(count) > 0) list = list.slice(0, Number(count));
    if (!list.length) {
      alert(opts.mode === 'wrong' ? '현재 오답으로 표시된 문항이 없습니다.' : '선택한 범위에 출제할 문항이 없습니다.');
      return;
    }
    quizList = list; quizIndex = 0; currentQuestion = null; answered = false;
    session = { correct: 0, wrong: 0, answered: [], label: unit === 'all' ? '전 범위' : DATA.units.find(u=>u.id===unit)?.short || '선택 단원' };
    $('quizSetup').classList.add('hidden'); $('quizPlay').classList.remove('hidden'); $('quizDone').classList.add('hidden');
    $('quizLabel').textContent = session.label;
    showView('quiz'); renderQuestion();
  }
  function renderQuestion() {
    currentQuestion = quizList[quizIndex]; answered = false;
    $('quizCounter').textContent = `${quizIndex + 1} / ${quizList.length}`;
    $('quizProgressFill').style.width = `${(quizIndex / quizList.length) * 100}%`;
    $('questionMeta').innerHTML = `<span class="pill brand">${esc(currentQuestion.kind)}</span><span class="pill">${esc(currentQuestion.page)}</span>`;
    $('questionText').textContent = currentQuestion.statement;
    $('answerGrid').classList.remove('hidden');
    $('answerGrid').querySelectorAll('button').forEach(b => { b.disabled = false; b.classList.remove('selected'); });
    $('feedback').className = 'feedback';
    $('feedbackActions').innerHTML = '';
    $('feedbackSource').textContent = '';
  }
  function recordQuestionAnswer(question, answer) {
    const p = qState(question.id);
    p.seen = (p.seen || 0) + 1;
    p.lastReviewed = Date.now();
    p.lastAnswer = answer;
    state.totalAnswers = (state.totalAnswers || 0) + 1;
    if (answer === question.answer) {
      p.correct = (p.correct || 0) + 1;
      p.streak = (p.streak || 0) + 1;
      p.wrongFlag = false;
      p.dueAt = Date.now() + DAY;
      state.totalCorrect = (state.totalCorrect || 0) + 1;
      session.correct++;
    } else {
      p.wrong = (p.wrong || 0) + 1;
      p.streak = 0;
      p.wrongFlag = true;
      p.dueAt = Date.now();
      session.wrong++;
    }
    session.answered.push({ id: question.id, correct: answer === question.answer });
    state.questions[question.id] = p;
    save();
  }
  function answerQuestion(answer) {
    if (answered || !currentQuestion) return;
    answered = true;
    $('answerGrid').querySelectorAll('button').forEach(b => { b.disabled = true; if (b.dataset.answer === answer) b.classList.add('selected'); });
    const correct = answer === currentQuestion.answer;
    recordQuestionAnswer(currentQuestion, answer);
    $('feedback').className = `feedback show ${correct ? 'correct' : 'wrong'}`;
    $('feedbackTitle').textContent = correct ? '정답입니다.' : `오답입니다. 정답은 ${currentQuestion.answer}입니다.`;
    $('feedbackShort').textContent = correct ? '정답 기록을 저장했습니다. 기억이 확실한지 한 번 더 판단하세요.' : '오답노트에 자동 저장했습니다. 해설의 핵심어를 확인하세요.';
    $('feedbackExplain').textContent = currentQuestion.explanation;
    $('feedbackSource').textContent = `근거: ${currentQuestion.page}${currentQuestion.detail ? ' · ' + currentQuestion.detail : ''}`;
    if (correct) {
      $('feedbackActions').innerHTML = `<button class="primary-btn small-btn" id="rateEasy">확실히 암기 · 3일 후</button><button class="soft-btn small-btn" id="rateHard">애매함 · 내일</button>`;
      $('rateEasy').addEventListener('click', () => rateQuestion(currentQuestion.id, 'easy'));
      $('rateHard').addEventListener('click', () => rateQuestion(currentQuestion.id, 'hard'));
    } else {
      $('feedbackActions').innerHTML = `<button class="danger-btn small-btn" id="keepWrong">오답으로 남기기</button><button class="primary-btn small-btn" id="nextAfterWrong">다음 문제</button>`;
      $('keepWrong').addEventListener('click', () => { const p=qState(currentQuestion.id); p.dueAt=Date.now(); p.wrongFlag=true; state.questions[currentQuestion.id]=p; save(); advanceQuiz(); });
      $('nextAfterWrong').addEventListener('click', advanceQuiz);
    }
    renderHome();
  }
  function rateQuestion(id, rating) {
    const p = qState(id);
    if (rating === 'easy') p.dueAt = Date.now() + DAY * (p.streak >= 4 ? 30 : p.streak >= 3 ? 14 : p.streak >= 2 ? 7 : 3);
    else p.dueAt = Date.now() + DAY;
    state.questions[id] = p; save(); advanceQuiz();
  }
  function advanceQuiz() {
    quizIndex++;
    if (quizIndex >= quizList.length) finishQuiz(); else renderQuestion();
  }
  function finishQuiz() {
    $('quizPlay').classList.add('hidden'); $('quizDone').classList.remove('hidden'); $('quizProgressFill').style.width = '100%';
    const total = session.correct + session.wrong;
    const rate = total ? Math.round(session.correct / total * 100) : 0;
    $('sessionCorrect').textContent = session.correct;
    $('sessionWrong').textContent = session.wrong;
    $('sessionRate').textContent = `${rate}%`;
    $('sessionAdvice').textContent = session.wrong ? `틀린 ${session.wrong}문항은 오답노트에 남겼습니다. 오늘 다시 풀거나 다음 복습일에 재시험하세요.` : '이번 회차에서 틀린 문항이 없습니다. 며칠 뒤 다시 풀어 장기기억으로 고정하세요.';
    state.sessions.push({ date: dateKey(), correct: session.correct, wrong: session.wrong, total });
    state.sessions = state.sessions.slice(-60); save(); renderHome();
  }
  $('answerGrid').addEventListener('click', e => { const b=e.target.closest('button[data-answer]'); if (b) answerQuestion(b.dataset.answer); });
  $('beginQuiz').addEventListener('click', () => startQuiz());
  $('startToday').addEventListener('click', () => startQuiz({ unit: 'all', mode: 'due', count: 15, order: 'due' }));
  $('startMixed').addEventListener('click', () => startQuiz({ unit: 'all', mode: 'all', count: 15, order: 'random' }));
  $('startWrong').addEventListener('click', () => startQuiz({ unit: 'all', mode: 'wrong', count: 'all', order: 'due' }));
  $('startWrongView').addEventListener('click', () => startQuiz({ unit: 'all', mode: 'wrong', count: 'all', order: 'due' }));
  $('quitQuiz').addEventListener('click', () => { $('quizPlay').classList.add('hidden'); $('quizDone').classList.add('hidden'); $('quizSetup').classList.remove('hidden'); showView('home'); });
  $('backHome').addEventListener('click', () => { $('quizDone').classList.add('hidden'); $('quizSetup').classList.remove('hidden'); showView('home'); });
  $('againWrong').addEventListener('click', () => startQuiz({ unit: 'all', mode: 'wrong', count: 'all', order: 'due' }));

  // Flashcards
  let flashDeck = [];
  let flashIndex = 0;
  let flashRevealed = false;
  function buildFlashDeck() {
    const unit = $('cardUnit').value || 'all';
    const order = $('cardOrder').value || 'due';
    flashDeck = DATA.cards.filter(c => unit === 'all' || c.unit === unit);
    if (order === 'random') flashDeck = shuffle(flashDeck);
    else if (order === 'due') flashDeck.sort((a,b) => {
      const pa=cState(a.id), pb=cState(b.id);
      const da=pa.seen ? pa.dueAt : 0, db=pb.seen ? pb.dueAt : 0;
      return da-db;
    });
    flashIndex = 0; flashRevealed = false;
  }
  function renderFlash() {
    if (!flashDeck.length) buildFlashDeck();
    if (!flashDeck.length) return;
    const card = flashDeck[flashIndex];
    $('cardLabel').textContent = DATA.units.find(u=>u.id===card.unit)?.short || '암기 카드';
    $('cardCounter').textContent = `${flashIndex+1} / ${flashDeck.length}`;
    $('cardFront').textContent = card.front;
    $('cardBack').textContent = card.back;
    $('cardBack').classList.toggle('hidden', !flashRevealed);
    $('cardHint').classList.toggle('hidden', flashRevealed);
    $('cardActions').classList.toggle('hidden', !flashRevealed);
    $('flashCard').querySelector('.front-label').textContent = flashRevealed ? 'ANSWER' : 'QUESTION';
  }
  function flipFlash() { if (!flashDeck.length) return; flashRevealed = !flashRevealed; renderFlash(); }
  function rateCard(kind) {
    const card = flashDeck[flashIndex];
    const p = cState(card.id); p.seen = (p.seen||0)+1; p.lastReviewed=Date.now();
    if (kind === 'easy') { p.easy=(p.easy||0)+1; p.streak=(p.streak||0)+1; p.dueAt=Date.now()+DAY*(p.streak>=4?30:p.streak>=3?14:p.streak>=2?7:3); }
    else if (kind === 'hard') { p.hard=(p.hard||0)+1; p.streak=0; p.dueAt=Date.now()+DAY; }
    else { p.again=(p.again||0)+1; p.streak=0; p.dueAt=Date.now(); }
    state.cards[card.id]=p; save();
    flashIndex = (flashIndex + 1) % flashDeck.length; flashRevealed=false; renderFlash(); renderHome();
  }
  $('flashCard').addEventListener('click', flipFlash);
  $('cardUnit').addEventListener('change', () => { buildFlashDeck(); renderFlash(); });
  $('cardOrder').addEventListener('change', () => { buildFlashDeck(); renderFlash(); });
  $('cardAgain').addEventListener('click', () => rateCard('again'));
  $('cardHard').addEventListener('click', () => rateCard('hard'));
  $('cardEasy').addEventListener('click', () => rateCard('easy'));
  $('nextCard').addEventListener('click', () => { flashIndex=(flashIndex+1)%flashDeck.length; flashRevealed=false; renderFlash(); });
  $('prevCard').addEventListener('click', () => { flashIndex=(flashIndex-1+flashDeck.length)%flashDeck.length; flashRevealed=false; renderFlash(); });

  // 헌정사 두문자 전용 암기·서술 테스트
  const MNEMONIC_TERMS = ['0','2','3','5','6','7','8','9'];
  let mnemonicSession = null;
  let mnemonicShowingResults = false;
  function mnemonicProgress(id) {
    return state.mnemonicProgress[id] || { status:'new', seen:0, known:0, retry:0, lastReviewed:0 };
  }
  function mnemonicQuestionPrompt(item, term) {
    return item.id === 'm03' ? item.prompt.replace('{term}', term) : item.prompt;
  }
  function mnemonicExpectedAnswer(item, term) {
    return item.variants ? item.variants[term] : item.answer;
  }
  function mnemonicIds() { return MNEMONICS.map(x => x.id); }
  function renderMnemonicHome() {
    const known = MNEMONICS.filter(x => mnemonicProgress(x.id).status === 'known').length;
    const retry = MNEMONICS.filter(x => mnemonicProgress(x.id).status === 'retry').length;
    $('mnKnownCount').textContent = known;
    $('mnRetryCount').textContent = retry;
    $('mnLastScore').textContent = state.mnemonicLastScore ? `${state.mnemonicLastScore.known}/${state.mnemonicLastScore.total}` : '—';
    $('mnResume').classList.toggle('hidden', !state.mnemonicDraft || !state.mnemonicDraft.ids?.length);
    if (mnemonicShowingResults && state.mnemonicLastSession) {
      $('mnemonicHome').classList.add('hidden'); $('mnemonicQuiz').classList.add('hidden'); $('mnemonicResults').classList.remove('hidden');
      renderMnemonicAnswerKey();
    } else if (mnemonicSession && !mnemonicSession.revealed) {
      $('mnemonicHome').classList.add('hidden'); $('mnemonicQuiz').classList.remove('hidden'); $('mnemonicResults').classList.add('hidden');
      renderMnemonicQuestion();
    } else {
      $('mnemonicHome').classList.remove('hidden'); $('mnemonicQuiz').classList.add('hidden'); $('mnemonicResults').classList.add('hidden');
    }
  }
  function persistMnemonicDraft() {
    if (!mnemonicSession) return;
    state.mnemonicDraft = {
      ids: mnemonicSession.items.map(x => x.id), term: mnemonicSession.term,
      index: mnemonicSession.index, answers: mnemonicSession.answers,
      random: mnemonicSession.random, startedAt: mnemonicSession.startedAt
    };
    save();
  }
  function startMnemonicQuiz(options = {}) {
    let ids = options.ids || mnemonicIds();
    const items = ids.map(id => MNEMONICS.find(x => x.id === id)).filter(Boolean);
    if (!items.length) { alert('다시 볼 항목이 없습니다. 전체 문제를 먼저 풀어보세요.'); return; }
    const term = MNEMONIC_TERMS[Math.floor(Math.random() * MNEMONIC_TERMS.length)];
    const random = !!options.random;
    mnemonicSession = { items: random ? shuffle(items) : items, term, index:0, answers:{}, random, startedAt:Date.now(), revealed:false };
    mnemonicShowingResults = false;
    persistMnemonicDraft();
    $('mnemonicHome').classList.add('hidden'); $('mnemonicQuiz').classList.remove('hidden'); $('mnemonicResults').classList.add('hidden'); $('mnemonicReference').classList.add('hidden');
    renderMnemonicQuestion();
    window.scrollTo({top:0,behavior:'smooth'});
  }
  function resumeMnemonicQuiz() {
    const d = state.mnemonicDraft;
    if (!d || !Array.isArray(d.ids)) return;
    const items = d.ids.map(id => MNEMONICS.find(x => x.id === id)).filter(Boolean);
    if (!items.length) { state.mnemonicDraft = null; save(); return; }
    mnemonicSession = { items, term:d.term || '0', index:Math.min(d.index || 0, items.length-1), answers:d.answers || {}, random:!!d.random, startedAt:d.startedAt || Date.now(), revealed:false };
    mnemonicShowingResults = false;
    $('mnemonicHome').classList.add('hidden'); $('mnemonicQuiz').classList.remove('hidden'); $('mnemonicResults').classList.add('hidden');
    renderMnemonicQuestion();
  }
  function renderMnemonicQuestion() {
    if (!mnemonicSession) return;
    const item = mnemonicSession.items[mnemonicSession.index];
    const total = mnemonicSession.items.length;
    $('mnQuizMode').textContent = mnemonicSession.random ? '무작위 출제' : '순서대로 출제';
    $('mnQuizCounter').textContent = `${mnemonicSession.index+1} / ${total}`;
    $('mnQuizProgress').style.width = `${(mnemonicSession.index / total) * 100}%`;
    $('mnQuestionNo').textContent = `${String(item.no).padStart(2,'0')}번`;
    $('mnQuestionTitle').textContent = item.title;
    $('mnQuestionPrompt').textContent = mnemonicQuestionPrompt(item, mnemonicSession.term);
    $('mnAnswerInput').value = mnemonicSession.answers[item.id] || '';
    $('mnPrev').disabled = mnemonicSession.index === 0;
    $('mnPrev').style.opacity = mnemonicSession.index === 0 ? '.45' : '1';
    const last = mnemonicSession.index === total-1;
    $('mnNext').classList.toggle('hidden', last);
    $('mnRevealAll').classList.toggle('hidden', !last);
    $('mnRevealAll').textContent = `전체 정답 확인 (${total}개)`;
  }
  function saveMnemonicCurrentAnswer() {
    if (!mnemonicSession) return;
    const item = mnemonicSession.items[mnemonicSession.index];
    mnemonicSession.answers[item.id] = $('mnAnswerInput').value;
    persistMnemonicDraft();
  }
  function showMnemonicAnswerKey() {
    if (!mnemonicSession) return;
    saveMnemonicCurrentAnswer();
    mnemonicSession.revealed = true;
    mnemonicShowingResults = true;
    state.mnemonicLastSession = {
      ids: mnemonicSession.items.map(x => x.id), term: mnemonicSession.term,
      answers: { ...mnemonicSession.answers }, completedAt: Date.now()
    };
    state.mnemonicDraft = null;
    save();
    $('mnemonicHome').classList.add('hidden'); $('mnemonicQuiz').classList.add('hidden'); $('mnemonicResults').classList.remove('hidden');
    renderMnemonicAnswerKey();
    window.scrollTo({top:0,behavior:'smooth'});
  }
  function renderMnemonicAnswerKey() {
    const last = state.mnemonicLastSession;
    if (!last) return;
    const ids = last.ids || mnemonicIds();
    $('mnResultCount').textContent = `${ids.length}개 정답 공개`;
    $('mnAnswerKeyList').innerHTML = ids.map((id, i) => {
      const item = MNEMONICS.find(x => x.id === id);
      if (!item) return '';
      const your = (last.answers || {})[id] || '입력하지 않음';
      const expected = mnemonicExpectedAnswer(item, last.term || '0');
      const detail = item.id === 'm03'
        ? '전체 대통령 임기표:\n' + MNEMONIC_TERMS.map(t => item.variants[t]).join('\n')
        : (item.detail || '');
      const p = mnemonicProgress(id);
      return `<article class="mnemonic-answer-item" id="mn-result-${item.id}">
        <div class="row between"><span class="pill">${String(i+1).padStart(2,'0')}번 · 원래 ${item.no}번</span><span class="pill ${p.status==='known'?'good':p.status==='retry'?'bad':''}">${p.status==='known'?'암기 완료':p.status==='retry'?'다시 보기':'미채점'}</span></div>
        <div class="mnemonic-answer-title" style="margin-top:9px">${esc(item.title)}<br><span class="muted" style="font-weight:600">${esc(mnemonicQuestionPrompt(item, last.term || '0'))}</span></div>
        <div class="mnemonic-your-answer"><strong>내가 쓴 답</strong><br>${esc(your)}</div>
        <div class="mnemonic-correct-answer"><strong>정답</strong><br>${esc(expected)}</div>
        ${detail ? `<div class="mnemonic-detail">${esc(detail)}</div>` : ''}
        <div class="mnemonic-rate">
          <button class="secondary-btn ${p.status==='known'?'selected-known':''}" data-mn-rate="known" data-mn-id="${item.id}">✓ 암기 완료</button>
          <button class="secondary-btn ${p.status==='retry'?'selected-retry':''}" data-mn-rate="retry" data-mn-id="${item.id}">↻ 다시 보기</button>
        </div>
      </article>`;
    }).join('');
    document.querySelectorAll('[data-mn-rate]').forEach(btn => btn.addEventListener('click', () => {
      rateMnemonic(btn.dataset.mnId, btn.dataset.mnRate);
      renderMnemonicAnswerKey();
    }));
    updateMnemonicScore();
  }
  function rateMnemonic(id, status) {
    const p = mnemonicProgress(id);
    p.status = status; p.seen = (p.seen || 0) + 1; p.lastReviewed = Date.now();
    if (status === 'known') p.known = (p.known || 0) + 1;
    else p.retry = (p.retry || 0) + 1;
    state.mnemonicProgress[id] = p;
    save();
    updateMnemonicScore();
    renderMnemonicHomeStatsOnly();
  }
  function renderMnemonicHomeStatsOnly() {
    const known = MNEMONICS.filter(x => mnemonicProgress(x.id).status === 'known').length;
    const retry = MNEMONICS.filter(x => mnemonicProgress(x.id).status === 'retry').length;
    $('mnKnownCount').textContent = known; $('mnRetryCount').textContent = retry;
  }
  function updateMnemonicScore() {
    const last = state.mnemonicLastSession;
    if (!last) return;
    const ids = last.ids || [];
    const known = ids.filter(id => mnemonicProgress(id).status === 'known').length;
    $('mnScoreText').textContent = `${known} / ${ids.length} 암기 완료`;
    $('mnScoreFill').style.width = `${ids.length ? known/ids.length*100 : 0}%`;
    state.mnemonicLastScore = { known, total:ids.length, date:dateKey() };
    save();
  }
  function showMnemonicReference() {
    $('mnReferenceList').innerHTML = MNEMONICS.map(item => {
      const answer = item.id === 'm03'
        ? MNEMONIC_TERMS.map(t => item.variants[t]).join('\n')
        : item.answer;
      const detail = item.detail && item.id !== 'm03' ? `<div class="mnemonic-detail">${esc(item.detail)}</div>` : '';
      return `<details class="mnemonic-reference-item"><summary>${String(item.no).padStart(2,'0')} · ${esc(item.title)}</summary><div class="note-body">${esc(answer)}</div>${detail}</details>`;
    }).join('');
    $('mnemonicReference').classList.remove('hidden');
    $('mnemonicReference').scrollIntoView({behavior:'smooth',block:'start'});
  }
  $('mnStartOrdered').addEventListener('click', () => startMnemonicQuiz({random:false}));
  $('mnStartRandom').addEventListener('click', () => startMnemonicQuiz({random:true}));
  $('mnStartRetry').addEventListener('click', () => {
    const ids = MNEMONICS.filter(x => mnemonicProgress(x.id).status === 'retry').map(x => x.id);
    if (!ids.length) { alert('다시 보기로 표시한 항목이 없습니다.'); return; }
    startMnemonicQuiz({ids,random:true});
  });
  $('mnResume').addEventListener('click', resumeMnemonicQuiz);
  $('mnShowReference').addEventListener('click', showMnemonicReference);
  $('mnHideReference').addEventListener('click', () => $('mnemonicReference').classList.add('hidden'));
  $('mnAnswerInput').addEventListener('input', saveMnemonicCurrentAnswer);
  $('mnPrev').addEventListener('click', () => { saveMnemonicCurrentAnswer(); if (mnemonicSession.index > 0) mnemonicSession.index--; persistMnemonicDraft(); renderMnemonicQuestion(); });
  $('mnNext').addEventListener('click', () => { saveMnemonicCurrentAnswer(); if (mnemonicSession.index < mnemonicSession.items.length-1) mnemonicSession.index++; persistMnemonicDraft(); renderMnemonicQuestion(); window.scrollTo({top:0,behavior:'smooth'}); });
  $('mnRevealAll').addEventListener('click', showMnemonicAnswerKey);
  $('mnExitQuiz').addEventListener('click', () => { saveMnemonicCurrentAnswer(); mnemonicSession=null; $('mnemonicQuiz').classList.add('hidden'); $('mnemonicHome').classList.remove('hidden'); renderMnemonicHome(); });
  $('mnMarkAllRetry').addEventListener('click', () => {
    if (!state.mnemonicLastSession) return;
    (state.mnemonicLastSession.ids || []).forEach(id => rateMnemonic(id,'retry'));
    renderMnemonicAnswerKey();
  });
  $('mnRetryWrong').addEventListener('click', () => {
    const ids = (state.mnemonicLastSession?.ids || []).filter(id => mnemonicProgress(id).status === 'retry');
    if (!ids.length) { alert('다시 보기로 표시한 항목이 없습니다.'); return; }
    startMnemonicQuiz({ids,random:true});
  });
  $('mnBackToMnemonic').addEventListener('click', () => { $('mnemonicResults').classList.add('hidden'); $('mnemonicHome').classList.remove('hidden'); mnemonicSession=null; mnemonicShowingResults=false; renderMnemonicHome(); });
  $('mnNewTest').addEventListener('click', () => { $('mnemonicResults').classList.add('hidden'); $('mnemonicHome').classList.remove('hidden'); mnemonicSession=null; mnemonicShowingResults=false; renderMnemonicHome(); });

  // Notes and corrections
  function renderNotes() {
    const term = ($('noteSearch').value || '').trim().toLowerCase();
    const cards = DATA.cards.filter(c => !term || `${c.front} ${c.back} ${c.page}`.toLowerCase().includes(term));
    $('noteContent').innerHTML = DATA.units.map(u => {
      const arr = cards.filter(c => c.unit === u.id);
      if (!arr.length) return '';
      return `<div class="section-head"><h2>${esc(u.title)}</h2><span class="pill">${arr.length}개</span></div>` + arr.map(c => `<details class="note-item"><summary>${esc(c.front)}<span class="pill">${esc(c.page || '')}</span></summary><div class="note-body">${esc(c.back)}</div></details>`).join('');
    }).join('') || '<div class="empty">검색 결과가 없습니다.</div>';
    $('correctionList').innerHTML = DATA.corrections.map(c => `<div class="correction"><strong>${esc(c.title)}</strong><div><del>${esc(c.before)}</del> → <span class="after">${esc(c.after)}</span></div><div class="tiny muted">${esc(c.note)}</div>${c.fullText?`<div class="note-body">${esc(c.fullText)}</div>`:''}</div>`).join('');
  }
  $('noteSearch').addEventListener('input', renderNotes);

  // Wrong answers
  function renderWrong() {
    const list = DATA.questions.filter(q => qState(q.id).wrongFlag);
    if (!list.length) { $('wrongList').innerHTML = '<div class="empty"><strong>현재 오답으로 남아 있는 문항이 없습니다.</strong><br><span class="tiny">문제를 틀리면 이곳에 자동으로 모입니다.</span></div>'; return; }
    $('wrongList').innerHTML = `<div class="row between"><span class="pill bad">${list.length}개 오답</span><span class="tiny muted">최근 오답 우선</span></div>` + list.map(q => {
      const p=qState(q.id); const unit=DATA.units.find(u=>u.id===q.unit);
      return `<div class="wrong-item"><div class="row wrap"><span class="pill bad">오답 ${p.wrong||0}회</span><span class="pill">${esc(unit?.short||'')}</span><span class="pill">${esc(q.page)}</span></div><p>${esc(q.statement)}</p><div class="wrong-reason">정답 ${q.answer} · ${esc(q.explanation)}</div><div class="row wrap" style="margin-top:10px"><button class="primary-btn small-btn" data-solve="${q.id}">이 문항 다시 풀기</button><button class="secondary-btn small-btn" data-unflag="${q.id}">오답 표시 해제</button></div></div>`;
    }).join('');
    document.querySelectorAll('[data-solve]').forEach(b => b.addEventListener('click', () => startQuiz({ ids:[b.dataset.solve], count:'all', order:'source' })));
    document.querySelectorAll('[data-unflag]').forEach(b => b.addEventListener('click', () => { const p=qState(b.dataset.unflag); p.wrongFlag=false; p.dueAt=Date.now()+DAY; state.questions[b.dataset.unflag]=p; save(); renderWrong(); renderHome(); }));
  }
  $('clearWrongMarks').addEventListener('click', () => {
    if (!confirm('오답 표시만 모두 해제할까요? 풀이 기록과 정답률은 유지됩니다.')) return;
    DATA.questions.forEach(q => { const p=qState(q.id); p.wrongFlag=false; state.questions[q.id]=p; }); save(); renderWrong(); renderHome();
  });

  // Stats and sources
  function renderStats() {
    $('recordSeen').textContent = totalSeen();
    $('recordAccuracy').textContent = totalAccuracy() === null ? '—' : `${totalAccuracy()}%`;
    $('recordCards').textContent = Object.values(state.cards).reduce((n,p)=>n+(p.seen||0),0);
    $('unitStats').innerHTML = DATA.units.map(u => {
      const qs=DATA.questions.filter(q=>q.unit===u.id);
      const seen=qs.reduce((n,q)=>n+(qState(q.id).seen||0),0);
      const correct=qs.reduce((n,q)=>n+(qState(q.id).correct||0),0);
      const wrong=qs.reduce((n,q)=>n+(qState(q.id).wrong||0),0);
      const rate=(correct+wrong)?Math.round(correct/(correct+wrong)*100):null;
      const pct=qs.length?Math.round(qs.filter(q=>qState(q.id).seen>0).length/qs.length*100):0;
      return `<div class="correction"><div class="row between"><strong>${esc(u.title)}</strong><span class="pill">${rate===null?'미풀이':rate+'% 정답'}</span></div><div class="tiny muted">${qs.length}문항 · 누적 풀이 ${seen}회</div><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>`;
    }).join('');
    $('sourceList').innerHTML = DATA.sources.map(s => `<div class="correction"><strong>${esc(s.title)}</strong><div class="tiny muted">${esc(s.detail)}</div>${s.url?`<a href="${esc(s.url)}" target="_blank" rel="noopener">원문·해설 확인</a>`:''}</div>`).join('');
  }

  // Backup / restore
  function exportBackup() {
    const payload = { app: '헌법 암기실', version: 1, exportedAt: new Date().toISOString(), state };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href=url; a.download=`헌법암기실_백업_${dateKey()}.json`; a.click(); URL.revokeObjectURL(url);
  }
  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        const s = parsed.state || parsed;
        if (!s || s.version !== 1 || !s.questions || !s.cards) throw new Error('백업 파일 형식이 맞지 않습니다.');
        if (!confirm('현재 학습기록을 가져온 백업으로 덮어쓸까요?')) return;
        state = { ...freshState(), ...s }; save(); renderHome(); renderWrong(); renderStats(); alert('백업을 불러왔습니다.');
      } catch (e) { alert(`백업을 불러오지 못했습니다: ${e.message}`); }
    };
    reader.readAsText(file);
  }
  $('backupOpen').addEventListener('click', () => showView('stats'));
  $('exportData').addEventListener('click', exportBackup);
  $('importData').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', e => { const f=e.target.files?.[0]; if (f) importBackup(f); e.target.value=''; });
  $('resetAll').addEventListener('click', () => { if (!confirm('이 기기의 모든 문제풀이·오답·암기카드·두문자 기록을 삭제할까요? 되돌릴 수 없습니다.')) return; state=freshState(); mnemonicSession=null; mnemonicShowingResults=false; save(); renderHome(); renderWrong(); renderStats(); renderMnemonicHome(); alert('학습기록을 초기화했습니다.'); });

  // Search
  $('searchOpen').addEventListener('click', () => { $('searchModal').classList.add('show'); $('globalSearch').focus(); });
  $('searchClose').addEventListener('click', () => $('searchModal').classList.remove('show'));
  $('searchModal').addEventListener('click', e => { if (e.target === $('searchModal')) $('searchModal').classList.remove('show'); });
  $('globalSearch').addEventListener('input', () => {
    const term=$('globalSearch').value.trim().toLowerCase();
    if (!term) { $('searchResults').innerHTML=''; return; }
    const qs=DATA.questions.filter(q=>`${q.statement} ${q.explanation} ${q.page}`.toLowerCase().includes(term)).slice(0,12);
    const cs=DATA.cards.filter(c=>`${c.front} ${c.back}`.toLowerCase().includes(term)).slice(0,12);
    $('searchResults').innerHTML = `<div class="tiny muted">문제 ${qs.length}개 · 암기카드 ${cs.length}개 (최대 각 12개 표시)</div>` + qs.map(q=>`<button class="wrong-item" style="width:100%;text-align:left" data-search-q="${q.id}"><span class="pill">${esc(DATA.units.find(u=>u.id===q.unit)?.short||'')} · ${esc(q.page)}</span><p>${esc(q.statement)}</p><span class="tiny muted">정답 ${q.answer} · ${esc(q.kind)}</span></button>`).join('') + cs.map(c=>`<div class="wrong-item"><strong>${esc(c.front)}</strong><div class="tiny muted">${esc(c.back)}</div></div>`).join('');
    document.querySelectorAll('[data-search-q]').forEach(b=>b.addEventListener('click',()=>{ $('searchModal').classList.remove('show'); startQuiz({ids:[b.dataset.searchQ],count:'all',order:'source'}); }));
  });

  // Initial render
  renderHome();
  renderWrong();
  renderNotes();
  renderStats();
  buildFlashDeck();
  renderFlash();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(err => console.warn('오프라인 캐시 등록 실패', err)));
  }
})();
