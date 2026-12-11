// ==========================================================================
// CEFRbek AI DOSKA & JONLI NEMIS TILI USTOZ (VIDEO 1–3 PRO ENGINE)
// Sinxron yozuvchi AI Doska + Jonli Emotsiyali Ustoz + Qattiqqo'l / Ustoz rejimlari
// Multi-API (Gemini + Groq + Edge/Gemini TTS + Gemini Live)
// ==========================================================================

(function () {
  const cefrState = {
    level: 'A1',
    topicId: 1,
    topic: null,
    persona: 'ustoz',       // 'ustoz' | 'qattiqqol'
    voice: 'Sardor',        // 'Sardor' | 'Madina'
    speed: '1.0',           // '0.9' | '1.0' | '1.15'
    boardDark: false,       // Video 1 classic notebook grid paper default; toggleable
    status: 'idle',         // 'idle' | 'thinking' | 'speaking' | 'listening' | 'live'
    mood: 'happy',          // 'happy' | 'explaining' | 'strict' | 'thinking' | 'proud'
    headlineUz: '',
    blocks: [],
    segments: [],
    activeSegIdx: -1,
    isPlaying: false,
    isMuted: false,
    subtitle: '',
    correction: null,
    miniQuiz: null,
    quizSelected: null,
    recommendedWords: [],
    fluencyHelpers: [],
    history: [],
    apisActive: null,
    micLevel: 0,
    isRecording: false,
    isLiveConnected: false,
    isLiveConnecting: false
  };

  let hostContainer = null;
  let speechSession = 0;
  let audioCtx = null;
  let analyser = null;
  let currentSource = null;
  let currentAudioEl = null;
  let animFrameId = null;
  let faceVol = 0;
  let audioCache = new Map();
  let pendingAudioMap = new Map();

  // Mic & Gemini Live state
  let micStream = null;
  let mediaRecorder = null;
  let recChunks = [];
  let micMeterTimer = null;
  let speechRecog = null;
  let interimText = '';
  let liveWs = null;
  let liveCaptureCtx = null;
  let livePlayCtx = null;
  let liveNextPlayAt = 0;
  let liveStream = null;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function colorizeDeHtml(str) {
    const safe = esc(str);
    return safe
      .replace(/\b(der|den|dem|des)\b/gi, '<span class="cefr-art-der">$1</span>')
      .replace(/\b(die|eine|meine|deine|keine)\b/gi, '<span class="cefr-art-die">$1</span>')
      .replace(/\b(das|ein|mein|dein|kein)\b/gi, '<span class="cefr-art-das">$1</span>');
  }

  function stripDeTags(str) {
    return String(str || '').replace(/\[\[\/?(?:DE|EN|TARGET)\]\]/gi, '');
  }

  function renderSubtitleHtml(speech) {
    const raw = String(speech || '');
    const parts = raw.split(/(\[\[DE\]\][\s\S]*?\[\[\/DE\]\])/gi);
    return parts.map((part) => {
      const m = part.match(/^\[\[DE\]\]([\s\S]*?)\[\[\/DE\]\]$/i);
      if (m) {
        return `<span class="cefr-sub-de">${colorizeDeHtml(m[1])}</span>`;
      }
      return esc(part);
    }).join('');
  }

  function getAudioContext() {
    if (audioCtx && audioCtx.state !== 'closed') return audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      audioCtx = new Ctx();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      return audioCtx;
    } catch (_) {
      return null;
    }
  }

  function unlockAudio() {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  function playUiTone(type = 'pop') {
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      const playNote = (freq, startOffset, dur, gainVal = 0.08, wave = 'sine') => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(gainVal, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + dur + 0.02);
      };
      if (type === 'ok') {
        playNote(523.25, 0, 0.14, 0.09, 'triangle');
        playNote(659.25, 0.09, 0.16, 0.09, 'triangle');
        playNote(783.99, 0.18, 0.24, 0.1, 'triangle');
      } else if (type === 'bad') {
        playNote(220, 0, 0.18, 0.09, 'sawtooth');
        playNote(185, 0.14, 0.22, 0.08, 'sawtooth');
      } else {
        playNote(587.33, 0, 0.09, 0.05, 'sine');
      }
    } catch (_) {}
  }

  function getSpeedRateParam(isGerman = false) {
    if (cefrState.speed === '0.9') return isGerman ? '-12%' : '-4%';
    if (cefrState.speed === '1.15') return isGerman ? '+6%' : '+16%';
    return isGerman ? '-4%' : '+8%';
  }

  function getVoiceId(isGerman = false) {
    const male = cefrState.voice === 'Sardor';
    if (isGerman) return male ? 'de-DE-ConradNeural' : 'de-DE-KatjaNeural';
    return male ? 'uz-UZ-SardorNeural' : 'uz-UZ-MadinaNeural';
  }

  function stopAudioPlayback() {
    speechSession += 1;
    cefrState.isPlaying = false;
    if (cefrState.status === 'speaking') {
      cefrState.status = cefrState.isLiveConnected ? 'live' : 'idle';
    }
    faceVol = 0;
    if (currentSource) {
      try {
        currentSource.onended = null;
        currentSource.stop();
        currentSource.disconnect();
      } catch (_) {}
      currentSource = null;
    }
    if (currentAudioEl) {
      try {
        currentAudioEl.onended = null;
        currentAudioEl.pause();
        currentAudioEl.src = '';
      } catch (_) {}
      currentAudioEl = null;
    }
    updateFaceVisuals();
  }

  async function fetchTtsBytes(text, voice, rate) {
    const key = `${voice}|${rate}|${text}`;
    if (audioCache.has(key)) return audioCache.get(key);
    if (pendingAudioMap.has(key)) return pendingAudioMap.get(key);

    const job = fetch('/api/ai/tts?v=cefrbek1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, rate })
    })
      .then((res) => {
        if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (audioCache.size > 80) {
          const first = audioCache.keys().next().value;
          audioCache.delete(first);
        }
        audioCache.set(key, buf);
        return buf;
      })
      .finally(() => {
        pendingAudioMap.delete(key);
      });

    pendingAudioMap.set(key, job);
    return job;
  }

  async function playTextAudio(text, options = {}) {
    const clean = String(text || '').trim();
    if (!clean || cefrState.isMuted) return;

    const mySess = options.session != null ? options.session : ++speechSession;
    const isGermanOnly = Boolean(options.germanOnly);
    const voice = options.voice || getVoiceId(isGermanOnly);
    const rate = options.rate || getSpeedRateParam(isGermanOnly);

    cefrState.status = 'speaking';
    updateFaceVisuals();

    try {
      const bytes = await fetchTtsBytes(clean, voice, rate);
      if (mySess !== speechSession || cefrState.isMuted) return;

      const ctx = getAudioContext();
      if (ctx) {
        if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
        const decoded = await ctx.decodeAudioData(bytes.slice(0));
        if (mySess !== speechSession || cefrState.isMuted) return;

        await new Promise((resolve) => {
          const src = ctx.createBufferSource();
          src.buffer = decoded;
          if (analyser) {
            src.connect(analyser);
            analyser.connect(ctx.destination);
          } else {
            src.connect(ctx.destination);
          }
          currentSource = src;
          src.onended = () => {
            if (currentSource === src) currentSource = null;
            resolve();
          };
          src.start(0);
        });
        return;
      }

      const headBytes = new Uint8Array(bytes.slice(0, 4));
      const isWavBlob = headBytes.length === 4 && headBytes[0] === 0x52 && headBytes[1] === 0x49 && headBytes[2] === 0x46 && headBytes[3] === 0x46;
      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: isWavBlob ? 'audio/wav' : 'audio/mpeg' }));
      await new Promise((resolve) => {
        const audio = new Audio(blobUrl);
        currentAudioEl = audio;
        audio.onended = () => {
          URL.revokeObjectURL(blobUrl);
          if (currentAudioEl === audio) currentAudioEl = null;
          resolve();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(blobUrl);
          if (currentAudioEl === audio) currentAudioEl = null;
          resolve();
        };
        audio.play().catch(resolve);
      });
    } catch (err) {
      // Fallback: browser Web Speech API if backend TTS offline
      if (mySess !== speechSession) return;
      await new Promise((resolve) => {
        if (typeof window !== 'undefined' && window.speechSynthesis) {
          try {
            window.speechSynthesis.cancel();
            const u = new SpeechSynthesisUtterance(stripDeTags(clean));
            u.lang = isGermanOnly ? 'de-DE' : 'uz-UZ';
            u.rate = cefrState.speed === '0.9' ? 0.9 : cefrState.speed === '1.15' ? 1.15 : 1.0;
            u.onend = resolve;
            u.onerror = resolve;
            window.speechSynthesis.speak(u);
            return;
          } catch (_) {}
        }
        setTimeout(resolve, Math.min(4500, Math.max(1500, clean.length * 48)));
      });
    } finally {
      if (mySess === speechSession && !cefrState.isPlaying) {
        cefrState.status = cefrState.isLiveConnected ? 'live' : 'idle';
        faceVol = 0;
        updateFaceVisuals();
      }
    }
  }

  // ===== INSTANT S. SAIDOV LOCAL SYNCHRONIZED LESSON BUILDER =====
  function buildLocalRichSegments(topic, level, persona) {
    if (!topic) return { headlineUz: '', segments: [], miniQuiz: null, recommendedWords: [], fluencyHelpers: [] };

    const b = topic.boardData || {};
    const rules = Array.isArray(b.ruleSections) ? b.ruleSections : [];
    const sr = topic.saidovRef || {};
    const rows = Array.isArray(b.tableRows) ? b.tableRows : [];
    const vocab = Array.isArray(topic.vocabulary) ? topic.vocabulary : [];
    const ex = topic.exercises || {};
    const isStrict = persona === 'qattiqqol';
    const r0 = rules[0] || {};
    const r1 = rules[1] || null;
    const ex0 = (r0.examples && r0.examples[0]) || null;
    const ex1 = (r0.examples && r0.examples[1]) || null;

    const segments = [];

    // Beat 1: Greeting + Golden Formula on Doska
    const greetSpeech = isStrict
      ? `Diqqat! Qattiqqo'l CEFRbek aloqada! Bugun ${topic.titleUz || topic.title} mavzusini tez va xatosiz o'zlashtiramiz. ${sr.summary || ''} Formula: ${r0.formula || 'doskaga qarang!'}`
      : `Hallo! Men Ustoz CEFRbekman! Bugun siz bilan ${topic.titleUz || topic.title} mavzusini eng oson va aniq usulda o'rganamiz. ${sr.summary || ''}`;

    segments.push({
      speech: greetSpeech + (ex0 ? ` Mana asosiy namuna: [[DE]]${ex0.de}[[/DE]] — tarjimasi: ${ex0.uz}.` : ''),
      mood: isStrict ? 'strict' : 'happy',
      boardBlock: {
        type: 'formula',
        badge: `🔑 OLTIN FORMULA • ${sr.section || level}`,
        title: topic.title,
        formula: r0.formula || sr.summary || topic.titleUz,
        body: sr.summary || topic.titleUz,
        items: ex0 ? [{ de: ex0.de, uz: ex0.uz, note: 'Asosiy namuna' }] : []
      }
    });

    // Beat 2: Deep rule + color-coded German articles / vocabulary
    const artItems = vocab.slice(0, 4).map((v) => ({
      de: v.word,
      article: v.article || '',
      uz: v.uz,
      note: v.example || ''
    }));
    const ruleSpeech = `${r0.explanation || 'Asosiy qoidani ko‘rib chiqamiz.'}` +
      (ex1 ? ` Yana bir aniq misol: [[DE]]${ex1.de}[[/DE]], ya'ni ${ex1.uz}.` : '') +
      (artItems.length && artItems.some((a) => a.article)
        ? ` Artikl ranglariga e'tibor bering: ko'k rang — [[DE]]der[[/DE]], qizil rang — [[DE]]die[[/DE]], yashil rang — [[DE]]das[[/DE]]!`
        : '');

    segments.push({
      speech: ruleSpeech,
      mood: 'explaining',
      boardBlock: {
        type: artItems.some((a) => a.article) ? 'articles' : 'rule',
        badge: '📖 CHUQUR QOIDA & RANG KODI',
        title: (r0.title || '1-Qoida va Tartib').replace(/^\d+\.\s*/, ''),
        body: r0.explanation || topic.titleUz,
        items: artItems.length ? artItems : (r0.examples || []).slice(0, 3)
      }
    });

    // Beat 3: Exam trap / Wrong vs Correct comparison
    const gf = ex.gapFill;
    const tr0 = Array.isArray(ex.trainer) && ex.trainer[0];
    let wrongEx = '';
    let correctEx = '';
    let whyTxt = '';
    if (gf && Array.isArray(gf.options) && typeof gf.correct === 'number') {
      const rightOpt = gf.options[gf.correct];
      const wrongOpt = gf.options.find((_, i) => i !== gf.correct) || '...';
      correctEx = gf.sentence.replace('______', rightOpt);
      wrongEx = gf.sentence.replace('______', wrongOpt);
      whyTxt = gf.explanation || (r1 && r1.explanation) || topic.titleUz;
    } else if (tr0 && Array.isArray(tr0.options)) {
      const rightOpt = tr0.options[tr0.ans] || '';
      const wrongOpt = tr0.options.find((_, i) => i !== tr0.ans) || '...';
      correctEx = (tr0.prompt || '').replace('___', rightOpt);
      wrongEx = (tr0.prompt || '').replace('___', wrongOpt);
      whyTxt = tr0.explain || (r1 && r1.explanation) || '';
    } else if (r1 && r1.examples && r1.examples[0]) {
      correctEx = r1.examples[0].de;
      whyTxt = r1.explanation || '';
    }

    if (correctEx || r1) {
      segments.push({
        speech: (isStrict
          ? `Imtihonda ko'pchilik aynan shu yerda qoqiladi! Diqqat bilan doskaga qarang! `
          : `Endi esa o'quvchilar ko'p adashadigan nozik joyni ko'ramiz! `) +
          (r1 && r1.explanation ? `${r1.explanation} ` : '') +
          (correctEx ? `To'g'ri shakli: [[DE]]${correctEx}[[/DE]]. ${whyTxt}` : ''),
        mood: isStrict ? 'strict' : 'explaining',
        boardBlock: {
          type: wrongEx ? 'comparison' : 'rule',
          badge: '⚡ IMTIHON TUZOG‘I',
          title: (r1 && r1.title) ? r1.title.replace(/^\d+\.\s*/, '') : 'To‘g‘ri ✅ vs Xato ❌',
          wrong: wrongEx,
          correct: correctEx,
          whyUz: whyTxt || (r1 && r1.explanation) || '',
          body: (r1 && r1.explanation) || whyTxt
        }
      });
    }

    // Beat 4: Practical Table Examples + Call to Action
    const rowItems = rows.slice(0, 4).map((r) => ({
      de: r.slice(1, -1).filter((x) => x && x !== '—').join(' '),
      uz: r[r.length - 1] || '',
      note: r[0] || ''
    })).filter((it) => it.de);

    const exSentence = (ex0 && ex0.de) || (rowItems[0] && rowItems[0].de) || '';
    segments.push({
      speech: `Mana doskada hayotiy jadvalli namunalar turibdi! ` +
        (exSentence ? `Masalan: [[DE]]${exSentence}[[/DE]]. ` : '') +
        (isStrict
          ? `Endi dangasalik qilmay pastdagi mini-o'yinni yeching yoki mikrofonni bosib menga nemischa bir gap ayting!`
          : `Endi pastdagi mini-o'yinni bosib tekshirib ko'ring yoki mikrofon orqali mendan istalgan savol so'rang!`),
      mood: 'proud',
      boardBlock: {
        type: 'examples',
        badge: '🇩🇪 S. SAIDOV JADVAL MISOLLARI',
        title: 'Jonli Gap Tuzish Namunasi',
        items: rowItems.length ? rowItems : (r0.examples || []).map((e) => ({ de: e.de, uz: e.uz, note: 'Namuna' }))
      }
    });

    // Build interactive inline mini-quiz (like Video 1 "____ Katze?")
    let miniQuiz = null;
    if (tr0 && Array.isArray(tr0.options)) {
      miniQuiz = {
        questionUz: tr0.prompt,
        promptDe: '',
        options: tr0.options,
        correctIndex: typeof tr0.ans === 'number' ? tr0.ans : 0,
        explainUz: tr0.explain || ''
      };
    } else if (gf && Array.isArray(gf.options)) {
      miniQuiz = {
        questionUz: "Bo'sh o'rinni to'ldiring:",
        promptDe: gf.sentence,
        options: gf.options,
        correctIndex: typeof gf.correct === 'number' ? gf.correct : 0,
        explainUz: gf.explanation || ''
      };
    }

    const recommendedWords = vocab.slice(0, 6).map((v) => ({
      de: v.word,
      article: v.article || '',
      uz: v.uz,
      tag: level
    }));

    const fluencyHelpers = [
      ...(r0.examples || []).slice(0, 2).map((e) => ({ de: e.de, uz: e.uz })),
      ...(r1 && r1.examples ? r1.examples.slice(0, 1).map((e) => ({ de: e.de, uz: e.uz })) : []),
      { de: `Kann ich eine Frage stellen?`, uz: `Savol bersam bo'ladimi?` }
    ].slice(0, 4);

    return {
      headlineUz: topic.titleUz || topic.title,
      segments,
      miniQuiz,
      recommendedWords,
      fluencyHelpers
    };
  }

  // ===== SVG ANIMATED CEFRBEK MASCOT (VIDEO 1 ROBOT + VIDEO 2/3 EXPRESSIVE PILL) =====
  function renderMascotSvg(mood, status, persona) {
    const isStrict = persona === 'qattiqqol' || mood === 'strict';
    const isSpeaking = status === 'speaking' || status === 'live';
    const isListening = status === 'listening';
    const isThinking = status === 'thinking';

    const frameGradId = isStrict ? 'cefrFlameGrad' : 'cefrPurpleGrad';
    const eyeFill = isStrict ? '#fb923c' : isListening ? '#38bdf8' : '#34d399';
    const antennaClr = isListening ? '#ef4444' : isThinking ? '#f59e0b' : isStrict ? '#f97316' : '#34d399';

    let browsHtml = '';
    if (isStrict) {
      browsHtml = `
        <line x1="34" y1="38" x2="50" y2="43" stroke="#fb923c" stroke-width="3.4" stroke-linecap="round"/>
        <line x1="86" y1="38" x2="70" y2="43" stroke="#fb923c" stroke-width="3.4" stroke-linecap="round"/>
      `;
    } else if (isThinking) {
      browsHtml = `
        <path d="M35 39 Q43 34 50 38" fill="none" stroke="#60a5fa" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M70 36 Q78 33 85 38" fill="none" stroke="#60a5fa" stroke-width="2.6" stroke-linecap="round"/>
      `;
    }

    const eyeY = isThinking ? 46 : 48;
    const eyeRx = mood === 'happy' || mood === 'proud' ? 5.2 : 4.8;
    const mouthPath = isSpeaking
      ? `<ellipse id="cefrMouthEl" cx="60" cy="68" rx="8.5" ry="5.5" fill="${eyeFill}" opacity="0.95"/>`
      : isStrict
      ? `<path id="cefrMouthEl" d="M51 70 Q60 65 69 70" fill="none" stroke="#fb923c" stroke-width="3.2" stroke-linecap="round"/>`
      : `<path id="cefrMouthEl" d="M50 66 Q60 74 70 66" fill="none" stroke="${eyeFill}" stroke-width="3.2" stroke-linecap="round"/>`;

    return `
      <svg viewBox="0 0 120 112" class="cefr-robot-svg ${status}" aria-hidden="true">
        <defs>
          <linearGradient id="cefrPurpleGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#8b5cf6"/>
            <stop offset="55%" stop-color="#6366f1"/>
            <stop offset="100%" stop-color="#4f46e5"/>
          </linearGradient>
          <linearGradient id="cefrFlameGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#f97316"/>
            <stop offset="60%" stop-color="#ea580c"/>
            <stop offset="100%" stop-color="#dc2626"/>
          </linearGradient>
          <linearGradient id="cefrVisorGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0f172a"/>
            <stop offset="100%" stop-color="#020617"/>
          </linearGradient>
        </defs>
        <!-- Antenna -->
        <line x1="60" y1="22" x2="60" y2="11" stroke="#a5b4fc" stroke-width="3" stroke-linecap="round"/>
        <circle cx="60" cy="8.5" r="5" fill="${antennaClr}">
          <animate attributeName="opacity" values="0.7;1;0.7" dur="1.4s" repeatCount="indefinite"/>
        </circle>
        <!-- Cute side ears / headphones -->
        <rect x="11" y="42" width="8" height="24" rx="4" fill="#6366f1"/>
        <rect x="101" y="42" width="8" height="24" rx="4" fill="#6366f1"/>
        <!-- Body chassis -->
        <rect x="17" y="21" width="86" height="68" rx="22" fill="url(#${frameGradId})" stroke="rgba(255,255,255,0.28)" stroke-width="2"/>
        <!-- Visor screen -->
        <rect x="26" y="30" width="68" height="50" rx="14" fill="url(#cefrVisorGrad)" stroke="rgba(255,255,255,0.12)" stroke-width="1.2"/>
        ${browsHtml}
        <!-- Eyes -->
        <circle cx="43" cy="${eyeY}" r="${eyeRx}" fill="${eyeFill}">
          <animate attributeName="ry" values="${eyeRx};0.8;${eyeRx}" keyTimes="0;0.04;0.08" dur="3.6s" repeatCount="indefinite"/>
        </circle>
        <circle cx="77" cy="${eyeY}" r="${eyeRx}" fill="${eyeFill}">
          <animate attributeName="ry" values="${eyeRx};0.8;${eyeRx}" keyTimes="0;0.04;0.08" dur="3.6s" repeatCount="indefinite"/>
        </circle>
        <circle cx="41.5" cy="${eyeY - 1.5}" r="1.5" fill="#ffffff" opacity="0.85"/>
        <circle cx="75.5" cy="${eyeY - 1.5}" r="1.5" fill="#ffffff" opacity="0.85"/>
        <!-- Mouth -->
        ${mouthPath}
        <!-- Visor reflection pill on bottom-left (Video 1 detail!) -->
        <rect x="33" y="71" width="12" height="3.2" rx="1.6" fill="#ffffff" opacity="0.55"/>
        <!-- Feet -->
        <rect x="38" y="90" width="11" height="8" rx="4" fill="#4f46e5"/>
        <rect x="71" y="90" width="11" height="8" rx="4" fill="#4f46e5"/>
        <!-- Writing Pencil on right hand -->
        <g transform="translate(97, 68) rotate(-28)">
          <rect x="0" y="0" width="18" height="6.5" rx="2.5" fill="#a855f7" stroke="#f8fafc" stroke-width="1.2"/>
          <polygon points="18,0 24,3.25 18,6.5" fill="#fde68a"/>
        </g>
      </svg>
    `;
  }

  function startMouthAnimationLoop() {
    if (animFrameId) return;
    const tick = () => {
      if (!hostContainer || !document.body.contains(hostContainer)) {
        animFrameId = null;
        return;
      }
      if (cefrState.status === 'speaking' || cefrState.status === 'live') {
        let vol = 0.45 + Math.abs(Math.sin(Date.now() * 0.015)) * 0.45;
        if (analyser && cefrState.status === 'speaking') {
          try {
            const arr = new Uint8Array(analyser.frequencyBinCount);
            analyser.getByteFrequencyData(arr);
            const avg = arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
            if (avg > 1) vol = Math.min(1, avg / 55);
          } catch (_) {}
        }
        faceVol = vol;
        const mouthEl = document.getElementById('cefrMouthEl');
        if (mouthEl && mouthEl.tagName.toLowerCase() === 'ellipse') {
          mouthEl.setAttribute('ry', (2.6 + vol * 5.2).toFixed(2));
          mouthEl.setAttribute('rx', (6.5 + vol * 3.5).toFixed(2));
        }
        const waveBars = document.querySelectorAll('.cefr-wave-bar');
        waveBars.forEach((bar, i) => {
          const h = 4 + Math.round((0.35 + Math.abs(Math.sin(Date.now() * 0.014 + i * 0.8))) * vol * 18);
          bar.style.height = `${h}px`;
        });
      } else if (cefrState.status === 'listening') {
        const lvl = Math.max(0.15, cefrState.micLevel || 0.25);
        document.querySelectorAll('.cefr-wave-bar').forEach((bar, i) => {
          const h = 4 + Math.round((0.4 + Math.abs(Math.cos(Date.now() * 0.016 + i))) * lvl * 18);
          bar.style.height = `${h}px`;
        });
      }
      animFrameId = requestAnimationFrame(tick);
    };
    animFrameId = requestAnimationFrame(tick);
  }

  function updateFaceVisuals() {
    const stage = document.getElementById('cefrFaceStage');
    const avatarWrap = document.getElementById('cefrAvatarWrap');
    const stateLbl = document.getElementById('cefrStatusPill');
    const nameEl = document.getElementById('cefrPersonaTitle');
    if (stage) {
      stage.classList.remove('is-speaking', 'is-listening', 'is-thinking', 'is-strict', 'is-live');
      if (cefrState.persona === 'qattiqqol' || cefrState.mood === 'strict') stage.classList.add('is-strict');
      if (cefrState.status === 'speaking') stage.classList.add('is-speaking');
      else if (cefrState.status === 'listening') stage.classList.add('is-listening');
      else if (cefrState.status === 'thinking') stage.classList.add('is-thinking');
      else if (cefrState.status === 'live') stage.classList.add('is-live');
    }
    if (avatarWrap) {
      avatarWrap.innerHTML = renderMascotSvg(cefrState.mood, cefrState.status, cefrState.persona);
    }
    if (nameEl) {
      nameEl.textContent = cefrState.persona === 'qattiqqol' ? "😡 Qattiqqo'l CEFRbek" : '🤖 Ustoz CEFRbek';
    }
    if (stateLbl) {
      const txtMap = {
        speaking: 'Gapirmoqda...',
        listening: 'Sizni eshitmoqda...',
        thinking: "O'ylamoqda & Doska yozmoqda...",
        live: 'Jonli suhbat faol',
        idle: 'Tayyor • Gapiring yoki bosing'
      };
      stateLbl.textContent = txtMap[cefrState.status] || txtMap.idle;
    }
    const subEl = document.getElementById('cefrLiveSubtitle');
    if (subEl) {
      subEl.innerHTML = cefrState.subtitle
        ? renderSubtitleHtml(cefrState.subtitle)
        : '<span style="opacity:0.7;">Darsni boshlash uchun «▶ Tushuntir» ni bosing yoki pastdan savol bering.</span>';
    }
    const playBtn = document.getElementById('cefrPlayToggleBtn');
    if (playBtn) {
      playBtn.innerHTML = cefrState.isPlaying
        ? '<span>⏸ To‘xtatish</span>'
        : '<span>▶ Tushuntir</span>';
    }
    const micBtn = document.getElementById('cefrMicBtn');
    if (micBtn) {
      micBtn.classList.toggle('is-listening', cefrState.isRecording);
      micBtn.innerHTML = cefrState.isRecording
        ? '<span class="cefr-mic-dot"></span><span>Yuborish</span>'
        : '<span>🎙️ Gapiring</span>';
    }
    const liveBtn = document.getElementById('cefrLiveCallBtn');
    if (liveBtn) {
      liveBtn.classList.toggle('active', cefrState.isLiveConnected || cefrState.isLiveConnecting);
      liveBtn.textContent = cefrState.isLiveConnecting
        ? 'Ulanmoqda...'
        : cefrState.isLiveConnected
        ? '📞 Uzish'
        : '📞 Jonli Aloqa';
    }
  }

  // ===== DOSKA BLOCK RENDERER (WRITES WHATEVER AI SAYS) =====
  function renderDoskaBlockHtml(blk, idx, isActive) {
    if (!blk) return '';
    const activeCls = isActive ? 'is-writing' : '';
    const typeCls = `cefr-blk-${blk.type || 'rule'}`;
    const items = Array.isArray(blk.items) ? blk.items : [];

    let inner = '';
    if (blk.type === 'formula' && blk.formula) {
      inner += `<div class="cefr-doska-formula">${colorizeDeHtml(blk.formula)}</div>`;
    }
    if (blk.body) {
      inner += `<p class="cefr-doska-body">${colorizeDeHtml(blk.body)}</p>`;
    }
    if (blk.type === 'comparison' && (blk.wrong || blk.correct)) {
      inner += `
        <div class="cefr-compare-grid">
          ${blk.wrong ? `<div class="cefr-cmp-wrong"><span class="cefr-cmp-lbl">❌ Xato</span><div>${esc(blk.wrong)}</div></div>` : ''}
          ${blk.correct ? `
            <div class="cefr-cmp-right">
              <div class="cefr-cmp-top">
                <span class="cefr-cmp-lbl">✅ To‘g‘ri</span>
                <button type="button" class="cefr-mini-spk" onclick="CefrbekDeutschStudio.speakGerman('${esc(blk.correct).replace(/'/g, "\\'")}')">🔊</button>
              </div>
              <div>${colorizeDeHtml(blk.correct)}</div>
            </div>
          ` : ''}
        </div>
      `;
      if (blk.whyUz) {
        inner += `<div class="cefr-cmp-why">💡 ${esc(blk.whyUz)}</div>`;
      }
    }
    if (items.length) {
      inner += `
        <div class="cefr-doska-examples">
          ${items.map((it) => {
            const phrase = it.article ? `${it.article} ${it.de}` : it.de;
            return `
              <div class="cefr-ex-row">
                <div class="cefr-ex-main">
                  <button type="button" class="cefr-mini-spk" onclick="CefrbekDeutschStudio.speakGerman('${esc(phrase).replace(/'/g, "\\'")}')" title="Tinglash">🔊</button>
                  <div class="cefr-ex-text">
                    <div class="cefr-ex-de">${colorizeDeHtml(phrase)}</div>
                    ${it.uz ? `<div class="cefr-ex-uz">${esc(it.uz)}</div>` : ''}
                  </div>
                </div>
                ${it.note ? `<span class="cefr-ex-note">${esc(it.note)}</span>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    return `
      <div class="cefr-doska-block ${typeCls} ${activeCls}" id="cefrDoskaBlk_${idx}">
        <div class="cefr-blk-head">
          ${blk.badge ? `<span class="cefr-blk-badge">${esc(blk.badge)}</span>` : ''}
          ${blk.title ? `<h4 class="cefr-blk-title">${esc(blk.title)}</h4>` : ''}
          ${isActive ? '<span class="cefr-pen-tag">✍️ Yozilmoqda</span>' : ''}
        </div>
        ${inner}
      </div>
    `;
  }

  function renderCorrectionBanner() {
    const c = cefrState.correction;
    if (!c || (!c.hasError && !c.correctedDe && !c.explanationUz)) return '';
    return `
      <div class="cefr-doska-block cefr-blk-correction ${c.hasError ? 'is-err' : 'is-ok'}">
        <div class="cefr-blk-head">
          <span class="cefr-blk-badge">${c.hasError ? '❌ XATO TAHLILI & TUZATISH' : '✅ AJOYIB JAVOB'}</span>
          ${c.correctedDe ? `<button type="button" class="cefr-mini-spk" onclick="CefrbekDeutschStudio.speakGerman('${esc(c.correctedDe).replace(/'/g, "\\'")}')">🔊 Namuna</button>` : ''}
        </div>
        ${c.userSentence ? `<div class="cefr-corr-user">Siz: «${esc(c.userSentence)}»</div>` : ''}
        ${c.correctedDe ? `<div class="cefr-corr-fix">To‘g‘risi: <strong>${colorizeDeHtml(c.correctedDe)}</strong></div>` : ''}
        ${c.explanationUz ? `<div class="cefr-corr-uz">${esc(c.explanationUz)}</div>` : ''}
        ${c.repeatPromptDe ? `<div class="cefr-corr-repeat">🗣️ Takrorlang: «${colorizeDeHtml(c.repeatPromptDe)}»</div>` : ''}
      </div>
    `;
  }

  function renderMiniQuizHtml() {
    const mq = cefrState.miniQuiz;
    if (!mq || !Array.isArray(mq.options) || !mq.options.length) return '';
    const chosen = cefrState.quizSelected;
    const isAnswered = chosen !== null && chosen !== undefined;
    const isRight = isAnswered && chosen === mq.correctIndex;

    return `
      <div class="cefr-mini-game-card">
        <div class="cefr-game-head">
          <span>🎮 MINI-O'YIN</span>
          <small>Doska ichida tezkor sinov</small>
        </div>
        <div class="cefr-game-q">${colorizeDeHtml(mq.questionUz || '')}</div>
        ${mq.promptDe ? `<div class="cefr-game-prompt">${esc(mq.promptDe).replace(/_{2,}/g, isRight ? `<span class="cefr-art-das">${esc(mq.options[mq.correctIndex])}</span>` : '<span class="cefr-game-blank">____</span>')}</div>` : ''}
        <div class="cefr-game-opts">
          ${mq.options.map((opt, idx) => {
            let cls = 'cefr-game-opt';
            if (isAnswered) {
              if (idx === mq.correctIndex) cls += ' correct';
              else if (idx === chosen) cls += ' wrong';
            }
            return `
              <button type="button" class="${cls}" onclick="CefrbekDeutschStudio.answerMiniQuiz(${idx})">
                <span>${esc(opt)}</span>
                ${isAnswered && idx === mq.correctIndex ? ' <span>✓</span>' : isAnswered && idx === chosen ? ' <span>✕</span>' : ''}
              </button>
            `;
          }).join('')}
        </div>
        ${isAnswered ? `
          <div class="cefr-game-fb ${isRight ? 'ok' : 'bad'}">
            ${isRight ? '🎉 Barakalla! ' : '💡 Diqqat: '}${esc(mq.explainUz || '')}
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderDoskaArea() {
    const boardEl = document.getElementById('cefrDoskaPaper');
    if (!boardEl) return;
    boardEl.classList.toggle('is-dark', cefrState.boardDark);

    const blocksHtml = cefrState.blocks.length
      ? cefrState.blocks.map((blk, i) => renderDoskaBlockHtml(blk, i, i === cefrState.activeSegIdx && cefrState.isPlaying)).join('')
      : '<div class="cefr-doska-empty">CEFRbek yozishga tayyor...</div>';

    boardEl.innerHTML = `
      <div class="cefr-doska-headline">
        <span>📘 ${esc(cefrState.headlineUz || (cefrState.topic && cefrState.topic.title) || '')}</span>
        <div class="cefr-step-dots">
          ${cefrState.segments.map((s, idx) => `
            <button type="button" class="cefr-step-dot ${idx === cefrState.activeSegIdx ? 'active' : idx < cefrState.activeSegIdx ? 'done' : ''}"
                    onclick="CefrbekDeutschStudio.jumpToSegment(${idx})" title="${idx + 1}-qadam">
              ${idx + 1}
            </button>
          `).join('')}
        </div>
      </div>
      ${renderCorrectionBanner()}
      <div class="cefr-doska-stream">${blocksHtml}</div>
      ${renderMiniQuizHtml()}
    `;

    const activeCard = document.getElementById(`cefrDoskaBlk_${cefrState.activeSegIdx}`);
    if (activeCard && typeof activeCard.scrollIntoView === 'function') {
      try {
        activeCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch (_) {}
    }
  }

  function renderHelperDeck() {
    const wordsEl = document.getElementById('cefrWordsDeck');
    const helpersEl = document.getElementById('cefrHelpersDeck');
    if (wordsEl) {
      wordsEl.innerHTML = (cefrState.recommendedWords || []).map((w) => {
        const phrase = w.article ? `${w.article} ${w.de}` : w.de;
        return `
          <button type="button" class="cefr-word-chip" onclick="CefrbekDeutschStudio.speakGerman('${esc(phrase).replace(/'/g, "\\'")}')">
            <span class="cefr-chip-de">${colorizeDeHtml(phrase)}</span>
            <span class="cefr-chip-uz">${esc(w.uz)}</span>
            <span class="cefr-chip-spk">🔊</span>
          </button>
        `;
      }).join('');
    }
    if (helpersEl) {
      helpersEl.innerHTML = (cefrState.fluencyHelpers || []).map((f) => `
        <button type="button" class="cefr-helper-chip" onclick="CefrbekDeutschStudio.speakGerman('${esc(f.de).replace(/'/g, "\\'")}')">
          <div class="cefr-hp-de">🔊 ${colorizeDeHtml(f.de)}</div>
          <div class="cefr-hp-uz">${esc(f.uz)}</div>
        </button>
      `).join('');
    }
  }

  // ===== SYNCHRONIZED SPEAK + WRITE RUNNER =====
  async function playSyncedSegments(segments, startIdx = 0) {
    if (!Array.isArray(segments) || !segments.length) return;
    stopAudioPlayback();
    unlockAudio();

    const mySess = ++speechSession;
    cefrState.segments = segments;
    cefrState.isPlaying = true;
    cefrState.blocks = segments.slice(0, Math.max(1, startIdx + 1)).map((s) => s.boardBlock).filter(Boolean);

    for (let i = startIdx; i < segments.length; i++) {
      if (mySess !== speechSession || !cefrState.isPlaying) break;
      const seg = segments[i];
      cefrState.activeSegIdx = i;
      cefrState.mood = seg.mood || (cefrState.persona === 'qattiqqol' ? 'strict' : 'explaining');
      cefrState.subtitle = seg.speech || '';

      // Synchronously write THIS segment's block onto AI Doska right as voice begins!
      if (seg.boardBlock) {
        const existingIdx = cefrState.blocks.indexOf(seg.boardBlock);
        if (existingIdx === -1) cefrState.blocks.push(seg.boardBlock);
      }
      renderDoskaArea();
      updateFaceVisuals();

      // Preload next beat in background for gapless smooth transition
      if (i + 1 < segments.length && segments[i + 1].speech && !cefrState.isMuted) {
        fetchTtsBytes(segments[i + 1].speech, getVoiceId(false), getSpeedRateParam(false)).catch(() => {});
      }

      if (seg.speech && !cefrState.isMuted) {
        await playTextAudio(seg.speech, { session: mySess, germanOnly: false });
      } else {
        await new Promise((r) => setTimeout(r, 1500));
      }

      if (mySess !== speechSession) break;
      playUiTone('pop');
      await new Promise((r) => setTimeout(r, 320));
    }

    if (mySess === speechSession) {
      cefrState.isPlaying = false;
      cefrState.activeSegIdx = -1;
      cefrState.status = cefrState.isLiveConnected ? 'live' : 'idle';
      cefrState.mood = cefrState.persona === 'qattiqqol' ? 'strict' : 'happy';
      renderDoskaArea();
      updateFaceVisuals();
    }
  }

  // ===== CALL MULTI-API CEFRBEK BACKEND =====
  async function requestAiLessonOrReply(mode = 'deep_explain', userMessage = '') {
    if (!cefrState.topic) return;
    stopAudioPlayback();
    cefrState.status = 'thinking';
    cefrState.mood = 'thinking';
    cefrState.subtitle = mode === 'ask_or_answer'
      ? `«${userMessage}» bo'yicha AI Doska yozmoqda...`
      : 'CEFRbek AI mavzuni chuqur tahlil qilib Doskaga yozmoqda...';
    updateFaceVisuals();

    const t = cefrState.topic;
    const b = t.boardData || {};
    const payload = {
      level: cefrState.level,
      mode,
      persona: cefrState.persona,
      userMessage,
      history: cefrState.history.slice(-8),
      topic: {
        id: t.id,
        title: t.title,
        titleUz: t.titleUz,
        section: (t.saidovRef && t.saidovRef.section) || cefrState.level,
        summary: (t.saidovRef && t.saidovRef.summary) || t.titleUz,
        rules: b.ruleSections || [],
        tableRows: b.tableRows || [],
        vocabulary: t.vocabulary || []
      }
    };

    try {
      const res = await fetch('/api/ai/deutsch-cefrbek', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success || !Array.isArray(data.segments) || !data.segments.length) {
        throw new Error(data.message || 'AI javob bermadi');
      }

      if (userMessage) {
        cefrState.history.push({ role: 'user', text: userMessage });
      }
      cefrState.history.push({
        role: 'assistant',
        text: data.segments.map((s) => stripDeTags(s.speech)).join(' ')
      });

      cefrState.headlineUz = data.headlineUz || t.titleUz || t.title;
      cefrState.correction = data.correction && (data.correction.hasError || data.correction.correctedDe || data.correction.explanationUz)
        ? data.correction
        : null;
      if (data.miniQuiz) {
        cefrState.miniQuiz = data.miniQuiz;
        cefrState.quizSelected = null;
      }
      if (Array.isArray(data.recommendedWords) && data.recommendedWords.length) {
        cefrState.recommendedWords = data.recommendedWords;
      }
      if (Array.isArray(data.fluencyHelpers) && data.fluencyHelpers.length) {
        cefrState.fluencyHelpers = data.fluencyHelpers;
      }
      cefrState.apisActive = data.apisActive || null;

      renderHelperDeck();
      await playSyncedSegments(data.segments, 0);
    } catch (err) {
      console.warn('[CEFRbek Studio AI]', err.message);
      // Clean fallback to rich local curriculum segments if network/API hiccups
      const localPack = buildLocalRichSegments(t, cefrState.level, cefrState.persona);
      cefrState.subtitle = `AI ulanishida kechikish (${err.message}). Darslik bo'yicha davom etamiz!`;
      await playSyncedSegments(localPack.segments, 0);
    }
  }

  // ===== TWO-WAY BILINGUAL VOICE INPUT =====
  async function startOrStopMic() {
    unlockAudio();
    if (cefrState.isLiveConnected) {
      disconnectGeminiLive();
      return;
    }
    if (cefrState.isRecording) {
      stopMicCapture();
      return;
    }

    stopAudioPlayback();
    interimText = '';
    cefrState.isRecording = true;
    cefrState.status = 'listening';
    cefrState.subtitle = 'Gapiring (o‘zbekcha savol yoki nemischa gap)...';
    updateFaceVisuals();

    // Optional live preview via browser SpeechRecognition
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      try {
        speechRecog = new SR();
        speechRecog.lang = 'de-DE';
        speechRecog.continuous = true;
        speechRecog.interimResults = true;
        speechRecog.onresult = (ev) => {
          let txt = '';
          for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript + ' ';
          interimText = txt.trim();
          if (interimText) {
            cefrState.subtitle = `Eshitilyapti: "${interimText}"`;
            updateFaceVisuals();
          }
        };
        speechRecog.start();
      } catch (_) {}
    }

    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });

      const ctx = getAudioContext();
      if (ctx) {
        try {
          const srcNode = ctx.createMediaStreamSource(micStream);
          const micAnalyser = ctx.createAnalyser();
          micAnalyser.fftSize = 64;
          srcNode.connect(micAnalyser);
          const buf = new Uint8Array(micAnalyser.frequencyBinCount);
          micMeterTimer = setInterval(() => {
            micAnalyser.getByteFrequencyData(buf);
            const avg = buf.reduce((a, b) => a + b, 0) / Math.max(1, buf.length);
            cefrState.micLevel = Math.min(1, avg / 60);
          }, 80);
        } catch (_) {}
      }

      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
      mediaRecorder = mime ? new MediaRecorder(micStream, { mimeType: mime }) : new MediaRecorder(micStream);
      recChunks = [];
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
      };
      mediaRecorder.onstop = () => handleRecordedAudioBlob();
      mediaRecorder.start(250);
    } catch (err) {
      cefrState.isRecording = false;
      cefrState.status = 'idle';
      cefrState.subtitle = 'Mikrofonga ruxsat berilmadi. Pastdagi maydonga savolingizni yozishingiz mumkin.';
      updateFaceVisuals();
    }
  }

  function stopMicCapture() {
    cefrState.isRecording = false;
    if (micMeterTimer) {
      clearInterval(micMeterTimer);
      micMeterTimer = null;
    }
    if (speechRecog) {
      try { speechRecog.stop(); } catch (_) {}
      speechRecog = null;
    }
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try { mediaRecorder.stop(); } catch (_) {}
    }
    if (micStream) {
      try { micStream.getTracks().forEach((tr) => tr.stop()); } catch (_) {}
      micStream = null;
    }
    updateFaceVisuals();
  }

  async function handleRecordedAudioBlob() {
    const blob = new Blob(recChunks, { type: (mediaRecorder && mediaRecorder.mimeType) || 'audio/webm' });
    recChunks = [];
    if (blob.size < 600) {
      if (interimText) {
        await requestAiLessonOrReply('ask_or_answer', interimText);
        return;
      }
      cefrState.status = 'idle';
      cefrState.subtitle = 'Eshitilmadi! Mikrofonga yaqinroq aniq gapiring.';
      updateFaceVisuals();
      playTextAudio('Eshitilmadi! Mikrofonga yaqinroq aniqroq gapiring.', { germanOnly: false });
      return;
    }

    cefrState.status = 'thinking';
    cefrState.subtitle = 'Ovozingiz aniqlanmoqda...';
    updateFaceVisuals();

    try {
      const res = await fetch('/api/ai/deutsch-transcribe?lang=auto', {
        method: 'POST',
        headers: { 'Content-Type': blob.type || 'audio/webm' },
        body: blob
      });
      const data = await res.json();
      const transcript = String((data && data.text) || interimText || '').trim();
      if (!transcript) {
        cefrState.status = 'idle';
        cefrState.subtitle = 'Eshitilmadi! Savolingizni qayta ayting yoki yozing.';
        updateFaceVisuals();
        playTextAudio('Eshitilmadi! Iltimos, qaytadan aniqroq ayting.', { germanOnly: false });
        return;
      }
      await requestAiLessonOrReply('ask_or_answer', transcript);
    } catch (err) {
      if (interimText) {
        await requestAiLessonOrReply('ask_or_answer', interimText);
      } else {
        cefrState.status = 'idle';
        cefrState.subtitle = 'Ovozni tanishda xato: ' + err.message;
        updateFaceVisuals();
      }
    }
  }

  // ===== REAL-TIME GEMINI LIVE TOPIC CALL =====
  async function toggleGeminiLiveCall() {
    unlockAudio();
    if (cefrState.isLiveConnected || cefrState.isLiveConnecting) {
      disconnectGeminiLive();
      return;
    }
    stopAudioPlayback();
    cefrState.isLiveConnecting = true;
    cefrState.status = 'thinking';
    cefrState.subtitle = 'CEFRbek Jonli Aloqaga ulanmoqda...';
    updateFaceVisuals();

    try {
      const t = cefrState.topic || {};
      const res = await fetch('/api/ai/gemini-live-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetLang: 'de',
          uiLang: 'uz',
          level: cefrState.level,
          mode: 'cefrbek_topic',
          persona: cefrState.persona,
          partName: t.title || 'Deutsch',
          voiceName: cefrState.voice === 'Sardor' ? 'Charon' : 'Zephyr',
          scenario: {
            title: t.title || 'Deutsch',
            situationDe: (t.saidovRef && t.saidovRef.summary) || t.titleUz || '',
            points: ((t.boardData && t.boardData.ruleSections) || []).map((r) => `${r.title}: ${r.formula || r.explanation}`).slice(0, 4)
          }
        })
      });
      const cfg = await res.json();
      if (!cfg.available || !cfg.wsUrl) {
        throw new Error(cfg.reason || 'Jonli Aloqa mavjud emas');
      }

      liveStream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });

      const models = Array.isArray(cfg.fallbackModels) && cfg.fallbackModels.length ? cfg.fallbackModels : [cfg.model];
      let connected = false;
      for (const m of models) {
        try {
          await openLiveWsSession(cfg, m);
          connected = true;
          break;
        } catch (_) {}
      }
      if (!connected) throw new Error('Gemini Live serverga ulanib bo‘lmadi');

      cefrState.isLiveConnecting = false;
      cefrState.isLiveConnected = true;
      cefrState.status = 'live';
      cefrState.subtitle = '📞 Jonli aloqa ulandi! O‘zbekcha yoki nemischa gapiring...';
      updateFaceVisuals();
      startLiveMicStreaming();
    } catch (err) {
      cefrState.isLiveConnecting = false;
      cefrState.isLiveConnected = false;
      cefrState.status = 'idle';
      cefrState.subtitle = `Jonli aloqa ochilmadi (${err.message}). «🎙️ Gapiring» tugmasi orqali gaplashing!`;
      updateFaceVisuals();
    }
  }

  function openLiveWsSession(cfg, modelName) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(cfg.wsUrl);
      let setupDone = false;
      const timer = setTimeout(() => {
        if (!setupDone) {
          try { ws.close(); } catch (_) {}
          reject(new Error('Live setup timeout'));
        }
      }, 6500);

      ws.onopen = () => {
        ws.send(JSON.stringify({
          setup: {
            model: modelName,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voiceName || 'Charon' } } }
            },
            systemInstruction: { parts: [{ text: cfg.systemInstruction }] },
            inputAudioTranscription: {},
            outputAudioTranscription: {}
          }
        }));
      };

      ws.onmessage = async (ev) => {
        try {
          const textData = typeof ev.data === 'string' ? ev.data : await ev.data.text();
          const msg = JSON.parse(textData);
          if (msg.setupComplete && !setupDone) {
            setupDone = true;
            clearTimeout(timer);
            liveWs = ws;
            ws.send(JSON.stringify({
              clientContent: {
                turns: [{ role: 'user', parts: [{ text: cfg.starterPrompt }] }],
                turnComplete: true
              }
            }));
            resolve();
            return;
          }
          const sc = msg.serverContent;
          if (!sc) return;
          if (sc.outputTranscription && sc.outputTranscription.text) {
            cefrState.subtitle = ((cefrState.subtitle || '').startsWith('📞') ? '' : cefrState.subtitle + ' ') + sc.outputTranscription.text;
            updateFaceVisuals();
          }
          if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
            for (const pt of sc.modelTurn.parts) {
              if (pt.inlineData && pt.inlineData.data) {
                playLivePcmChunk(pt.inlineData.data);
              }
            }
          }
          if (sc.turnComplete) {
            cefrState.status = 'live';
            updateFaceVisuals();
          }
        } catch (_) {}
      };

      ws.onerror = () => {
        clearTimeout(timer);
        if (!setupDone) reject(new Error('WS error'));
      };
      ws.onclose = () => {
        clearTimeout(timer);
        if (setupDone && liveWs === ws) disconnectGeminiLive();
        else if (!setupDone) reject(new Error('WS closed before setup'));
      };
    });
  }

  function startLiveMicStreaming() {
    if (!liveStream || !liveWs) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    liveCaptureCtx = new Ctx({ sampleRate: 16000 });
    const src = liveCaptureCtx.createMediaStreamSource(liveStream);
    const proc = liveCaptureCtx.createScriptProcessor(2048, 1, 1);
    proc.onaudioprocess = (ev) => {
      if (!liveWs || liveWs.readyState !== 1) return;
      const input = ev.inputBuffer.getChannelData(0);
      const pcm = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      }
      const bytes = new Uint8Array(pcm.buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      liveWs.send(JSON.stringify({
        realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: btoa(bin) } }
      }));
    };
    src.connect(proc);
    proc.connect(liveCaptureCtx.destination);
  }

  function playLivePcmChunk(b64) {
    try {
      const bin = atob(b64);
      const len = bin.length / 2;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!livePlayCtx) livePlayCtx = new Ctx({ sampleRate: 24000 });
      if (livePlayCtx.state === 'suspended') livePlayCtx.resume().catch(() => {});
      const buf = livePlayCtx.createBuffer(1, len, 24000);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        let v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
        if (v >= 0x8000) v -= 0x10000;
        ch[i] = v / 32768;
      }
      const src = livePlayCtx.createBufferSource();
      src.buffer = buf;
      src.connect(livePlayCtx.destination);
      const now = livePlayCtx.currentTime;
      const startAt = Math.max(now, liveNextPlayAt);
      liveNextPlayAt = startAt + buf.duration;
      cefrState.status = 'speaking';
      updateFaceVisuals();
      src.start(startAt);
    } catch (_) {}
  }

  function disconnectGeminiLive() {
    cefrState.isLiveConnecting = false;
    cefrState.isLiveConnected = false;
    if (liveWs) {
      try { liveWs.close(); } catch (_) {}
      liveWs = null;
    }
    if (liveCaptureCtx) {
      try { liveCaptureCtx.close(); } catch (_) {}
      liveCaptureCtx = null;
    }
    if (liveStream) {
      try { liveStream.getTracks().forEach((tr) => tr.stop()); } catch (_) {}
      liveStream = null;
    }
    liveNextPlayAt = 0;
    cefrState.status = 'idle';
    updateFaceVisuals();
  }

  // ===== MOUNT STUDIO SHELL =====
  function renderStudioShell() {
    if (!hostContainer) return;
    const t = cefrState.topic || {};
    const lvl = cefrState.level;
    const sec = (t.saidovRef && t.saidovRef.section) || lvl;

    hostContainer.innerHTML = `
      <div class="cefr-studio-shell">
        <!-- 1. TOP PERSONA & VOICE SETTINGS BAR -->
        <div class="cefr-top-bar">
          <div class="cefr-brand-cluster">
            <span class="cefr-studio-pill">• USTOZ CEFRbek • AI DOSKA</span>
            <span class="cefr-topic-tag">🇩🇪 ${esc(lvl)} · ${esc(sec)}</span>
          </div>

          <div class="cefr-controls-cluster">
            <div class="cefr-seg-switch" role="group" aria-label="Ustoz uslubi">
              <button type="button" class="cefr-seg-btn ${cefrState.persona === 'ustoz' ? 'active' : ''}" onclick="CefrbekDeutschStudio.setPersona('ustoz')">🤖 Ustoz</button>
              <button type="button" class="cefr-seg-btn strict ${cefrState.persona === 'qattiqqol' ? 'active' : ''}" onclick="CefrbekDeutschStudio.setPersona('qattiqqol')">😡 Qattiqqo‘l</button>
            </div>

            <button type="button" class="cefr-ctrl-chip" onclick="CefrbekDeutschStudio.toggleVoice()" title="Ovozni almashtirish">${cefrState.voice === 'Sardor' ? '👨‍🏫 Sardor' : '👩‍🏫 Madina'}</button>
            <button type="button" class="cefr-ctrl-chip" onclick="CefrbekDeutschStudio.cycleSpeed()" title="Gapirish tezligi">⚡ ${cefrState.speed}x</button>
            <button type="button" class="cefr-ctrl-chip" onclick="CefrbekDeutschStudio.toggleBoardTheme()" title="Doska rangi">${cefrState.boardDark ? '📓 Oq doska' : '🖤 Qora doska'}</button>
            <button type="button" class="cefr-ctrl-chip ${cefrState.isMuted ? 'is-muted' : ''}" onclick="CefrbekDeutschStudio.toggleMute()" title="Ovozni yoqish/o'chirish">${cefrState.isMuted ? '🔇' : '🔊'}</button>
          </div>
        </div>

        <!-- 2. EXPRESSIVE CEFRBEK ANIMATED FACE + ACTION STAGE (VIDEOS 1–3) -->
        <div id="cefrFaceStage" class="cefr-face-stage">
          <div class="cefr-face-left">
            <div id="cefrAvatarWrap" class="cefr-avatar-wrap">
              ${renderMascotSvg(cefrState.mood, cefrState.status, cefrState.persona)}
            </div>
            <div class="cefr-face-meta">
              <div class="cefr-face-title-row">
                <h2 id="cefrPersonaTitle">${cefrState.persona === 'qattiqqol' ? "😡 Qattiqqo'l CEFRbek" : '🤖 Ustoz CEFRbek'}</h2>
                <span class="cefr-live-badge"><span class="cefr-live-dot"></span>JONLI AI</span>
              </div>
              <div class="cefr-wave-row">
                <div class="cefr-wave-bars">
                  <span class="cefr-wave-bar"></span><span class="cefr-wave-bar"></span><span class="cefr-wave-bar"></span>
                  <span class="cefr-wave-bar"></span><span class="cefr-wave-bar"></span><span class="cefr-wave-bar"></span>
                  <span class="cefr-wave-bar"></span>
                </div>
                <span id="cefrStatusPill" class="cefr-status-txt">Tayyor</span>
              </div>
              <div id="cefrLiveSubtitle" class="cefr-live-subtitle"></div>
            </div>
          </div>

          <div class="cefr-face-actions">
            <button type="button" id="cefrPlayToggleBtn" class="cefr-primary-btn" onclick="CefrbekDeutschStudio.togglePlayLesson()">
              <span>▶ Tushuntir</span>
            </button>
            <button type="button" class="cefr-ai-boost-btn" onclick="CefrbekDeutschStudio.runAiAction('deep_explain')">
              <span>✨ AI Chuqur Dars</span>
            </button>
            <button type="button" id="cefrLiveCallBtn" class="cefr-live-call-btn" onclick="CefrbekDeutschStudio.toggleLiveCall()">
              📞 Jonli Aloqa
            </button>
          </div>
        </div>

        <!-- 3. INTERACTIVE KATAK AI DOSKA (WRITES WHATEVER AI SAYS SYNCHRONOUSLY!) -->
        <div id="cefrDoskaPaper" class="cefr-doska-paper"></div>

        <!-- 4. QUICK ACTION PILLS + TWO-WAY VOICE/TEXT INPUT -->
        <div class="cefr-ask-dock">
          <div class="cefr-quick-pills">
            <button type="button" onclick="CefrbekDeutschStudio.runAiAction('ask_or_answer', 'Men buni oddiyroq va sekinroq tushunmoqchiman. Qisqa formula bilan tushuntir.')">❓ Oddiyroq tushuntir</button>
            <button type="button" onclick="CefrbekDeutschStudio.runAiAction('example_boost')">📝 Yana 3 ta hayotiy misol</button>
            <button type="button" onclick="CefrbekDeutschStudio.runAiAction('error_trap')">❌ Xato tuzoqlari</button>
            <button type="button" onclick="CefrbekDeutschStudio.runAiAction('quick_drill')">⚡ Meni tekshir</button>
          </div>

          <div class="cefr-input-row">
            <button type="button" id="cefrMicBtn" class="cefr-mic-btn" onclick="CefrbekDeutschStudio.toggleMic()">
              <span>🎙️ Gapiring</span>
            </button>
            <input id="cefrUserInput" type="text" class="cefr-text-input"
                   placeholder="O‘zbekcha savol yozing yoki nemischa gap tuzib tekshirtiring..."
                   onkeydown="if(event.key==='Enter') CefrbekDeutschStudio.submitInput()" />
            <button type="button" class="cefr-send-btn" onclick="CefrbekDeutschStudio.submitInput()" title="Yuborish">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            </button>
          </div>
        </div>

        <!-- 5. VIDEO 3 RECOMMENDED TOPIC WORDS & FLUENCY HELPERS -->
        <div class="cefr-helper-decks">
          <div class="cefr-deck-card">
            <div class="cefr-deck-title">🔑 MAVZU SO‘ZLARI VA ARTIKLLAR <small>(eshtish uchun bosing)</small></div>
            <div id="cefrWordsDeck" class="cefr-words-grid"></div>
          </div>
          <div class="cefr-deck-card">
            <div class="cefr-deck-title">💬 GAPLASHISH UCHUN TAYYOR FRAZALAR</div>
            <div id="cefrHelpersDeck" class="cefr-helpers-grid"></div>
          </div>
        </div>
      </div>
    `;

    renderDoskaArea();
    renderHelperDeck();
    updateFaceVisuals();
    startMouthAnimationLoop();
  }

  // ===== PUBLIC STUDIO CONTROLLER =====
  window.CefrbekDeutschStudio = {
    mount(containerEl, level, topic, autoStartAi = true) {
      this.unmount();
      hostContainer = containerEl;
      cefrState.level = level || 'A1';
      cefrState.topicId = topic ? topic.id : 1;
      cefrState.topic = topic;
      cefrState.history = [];
      cefrState.correction = null;
      cefrState.quizSelected = null;

      const localPack = buildLocalRichSegments(topic, cefrState.level, cefrState.persona);
      cefrState.headlineUz = localPack.headlineUz;
      cefrState.segments = localPack.segments;
      cefrState.miniQuiz = localPack.miniQuiz;
      cefrState.recommendedWords = localPack.recommendedWords;
      cefrState.fluencyHelpers = localPack.fluencyHelpers;
      cefrState.blocks = localPack.segments.map((s) => s.boardBlock).filter(Boolean);
      cefrState.activeSegIdx = 0;

      renderStudioShell();
      if (autoStartAi && localPack.segments.length) {
        playSyncedSegments(localPack.segments, 0);
      }
    },

    unmount() {
      stopAudioPlayback();
      stopMicCapture();
      disconnectGeminiLive();
      if (animFrameId) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
      hostContainer = null;
    },

    stopAll() {
      stopAudioPlayback();
      stopMicCapture();
      disconnectGeminiLive();
    },

    setPersona(p) {
      cefrState.persona = p === 'qattiqqol' ? 'qattiqqol' : 'ustoz';
      cefrState.mood = cefrState.persona === 'qattiqqol' ? 'strict' : 'happy';
      const localPack = buildLocalRichSegments(cefrState.topic, cefrState.level, cefrState.persona);
      cefrState.segments = localPack.segments;
      cefrState.blocks = localPack.segments.map((s) => s.boardBlock).filter(Boolean);
      renderStudioShell();
      playSyncedSegments(localPack.segments, 0);
    },

    toggleVoice() {
      cefrState.voice = cefrState.voice === 'Sardor' ? 'Madina' : 'Sardor';
      renderStudioShell();
      if (cefrState.segments.length) {
        playSyncedSegments(cefrState.segments, Math.max(0, cefrState.activeSegIdx));
      }
    },

    cycleSpeed() {
      const order = ['1.0', '1.15', '0.9'];
      cefrState.speed = order[(order.indexOf(cefrState.speed) + 1) % order.length];
      renderStudioShell();
    },

    toggleBoardTheme() {
      cefrState.boardDark = !cefrState.boardDark;
      renderStudioShell();
    },

    toggleMute() {
      cefrState.isMuted = !cefrState.isMuted;
      if (cefrState.isMuted) stopAudioPlayback();
      renderStudioShell();
    },

    togglePlayLesson() {
      unlockAudio();
      if (cefrState.isPlaying) {
        stopAudioPlayback();
      } else {
        const startAt = cefrState.activeSegIdx >= 0 ? cefrState.activeSegIdx : 0;
        playSyncedSegments(cefrState.segments, startAt);
      }
    },

    jumpToSegment(idx) {
      if (idx >= 0 && idx < cefrState.segments.length) {
        playSyncedSegments(cefrState.segments, idx);
      }
    },

    runAiAction(mode, userMessage = '') {
      unlockAudio();
      requestAiLessonOrReply(mode, userMessage);
    },

    submitInput() {
      const inp = document.getElementById('cefrUserInput');
      if (!inp) return;
      const val = inp.value.trim();
      if (!val) return;
      inp.value = '';
      unlockAudio();
      requestAiLessonOrReply('ask_or_answer', val);
    },

    toggleMic() {
      startOrStopMic();
    },

    toggleLiveCall() {
      toggleGeminiLiveCall();
    },

    speakGerman(phrase) {
      unlockAudio();
      stopAudioPlayback();
      playTextAudio(phrase, { germanOnly: true });
    },

    answerMiniQuiz(idx) {
      if (!cefrState.miniQuiz || cefrState.quizSelected !== null) return;
      cefrState.quizSelected = idx;
      const right = idx === cefrState.miniQuiz.correctIndex;
      playUiTone(right ? 'ok' : 'bad');
      cefrState.mood = right ? 'proud' : (cefrState.persona === 'qattiqqol' ? 'strict' : 'explaining');
      cefrState.subtitle = right
        ? `🎉 To‘g‘ri! ${cefrState.miniQuiz.explainUz || ''}`
        : `❌ Yo‘q, to‘g‘risi: «${cefrState.miniQuiz.options[cefrState.miniQuiz.correctIndex]}». ${cefrState.miniQuiz.explainUz || ''}`;
      renderDoskaArea();
      updateFaceVisuals();
      if (!cefrState.isMuted) {
        const answerWord = cefrState.miniQuiz.options[cefrState.miniQuiz.correctIndex];
        const msg = right
          ? `Barakalla! To'g'ri topdingiz! ${cefrState.miniQuiz.explainUz || ''}`
          : `Diqqat! To'g'ri javob: [[DE]]${answerWord}[[/DE]]. ${cefrState.miniQuiz.explainUz || ''}`;
        playTextAudio(msg, { germanOnly: false });
      }
      if (right && typeof recordServerXP === 'function') {
        try { recordServerXP(2, 'exercise', 'CEFRbek AI Doska Mini-oyin'); } catch (_) {}
      }
    }
  };

  window.__CEFRBEK_INTERNALS__ = {
    buildLocalRichSegments,
    colorizeDeHtml,
    renderSubtitleHtml,
    cefrState
  };
})();
