const express = require('express');
const router = express.Router();
const https = require('https');
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const auth = require('../middleware/auth');

const ttsCache = new Map();
const pendingTtsMap = new Map();

let cachedPythonBin = null;
function resolvePythonExecutable() {
  if (cachedPythonBin) return cachedPythonBin;
  const candidates = [];
  if (process.env.PYTHON_PATH) candidates.push(process.env.PYTHON_PATH);
  candidates.push('python', 'py', 'python3');
  if (process.platform === 'win32') {
    const localPyRoot = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python');
    for (const ver of ['Python313', 'Python312', 'Python311', 'Python310']) {
      candidates.push(path.join(localPyRoot, ver, 'python.exe'));
    }
  }
  for (const cmd of candidates) {
    if (!cmd) continue;
    if (cmd.includes(path.sep) && !fs.existsSync(cmd)) continue;
    try {
      const checkArgs = cmd === 'py' ? ['-3', '-c', 'import sys; print(sys.executable)'] : ['-c', 'import sys; print(sys.executable)'];
      const probe = spawnSync(cmd, checkArgs, { encoding: 'utf8', timeout: 3000 });
      if (probe.status === 0 && probe.stdout && !probe.stdout.includes('WindowsApps')) {
        cachedPythonBin = cmd;
        console.log(`[Python Runtime] Topildi: ${cmd} -> ${probe.stdout.trim()}`);
        return cachedPythonBin;
      }
    } catch (_) {}
  }
  cachedPythonBin = 'python';
  return cachedPythonBin;
}

function getDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

// Mongo bo'lmasa ham per-user kunlik limit (xotirada)
const memoryAIUsage = new Map();

function bumpMemoryUsage(userId, kind) {
  const dateKey = getDateKey();
  const key = String(userId || 'anon');
  let row = memoryAIUsage.get(key);
  if (!row || row.dateKey !== dateKey) {
    row = { dateKey, chatCount: 0, quizCount: 0, ttsCount: 0, sttCount: 0, tokenCount: 0 };
  }
  const field =
    kind === 'quiz' ? 'quizCount' :
    kind === 'tts' ? 'ttsCount' :
    kind === 'stt' ? 'sttCount' :
    kind === 'token' ? 'tokenCount' :
    'chatCount';
  const limits = { chatCount: 40, quizCount: 10, ttsCount: 40, sttCount: 30, tokenCount: 10 };
  if (row[field] >= limits[field]) {
    throw new Error(`Kunlik AI limiti tugadi (${field}: ${limits[field]}). Keyinroq urinib ko'ring.`);
  }
  row[field] += 1;
  memoryAIUsage.set(key, row);
}

async function consumeAIUsage(userId, kind = 'chat') {
  const uid = userId || 'anon';
  const usageKind = ['quiz', 'tts', 'stt', 'token', 'chat'].includes(kind) ? kind : 'chat';
  // Har doim memory limit — DB yo'q bo'lsa ham
  bumpMemoryUsage(uid, usageKind);

  if (require('mongoose').connection.readyState !== 1) return;
  try {
    const user = await require('../models/User').findById(uid);
    if (!user) return;
    const activePlan = user.subscription?.expiresAt && user.subscription.expiresAt > new Date() ? user.subscription.plan : 'FREE';
    const dateKey = getDateKey();
    if (user.aiUsage?.dateKey !== dateKey) {
      user.aiUsage = { dateKey, chatCount: 0, quizCount: 0 };
    }
    const field = usageKind === 'quiz' ? 'quizCount' : 'chatCount';
    const limit = usageKind === 'quiz' ? 20 : 100;
    if (activePlan === 'FREE' && (usageKind === 'quiz' || usageKind === 'chat') && user.aiUsage[field] >= limit) {
      throw new Error(`Bepul reja limiti tugadi: kuniga ${limit} ta ${usageKind === 'quiz' ? 'AI Quiz' : 'AI Chat'}.`);
    }
    if (usageKind === 'quiz' || usageKind === 'chat') {
      user.aiUsage[field] += 1;
      await user.save({ validateBeforeSave: false });
    }
  } catch (e) {
    if (e.message && (e.message.includes('Bepul reja limiti') || e.message.includes('Kunlik AI limiti'))) throw e;
  }
}

// Reusable HTTPS agent for keep-alive connections (avoid TCP handshake per request)
const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 10, timeout: 10000 });

let groqAuthFailedAt = 0;

function getConfiguredApiSummary() {
  return {
    gemini: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    groq: Boolean((process.env.GROQ_API_KEY || '').trim()) && !(groqAuthFailedAt && Date.now() - groqAuthFailedAt < 600000),
    openrouter: Boolean((process.env.OPENROUTER_API_KEY || '').trim()),
    openai: Boolean((process.env.OPENAI_API_KEY || '').trim())
  };
}

async function callOpenAICompatible(hostname, pathName, apiKey, model, extraHeaders, messages, maxTokens, temperature, jsonMode) {
  return await new Promise((resolve, reject) => {
    const payload = { model, messages, max_tokens: maxTokens, temperature, stream: false };
    if (jsonMode) payload.response_format = { type: 'json_object' };
    const requestBody = JSON.stringify(payload);
    const req = https.request({
      hostname,
      path: pathName,
      method: 'POST',
      agent: keepAliveAgent,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'Content-Length': Buffer.byteLength(requestBody),
        ...(extraHeaders || {})
      }
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const p = JSON.parse(data);
          if (res.statusCode < 200 || res.statusCode >= 300 || p.error) {
            return reject(new Error(p.error?.message || `HTTP ${res.statusCode}`));
          }
          const content = p.choices?.[0]?.message?.content;
          if (!content) return reject(new Error('AI bo\'sh javob qaytardi'));
          resolve(content);
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(15000, () => req.destroy(new Error('OpenAI-compatible javobi kechikdi')));
    req.on('error', reject);
    req.write(requestBody);
    req.end();
  });
}

async function callGroq(messages, maxTokens = 1400, temperature = 0.4, preferredModel = null, jsonMode = false, reasoningEffort = 'medium', schemaCheck = 'whiteboard') {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  const groqAuthCool = !apiKey || (groqAuthFailedAt && Date.now() - groqAuthFailedAt < 600000);
  const candidateModels = preferredModel
    ? [...new Set([preferredModel, 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'llama-3.1-8b-instant'])]
    : ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'llama-3.1-8b-instant'];

  let lastError = null;
  if (!groqAuthCool) {
    for (const model of candidateModels) {
      try {
        const result = await new Promise((resolve, reject) => {
          const payload = { model, messages, max_tokens: maxTokens, temperature, stream: false };
          if (jsonMode) payload.response_format = { type: 'json_object' };
          if (model.includes('gpt-oss')) payload.reasoning_effort = reasoningEffort;
          const requestBody = JSON.stringify(payload);
          const options = {
            hostname: 'api.groq.com',
            path: '/openai/v1/chat/completions',
            method: 'POST',
            agent: keepAliveAgent,
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey}`,
              'Content-Length': Buffer.byteLength(requestBody)
            }
          };
          const req = https.request(options, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
              try {
                const p = JSON.parse(data);
                if (res.statusCode === 401 || /invalid api key/i.test(p.error?.message || '')) {
                  groqAuthFailedAt = Date.now();
                  const e = new Error(p.error?.message || 'Groq Invalid API Key');
                  e.isAuthError = true;
                  return reject(e);
                }
                if (res.statusCode < 200 || res.statusCode >= 300) {
                  return reject(new Error(p.error?.message || `Groq HTTP ${res.statusCode}`));
                }
                if (p.error) return reject(new Error(p.error.message));
                const content = p.choices?.[0]?.message?.content;
                if (!content) return reject(new Error('AI bo\'sh javob qaytardi'));
                if (jsonMode) {
                  const jsonText = content.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
                  const s = jsonText.indexOf('{');
                  const e = jsonText.lastIndexOf('}') + 1;
                  if (s === -1 || e <= s) return reject(new Error('AI yaroqli JSON qaytardi emas'));
                  const parsed = JSON.parse(jsonText.slice(s, e));
                  if (schemaCheck === 'whiteboard') {
                    if (!Array.isArray(parsed.steps) || parsed.steps.length < 3) {
                      return reject(new Error('AI yetarli qadam qaytarmadi'));
                    }
                    const badPlaceholder = parsed.steps.some(st => {
                      const sp = String(st.speech || '').trim().toLowerCase();
                      return !sp || sp.length < 20 || /^o'zbek tilida/.test(sp) || sp === 'davomi' || sp === 'qisqa izoh';
                    });
                    if (badPlaceholder) {
                      return reject(new Error('AI shablon matn qaytardi'));
                    }
                  }
                }
                resolve(content);
              } catch(e) { reject(e); }
            });
          });
          req.setTimeout(15000, () => req.destroy(new Error('AI server javobi kechikdi')));
          req.on('error', reject);
          req.write(requestBody);
          req.end();
        });
        return result;
      } catch (err) {
        lastError = err;
        console.warn(`[AI Groq] Model '${model}' xato: ${err.message}. Keyingisiga...`);
        if (err.isAuthError) break;
      }
    }
  }
  if (process.env.GEMINI_API_KEY) {
    try {
      return await callGeminiRest(messages, maxTokens, temperature, jsonMode, schemaCheck);
    } catch (gemErr) {
      console.warn('[AI Gemini Fallback Error]', gemErr.message);
      lastError = gemErr;
    }
  }
  const openRouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  if (openRouterKey) {
    try {
      return await callOpenAICompatible(
        'openrouter.ai',
        '/api/v1/chat/completions',
        openRouterKey,
        process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash',
        { 'HTTP-Referer': 'https://edubot-yangi.vercel.app', 'X-Title': 'EduBot AI' },
        messages,
        maxTokens,
        temperature,
        jsonMode
      );
    } catch (orErr) {
      console.warn('[AI OpenRouter Fallback Error]', orErr.message);
      lastError = orErr;
    }
  }
  const openAiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (openAiKey) {
    try {
      return await callOpenAICompatible(
        'api.openai.com',
        '/v1/chat/completions',
        openAiKey,
        process.env.OPENAI_MODEL || 'gpt-4o-mini',
        {},
        messages,
        maxTokens,
        temperature,
        jsonMode
      );
    } catch (oaErr) {
      console.warn('[AI OpenAI Fallback Error]', oaErr.message);
      lastError = oaErr;
    }
  }
  throw lastError || new Error('Barcha AI modellari band');
}

async function callGeminiRest(messages, maxTokens = 1400, temperature = 0.4, jsonMode = false, schemaCheck = 'whiteboard') {
  const gemKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!gemKey) throw new Error('GEMINI_API_KEY mavjud emas');

  const sysParts = [];
  const contents = [];
  for (const m of (messages || [])) {
    if (!m || !m.content) continue;
    if (m.role === 'system') sysParts.push(String(m.content));
    else contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content) }] });
  }
  if (!contents.length) contents.push({ role: 'user', parts: [{ text: 'Hallo!' }] });

  const gemModels = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-flash-latest'];
  let lastErr = null;
  for (const gModel of gemModels) {
    try {
      const bodyObj = {
        contents,
        generationConfig: { maxOutputTokens: maxTokens, temperature }
      };
      if (sysParts.length) bodyObj.systemInstruction = { parts: [{ text: sysParts.join('\n\n') }] };
      if (jsonMode) bodyObj.generationConfig.responseMimeType = 'application/json';

      const bodyStr = JSON.stringify(bodyObj);
      const txt = await new Promise((resolve, reject) => {
        const gReq = https.request({
          hostname: 'generativelanguage.googleapis.com',
          path: `/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(gemKey)}`,
          method: 'POST',
          agent: keepAliveAgent,
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
        }, (gRes) => {
          let data = '';
          gRes.on('data', c => data += c);
          gRes.on('end', () => {
            try {
              const p = JSON.parse(data);
              if (gRes.statusCode < 200 || gRes.statusCode >= 300) {
                return reject(new Error(p.error?.message || `Gemini HTTP ${gRes.statusCode}`));
              }
              const out = p.candidates?.[0]?.content?.parts?.map(pt => pt.text || '').join('') || '';
              if (!out) return reject(new Error('Gemini bo\'sh javob qaytardi'));
              if (jsonMode) {
                const s = out.indexOf('{'), e = out.lastIndexOf('}') + 1;
                if (s === -1 || e <= s) return reject(new Error('Gemini yaroqli JSON qaytarmadi'));
                const parsed = JSON.parse(out.slice(s, e));
                if (schemaCheck === 'whiteboard' && (!Array.isArray(parsed.steps) || parsed.steps.length < 3)) {
                  return reject(new Error('Gemini yetarli qadam qaytarmadi'));
                }
              }
              resolve(out);
            } catch (e) { reject(e); }
          });
        });
        gReq.setTimeout(20000, () => gReq.destroy(new Error('Gemini javobi kechikdi')));
        gReq.on('error', reject);
        gReq.write(bodyStr);
        gReq.end();
      });
      return txt;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Gemini modellari band');
}

function sanitizeAiResponse(text) {
  if (!text) return '';
  return String(text)
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/\*/g, '')
    .replace(/__(.*?)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .trim();
}

router.post('/chat', auth, async (req, res) => {
  try {
    await consumeAIUsage(req.user._id, 'chat');
    const { message, history = [] } = req.body;
    if (!message) return res.status(400).json({ message: 'Xabar kiriting' });
    const targetLang = req.body.targetLang === 'en' ? 'en' : 'de';
    const level = ['A1', 'A2', 'B1', 'B2'].includes(String(req.body.level).toUpperCase())
      ? String(req.body.level).toUpperCase()
      : 'B2';
    const exam = targetLang === 'en' ? 'IELTS' : 'telc Deutsch';
    const languageName = targetLang === 'en' ? 'ingliz' : 'nemis';
    const sys = `Sen EduBot'ning C1 darajadagi pedagogik mahoratga ega ${languageName} tili AI ustozisan. O'quvchi: ${req.user.name || "O'quvchi"}.
Maqsad: o'quvchini A1 dan B2 gacha o'rgatish va ${exam} sertifikat imtihoniga tayyorlash. O'quvchining hozirgi CEFR darajasi: ${level}.
Faqat nemis yoki ingliz tili ta'limiga xizmat qil. Boshqa fan, matematika yoki mavzuga oid so'rov bo'lsa, muloyimlik bilan bu platforma faqat nemis va ingliz tiliga ixtisoslashganini aytib, til mavzusiga qaytar.
QOIDALAR:
1. Asosan o'zbek tilida aniq, bosqichma-bosqich tushuntir; til o'rgatishda to'g'ri nemischa/inglizcha namunalar, tarjima, talaffuz eslatmasi va tabiiy qo'llanishni ko'rsat.
2. Savolni ${level} darajasiga moslashtir. Imtihon ko'nikmasi so'ralsa, ${exam} speaking, writing, reading yoki listening namuna topshirig'i, baholash mezoni va xatolar tahlilini ber.
3. Xatoni to'g'ri shakl, qisqa sabab va boshqa misol bilan tuzat. Qoida yoki baholash mezonini o'ylab topma; noaniq bo'lsa, ochiq ayt.
4. Javobni o'qishga qulay, emojini me'yorida va markdown yulduzchalarisiz yoz. Rasmiy imtihon bali yoki sertifikat tasdiqlayotgandek ko'rsatma.`;
    const safeHistory = Array.isArray(history)
      ? history.filter(item => item && ['user', 'assistant'].includes(item.role) && typeof item.content === 'string').slice(-10)
      : [];
    const msgs = [{ role: 'system', content: sys }, ...safeHistory, { role: 'user', content: message }];
    const rawReply = await callGroq(msgs, 900, 0.4, 'openai/gpt-oss-120b');
    const reply = sanitizeAiResponse(rawReply);
    res.json({ reply });
  } catch(err) { res.status(500).json({ message: 'AI xato: ' + err.message }); }
});

// ===== REAL INTERACTIVE GERMAN VOICE CHAT & TELC (A1–B2) SPRECHEN EXAMINER =====
router.post('/deutsch-sprechen', auth, async (req, res) => {
  try {
    await consumeAIUsage(req.user._id || req.user.id, 'chat');
    const {
      targetLang = 'de',
      uiLang = 'uz',
      level = 'A1',
      mode = 'telc',
      partName = '',
      scenario = {},
      voiceName = 'Katja',
      history = [],
      userMessage = '',
      action = 'reply'
    } = req.body || {};

    const isEn = String(targetLang).toLowerCase() === 'en';
    const langCode = isEn ? 'en' : 'de';
    const feedbackLang = ['uz', 'en', 'de'].includes(String(uiLang).toLowerCase())
      ? String(uiLang).toLowerCase()
      : 'uz';
    const feedbackLangLabel = feedbackLang === 'en'
      ? 'clear, friendly English'
      : feedbackLang === 'de'
      ? 'klarem, einfachem Deutsch'
      : "o'zbek tilida (sodda va tushunarli)";

    const lvl = ['A1', 'A2', 'B1', 'B2'].includes(String(level).toUpperCase())
      ? String(level).toUpperCase()
      : 'A1';

    const levelRulesDe = {
      A1: `DARAJA A1 (JUDA OSON VA SODDA — BOSHLANG'ICH): O'quvchi hali endi boshlayapti! "replyDe" FAQAT 1–2 ta QISQA, JUDA OSON gap bo'lsin (4–7 ta oddiy so'z, bitta oddiy savol!). Misol: «Gut! Wie alt bist du?», «Super! Wo wohnst du?», «Schön! Lernst du oder arbeitest du?», «Was ist dein Hobby?», «Was isst du gern?». HECH QACHON «beruflich», «spannend», «willkommen zur Prüfung», «studieren Sie» kabi uzun/qiyin B1/B2 so'zlarni ISHLATMA!`,
      A2: `DARAJA A2 (Start Deutsch 2): Kundalik sodda va bog'langan gaplar ishlat (Perfekt o'tgan zamon, «weil / denn / aber / oder», modal fe'llar, «lieber»). Hamkordek tabiiy savol berib suhbatni davom ettir!`,
      B1: `DARAJA B1 (Zertifikat Deutsch): Tabiiy B1 suhbat tili («weil, obwohl, dass, wenn», takliflar «Ich schlage vor... / Was hältst du davon...», tajriba va fikr). O'quvchini fikr bildirishga va murosa topishga unda!`,
      B2: `DARAJA B2 (telc Deutsch B2): Yuqori, tabiiy va diplomatik nemis tili (Konjunktiv II «würde / hätte / wäre / könnte», «einerseits ... andererseits», «meines Erachtens», Passiv). Chuqur qo'shimcha savol va qarama-qarshi argument ber!`
    };

    const levelRulesEn = {
      A1: `LEVEL A1 (SUPER EASY & FRIENDLY — BEGINNER): Keep "replyDe" (your English reply) VERY short and simple — 1–2 short everyday sentences (4–8 simple words + ONE easy question!). Examples: "Nice! How old are you?", "Great! Where do you live?", "Cool! What is your hobby?", "Do you like tea or coffee?". NEVER use complex IELTS/B2 vocabulary like "fascinating", "elaborate", or long clauses!`,
      A2: `LEVEL A2 (Elementary Everyday English): Warm natural everyday English using Past Simple, Present Continuous, "going to", "because / but / so". Ask friendly follow-up questions about daily routine, travel, food, or work.`,
      B1: `LEVEL B1 (Intermediate / IELTS Part 1–2 Foundation): Natural spoken English with Present Perfect, opinions ("In my opinion...", "I'd say that..."), agreeing/suggesting compromises, and real-life stories.`,
      B2: `LEVEL B2 (Upper-Intermediate / IELTS Part 2–3 & Job Interview): Authentic, nuanced native-like English ("To be honest...", "On the one hand...", "I'd argue that...", conditionals & idiomatic phrasal verbs). Ask insightful IELTS-style follow-up questions!`
    };

    const points = Array.isArray(scenario.points) ? scenario.points : [];
    const pointsText = points.length
      ? points.map((p, idx) => `${idx}: ${p}`).join('\n')
      : (isEn ? 'Free natural conversation on the topic' : 'Freies Gespräch im gewählten Thema');
    const topicCoachRules = mode === 'topic_dialog' && !isEn
      ? `GRAMMATIK-MENTOR-MODUS:
1. Nutze die ausgewählten Grammatikregeln und Beispiele aus den GUIDING POINTS als Grundlage. Stelle eine kurze Frage, die genau diese Regel üben lässt; wechsle nicht zu einem allgemeinen Smalltalk-Thema.
2. Bewerte die letzte Antwort passend zur Regel. Wenn sie falsch ist, nenne in "correction.correctedDe" den richtigen deutschen Satz und erkläre in "correction.explanationUz" kurz auf Usbekisch, warum. Wenn sie richtig ist, lobe knapp und gib einen konkreten Lerntipp in "correction.ruleTipUz".
3. "replyDe" bleibt natürlich, kurz und dem Niveau ${lvl} angepasst. Beende die Antwort mit einer einfachen Frage oder einer freundlichen Bitte, den korrigierten Satz zu wiederholen.
4. Erfinde keine Grammatikregeln und widersprich nicht den vorgegebenen Beispielen. "replyUz" enthält die usbekische Übersetzung von "replyDe".`
      : '';

    const personaName = isEn
      ? (voiceName === 'Brian' || voiceName === 'Conrad' ? 'Brian' : 'Emma')
      : (voiceName === 'Conrad' || voiceName === 'Brian' ? 'Herr Conrad' : 'Frau Katja');
    const partnerRole = scenario.partnerRole || (
      isEn
        ? (lvl === 'B2' ? 'IELTS & English Speaking Coach' : 'Friendly English Speaking Partner')
        : (lvl === 'A1' || lvl === 'A2' ? 'telc Prüfer/in' : 'telc Prüfungspartner/in')
    );
    const situationText = scenario.situationEn || scenario.situationDe || scenario.situation || (
      isEn ? 'Lead a warm, natural real-life English conversation.' : 'Führen Sie ein natürliches deutsches Gespräch.'
    );
    const isEval = action === 'evaluate' || userMessage === '__EVALUATE__';
    const isStart = action === 'start' || userMessage === '__START__';

    const targetLangUpper = isEn ? 'ENGLISH' : 'DEUTSCH';
    const spellingExample = isEn
      ? `(e.g. "helo"→"Hello", "im"→"I'm", "usbekstan"→"Uzbekistan", "frend"→"friend")`
      : `(masalan «halo»→«Hallo», «usbekstan»→«Usbekistan», «heisse»→«heiße»)`;

    const safeHistory = Array.isArray(history)
      ? history
          .filter(m => m && (m.role === 'user' || m.role === 'assistant') && m.text)
          .slice(-10)
          .map(m => ({ role: m.role, content: String(m.text) }))
      : [];

    let turnPrompt = String(userMessage || '').trim();
    if (isStart) {
      turnPrompt = isEn
        ? `Please start the natural English conversation for "${scenario.title || mode}" at level ${lvl} now. Greet the learner warmly like a real human partner and ask the first clear, level-appropriate question.`
        : `Bitte beginnen Sie jetzt das Gespräch für "${scenario.title || mode}" auf Niveau ${lvl}. Begrüßen Sie den Teilnehmer freundlich und stellen Sie die erste klare Frage.`;
    } else if (isEval) {
      turnPrompt = isEn
        ? `Please close the speaking session warmly in English ("replyDe": Thank you, that was a great conversation!) and provide a fair, detailed ${lvl} / IELTS-style final evaluation in "telcScore" based on all the learner's answers.`
        : `Bitte beenden Sie das Prüfungsgespräch jetzt höflich auf Deutsch ("replyDe": Danke, das war das Gespräch!) und geben Sie in "telcScore" eine strenge, faire und ausführliche offizielle telc ${lvl} Abschlussbewertung basierend auf allen bisherigen Antworten des Teilnehmers.`;
    }

    const lastAiQuestion = [...safeHistory].reverse().find(m => m.role === 'assistant')?.content || '';
    const turnWords = !isStart && !isEval
      ? turnPrompt.split(/\s+/).filter(w => /[a-zA-ZäöüßÄÖÜ0-9]/.test(w))
      : [];
    const isTooShortA1 = !isStart && !isEval && lvl === 'A1' && mode !== 'grammar_only' && turnWords.length > 0 && turnWords.length < 3;

    const sysPrompt = `You are ${personaName} (${partnerRole}) in a REAL, warm, natural human spoken conversation & speaking test (${targetLangUpper}, level ${lvl} — ${partName || mode}).
SCENARIO: "${scenario.title || (isEn ? 'Free Conversation' : 'Freies Gespräch')}"
TASK: ${situationText}
GUIDING POINTS (Indices):
${pointsText}

${isEn ? levelRulesEn[lvl] : levelRulesDe[lvl]}
${topicCoachRules}

STRICT HUMAN-CONVERSATION & COACHING RULES:
1. "replyDe": MUST be ONLY natural, spoken, real-life ${targetLangUpper} (no markdown, no *, no **, never robotic!). React like a real human partner first ("Oh, nice!", "Ah, I see!", or "Ach, schön!", "Super!") and then ask ONE natural question or follow-up (1–3 short sentences total).
2. "replyUz": Accurate, natural translation of "replyDe" written strictly in ${feedbackLangLabel}.
3. "normalizedUserText", "spellingFixedOnly" and "correction": Carefully check the learner's latest ${targetLangUpper} message and STRICTLY separate letter/spelling typos from real word/grammar mistakes:
   - A) If the grammar and word choices are CORRECT and ONLY letters/spelling/capitalization need fixing ${spellingExample}:
        "normalizedUserText": "<text with ONLY spelling/capitalization fixed>",
        "spellingFixedOnly": true,
        "correction": {"hasError": false, "errorType": "spelling", "correctedDe": "", "explanationUz": "<short note in ${feedbackLangLabel}>", "ruleTipUz": "<1 short spelling tip in ${feedbackLangLabel}>"}
   - B) If a WORD ITSELF, article, preposition, verb conjugation, tense, or word order is WRONG — NEVER rewrite the user bubble ("normalizedUserText": "", "spellingFixedOnly": false)! Instead set:
        "correction": {"hasError": true, "errorType": "grammar_or_word", "correctedDe": "<fully correct sentence in ${targetLangUpper}>", "explanationUz": "<in ${feedbackLangLabel}, clearly explain right here WHY this word/ending was wrong and how to say/write it correctly>", "ruleTipUz": "<1 golden rule in ${feedbackLangLabel}>"}
   - C) If the sentence is completely accurate:
        "normalizedUserText": "", "spellingFixedOnly": false,
        "correction": {"hasError": false, "errorType": "none", "correctedDe": "", "explanationUz": "<short praise in ${feedbackLangLabel}>", "ruleTipUz": "<1 helpful natural-speaking tip in ${feedbackLangLabel}>"}
4. "coveredPointIndices": Array of covered Guiding Point indices (integers from 0 to ${Math.max(0, points.length - 1)}).
5. "suggestedReplies": 2 short, ready-to-speak ${lvl} ${targetLangUpper} replies for the user's next turn (at level A1 EVERY suggested reply MUST have AT LEAST 3 words!): [{"de":"<target sentence in ${targetLangUpper}>","uz":"<translation in ${feedbackLangLabel}>"}].
6. "pronunciationCoach": Evaluate speech clarity, completeness, AND minimum sentence length at A1:
   - RULE 6A (A1 MINIMUM 3 WORDS RULE): At level A1, if the learner's latest utterance has FEWER THAN 3 WORDS (only 1 or 2 words, e.g. "lernen", "gut", "Mamur", "ich bn", "my name"), NEVER praise it as complete and NEVER move to the next question!
     Instead set:
     "pronunciationCoach": {
       "needsRetry": true,
       "tooShortA1": true,
       "expectedPhrase": "<a natural, complete AT LEAST 3-WORD sentence in ${targetLangUpper} directly answering the last question using the learner's word/idea, e.g. 'Mein Hobby ist Deutsch lernen.' or 'Ich bin Mamur.' or 'My name is Mamur.'>",
       "coachIntroUz": "<in ${feedbackLangLabel}, say they must speak at least 3 words: e.g. 'Kamida 3 ta so‘z bilan gapirishingiz kerak!'>",
       "coachOutroUz": "<in ${feedbackLangLabel}, ask them to answer the question again with >= 3 words: 'Savolga kamida 3 ta so‘z bilan javob bering!'>",
       "issueUz": "<in ${feedbackLangLabel}, note briefly that 1–2 words are too short at A1>"
     }
     AND repeat the SAME previous question politely in "replyDe" (e.g. "${lastAiQuestion ? lastAiQuestion.replace(/"/g, "'") : ''}").
   - RULE 6B (Mispronunciation / garbled / non-word / incomplete speech with >= 3 words, e.g. "ich hase mamur", "my nem Mamur", missing main verb or garbled phonetic words like "nem", "hase", "bn"):
     ALWAYS set:
     "pronunciationCoach": {
       "needsRetry": true,
       "tooShortA1": false,
       "expectedPhrase": "<the exact clean natural sentence in ${targetLangUpper} they should repeat, e.g. 'My name is Mamur.'>",
       "coachIntroUz": "<in ${feedbackLangLabel}, warmly say they didn't pronounce/complete the words clearly, e.g. 'Siz so‘zni yaxshilab aytmadingiz!'>",
       "coachOutroUz": "<in ${feedbackLangLabel}, ask them to say it again clearly, e.g. 'Qaytadan aniqroq ayting!'>",
       "issueUz": "<in ${feedbackLangLabel}, explain briefly what word/part was unclear or mispronounced>"
     }
     AND keep "replyDe" focused on kindly asking them to repeat that phrase!
   - RULE 6C (Clear, natural sentence with >= 3 words at A1 or clear at A2-B2):
     Set:
     "pronunciationCoach": {"needsRetry": false, "tooShortA1": false, "expectedPhrase": "", "coachIntroUz": "", "coachOutroUz": "", "issueUz": ""}
7. "telcScore": Speaking score criteria (0..5 integer or 0.5 step):
   - taskFulfillment (0-5)
   - fluency (0-5)
   - vocabulary (0-5)
   - grammar (0-5)
   - interaction (0-5)
   - totalPct (integer 0..100)
   - estimatedLevel ("A1" | "A2" | "B1" | "B2")
   - verdictUz (${isEval
      ? `Detailed final speaking evaluation in ${feedbackLangLabel} (4-5 sentences: strengths, top 2 mistakes, and concrete study plan!)`
      : `1 short encouraging next-step tip in ${feedbackLangLabel}`}).

Respond EXCLUSIVELY with valid JSON (no markdown code fence)!`;

    const llmTurnPrompt = isTooShortA1
      ? `${turnPrompt}\n[SYSTEM CHECK: Learner sent only ${turnWords.length} word(s) at A1 level (${lvl}). Enforce RULE 6A: needsRetry=true, tooShortA1=true, give a >=3-word example answer to "${lastAiQuestion || scenario.title || ''}" in expectedPhrase, and repeat the question in replyDe!]`
      : turnPrompt;

    const msgs = [
      { role: 'system', content: sysPrompt },
      ...safeHistory,
      { role: 'user', content: llmTurnPrompt }
    ];

    const raw = await callGroq(msgs, 1100, isEval ? 0.3 : 0.48, 'openai/gpt-oss-120b', true, 'medium', 'json_object');
    const cleanedJson = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
    const s = cleanedJson.indexOf('{');
    const e = cleanedJson.lastIndexOf('}') + 1;
    if (s === -1 || e <= s) throw new Error('AI JSON qaytarmadi');
    const parsed = JSON.parse(cleanedJson.slice(s, e));

    const clamp5 = (n) => Math.max(0, Math.min(5, Number.isFinite(Number(n)) ? Number(n) : 3.5));
    const ts = parsed.telcScore || {};
    const taskFulfillment = clamp5(ts.taskFulfillment);
    const fluency = clamp5(ts.fluency);
    const vocabulary = clamp5(ts.vocabulary);
    const grammar = clamp5(ts.grammar);
    const interaction = clamp5(ts.interaction);
    const computedPct = Math.round(((taskFulfillment + fluency + vocabulary + grammar + interaction) / 25) * 100);

    const corr = parsed.correction && typeof parsed.correction === 'object' ? parsed.correction : {};
    const pCoachRaw = parsed.pronunciationCoach && typeof parsed.pronunciationCoach === 'object' ? parsed.pronunciationCoach : {};
    const hints = Array.isArray(parsed.suggestedReplies)
      ? parsed.suggestedReplies.slice(0, 3).map(h => ({
          de: sanitizeAiResponse(h && (h.de || h.en || h.target) ? (h.de || h.en || h.target) : ''),
          uz: sanitizeAiResponse(h && h.uz ? h.uz : '')
        })).filter(h => h.de)
      : [];

    const wordCountOf = (str) => String(str || '').trim().split(/\s+/).filter(w => /[a-zA-ZäöüßÄÖÜ0-9]/.test(w)).length;
    let expectedPhraseClean = sanitizeAiResponse(pCoachRaw.expectedPhrase || corr.correctedDe || '');
    if (isTooShortA1 && wordCountOf(expectedPhraseClean) < 3) {
      const cand3 = [corr.correctedDe, ...hints.map(h => h.de)].find(s3 => wordCountOf(s3) >= 3);
      expectedPhraseClean = sanitizeAiResponse(
        cand3 || (isEn ? 'My name is Mamur.' : 'Ich lerne gern Deutsch.')
      );
    }
    const tooShortA1Flag = Boolean(isTooShortA1 || pCoachRaw.tooShortA1);
    const hasPhoneticOrMissingWord = Boolean(corr.hasError) && /(?:talaffuz|tushib qolgan|tushunarsiz|chala|garbl|mispronounc|non-?word|xato yozilgan.*tushib|noto'g'ri yozilgan.*tushib)/i.test(String(corr.explanationUz || ''));
    const needsRetry = !isStart && !isEval && (tooShortA1Flag || Boolean(pCoachRaw.needsRetry) || hasPhoneticOrMissingWord) && Boolean(expectedPhraseClean);

    const fallbackReply = isEn ? 'That sounds great! Could you tell me a bit more?' : 'Sehr gut! Erzählen Sie bitte weiter.';
    const finalReplyTarget = sanitizeAiResponse(
      tooShortA1Flag && lastAiQuestion
        ? lastAiQuestion
        : (parsed.replyDe || parsed.replyEn || fallbackReply)
    );

    res.json({
      success: true,
      targetLang: langCode,
      replyDe: finalReplyTarget,
      replyTarget: finalReplyTarget,
      replyUz: sanitizeAiResponse(parsed.replyUz || ''),
      normalizedUserText: isStart || isEval || tooShortA1Flag || Boolean(corr.hasError)
        ? ''
        : sanitizeAiResponse(parsed.normalizedUserText || ''),
      spellingFixedOnly: !isStart && !isEval && !tooShortA1Flag && !corr.hasError && Boolean(parsed.spellingFixedOnly && parsed.normalizedUserText),
      correction: isStart || isEval
        ? { hasError: false, errorType: 'none', correctedDe: '', explanationUz: '', ruleTipUz: '' }
        : {
            hasError: Boolean(corr.hasError || needsRetry),
            errorType: corr.errorType || (tooShortA1Flag ? 'too_short_a1' : (needsRetry ? 'pronunciation_retry' : (corr.hasError ? 'grammar_or_word' : 'none'))),
            correctedDe: sanitizeAiResponse(corr.correctedDe || expectedPhraseClean),
            explanationUz: sanitizeAiResponse(corr.explanationUz || pCoachRaw.issueUz || (tooShortA1Flag ? 'A1 darajada kamida 3 ta so‘z bilan to‘liq gap ayting.' : '')),
            ruleTipUz: sanitizeAiResponse(corr.ruleTipUz || '')
          },
      pronunciationCoach: needsRetry
        ? {
            needsRetry: true,
            tooShortA1: tooShortA1Flag,
            questionRepeat: sanitizeAiResponse(lastAiQuestion || finalReplyTarget),
            expectedPhrase: expectedPhraseClean,
            coachIntroUz: tooShortA1Flag
              ? "Kamida 3 ta so‘z bilan gapirishingiz kerak!"
              : (sanitizeAiResponse(pCoachRaw.coachIntroUz || '') || "Siz so‘zni yaxshilab aytmadingiz!"),
            coachOutroUz: tooShortA1Flag
              ? "Savolga kamida 3 ta so‘z bilan qaytadan javob bering!"
              : (sanitizeAiResponse(pCoachRaw.coachOutroUz || '') || "Endi qaytadan aniqroq ayting!"),
            issueUz: tooShortA1Flag
              ? "A1 darajada 1–2 ta so‘z yetarli emas (kamida 3 ta so‘z ayting)."
              : sanitizeAiResponse(pCoachRaw.issueUz || corr.explanationUz || '')
          }
        : { needsRetry: false, tooShortA1: false, questionRepeat: '', expectedPhrase: '', coachIntroUz: '', coachOutroUz: '', issueUz: '' },
      coveredPointIndices: Array.isArray(parsed.coveredPointIndices)
        ? parsed.coveredPointIndices.map(Number).filter(n => Number.isInteger(n) && n >= 0)
        : [],
      suggestedReplies: hints,
      telcScore: {
        taskFulfillment,
        fluency,
        vocabulary,
        grammar,
        interaction,
        totalPct: Number.isFinite(Number(ts.totalPct)) ? Math.max(0, Math.min(100, Math.round(Number(ts.totalPct)))) : computedPct,
        estimatedLevel: ['A1', 'A2', 'B1', 'B2'].includes(ts.estimatedLevel) ? ts.estimatedLevel : lvl,
        verdictUz: sanitizeAiResponse(ts.verdictUz || '')
      }
    });
  } catch (err) {
    console.warn('[Speaking AI Error]', err.message);
    res.status(500).json({ message: 'Speaking AI xatosi: ' + err.message });
  }
});

// ===== CEFRbek NEMIS TILI AI DOSKA + JONLI USTOZ (SYNCHRONIZED SPEECH & BOARD ENGINE) =====
router.post('/deutsch-cefrbek', async (req, res) => {
  try {
    const {
      level = 'A1',
      topic = {},
      mode = 'deep_explain',
      persona = 'ustoz',
      userMessage = '',
      history = []
    } = req.body || {};

    const lvl = ['A1', 'A2', 'B1', 'B2', 'C1'].includes(String(level).toUpperCase())
      ? String(level).toUpperCase()
      : 'A1';
    const isStrict = persona === 'qattiqqol';

    const topicTitle = String(topic.title || 'Nemis tili').trim();
    const topicTitleUz = String(topic.titleUz || topicTitle).trim();
    const section = String(topic.section || lvl).trim();
    const summary = String(topic.summary || '').trim();
    const rules = Array.isArray(topic.rules) ? topic.rules.slice(0, 4) : [];
    const tableRows = Array.isArray(topic.tableRows) ? topic.tableRows.slice(0, 6) : [];
    const vocab = Array.isArray(topic.vocabulary) ? topic.vocabulary.slice(0, 8) : [];

    const rulesCtx = rules.map((r, i) =>
      `${i + 1}) ${r.title || ''}: Formula="${r.formula || ''}". Izoh="${r.explanation || ''}". Misollar=${JSON.stringify((r.examples || []).slice(0, 3))}`
    ).join('\n');
    const tableCtx = tableRows.map((row) => Array.isArray(row) ? row.join(' | ') : '').filter(Boolean).join('\n');
    const vocabCtx = vocab.map((v) => `${v.article ? v.article + ' ' : ''}${v.word} (${v.uz})`).join(', ');

    const safeHistory = Array.isArray(history)
      ? history.filter(m => m && (m.role === 'user' || m.role === 'assistant') && m.text)
          .slice(-8)
          .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.text) }))
      : [];

    const personaRules = isStrict
      ? `PERSONA: "😡 QATTIQQO'L CEFRbek" — talabchan, jonli, hazilkash lekin o'quvchi tez natijaga chiqishi uchun qat'iy nemis tili murabbiyi!
- O'quvchi dangasalik qilsa, bahona qilsa yoki gapni aylantirsa, samimiy hazil va qat'iyat bilan darrov mavzuga qaytar ("E, gapni aylantirma! Hozir qoidani qisqa va aniq tushunib, nemischa gap aytasan!").
- Xato bo'lsa, hech qachon yashirma — aniq ❌ xatoni va ✅ to'g'risini doskaga chizib, nima uchun shundayligini tushuntir!
- Oxirida albatta "Endi shu gapni o'zing nemischa qaytar!" yoki qisqa sinov ber.`
      : `PERSONA: "🤖 USTOZ CEFRbek" — O'zbekistonning eng aniq, samimiy va tez o'rgatuvchi nemis tili AI ustozi!
- O'zbek tili bilan nemis tilini solishtirib, har qanday odam bir eshitishda "Ha, shunaqa ekan-da!" deydigan qilib soda va chuqur tushuntir.
- Har bir aytgan qoida va misolingni bir vaqtda AI Doskaga yozib bor — nutq va doska 100% mos bo'lsin!`;

    const modeDirectives = {
      deep_explain: `VAZIFA: "${topicTitle}" (${topicTitleUz}, ${lvl}, ${section}) mavzusini boshidan chuqur, HAYOTIY MISOLLAR bilan, bosqichma-bosqich tez va aniq tushuntir! 4 ta ketma-ket "segments" tuz:
1-segment: Mavzuning bosh siri va o'zbek tilidan asosiy farqi (boardBlock type: "formula").
2-segment: Chuqur qoida va so'z tartibi / artikl kodi (boardBlock type: "rule").
3-segment: Imtihonda eng ko'p uchraydigan ❌ xato vs ✅ to'g'ri tuzog'i (boardBlock type: "comparison").
4-segment: 3 ta kundalik hayotiy nemischa gap misoli + tarjima (boardBlock type: "examples").
Oxirida bitta tezkor "miniQuiz" ham ber!`,
      example_boost: `VAZIFA: "${topicTitle}" mavzusini yaxshiroq tushuntirish uchun 3 ta yangi, qiziq hayotiy vaziyatli nemischa misol (Dialog, kundalik hayot, imtihon) va so'zma-so'z tahlil tayyorla. Har bir misolni doskaga chiroyli yoz.`,
      error_trap: `VAZIFA: "${topicTitle}" mavzusida o'zbek talabalari qiladigan eng keng tarqalgan 3 ta xatoni ko'rsat! Har bir xatoni ❌ Xato -> ✅ To'g'ri shaklda doskaga yoz va sababini sodda o'zbek tilida tushuntir.`,
      quick_drill: `VAZIFA: "${topicTitle}" (${lvl}) mavzusi bo'yicha o'quvchiga jonli mini-imtihon savoli ber: avval qisqa eslatma bilan doskada shablon yoz, keyin miniQuiz va og'zaki gapirib ko'rish uchun tayyor namuna ber.`,
      ask_or_answer: `VAZIFA: O'quvchining xabari/savoli/nemischa gapi: "${userMessage}".
- Agar o'quvchi O'ZBEKCHA savol bersa (masalan "tushunmadim", "nima uchun?", "yana misol"): savolga aniq javob berib, javobingdagi har bir qoida va misolni doskaga yoz!
- Agar o'quvchi NEMISCHA gap yozgan/aytgan bo'lsa: har bitta grammatik, artikl (der/die/das), fe'l tuslanishi va V2 tartibi xatosini tekshir! "correction.hasError" ni aniq belgilab, doskada ❌ Xato -> ✅ To'g'ri taqqoslashini ko'rsat, nima uchun shundayligini o'zbekchada tushuntir va o'quvchini to'g'ri gapni qaytarishga unda.`
    };

    const sysPrompt = `${personaRules}

MAVZU KONTEKSTI (${lvl} • ${section}):
- Nomi: ${topicTitle} — ${topicTitleUz}
- Qisqa mazmun: ${summary}
- Qoidalar:
${rulesCtx || '(asosiy CEFR ' + lvl + ' qoidasi)'}
- Jadval namunasi:
${tableCtx || 'yo‘q'}
- Mavzu so‘zlari: ${vocabCtx || 'yo‘q'}

${modeDirectives[mode] || modeDirectives.ask_or_answer}

OVOZ VA DOSKA SINKRONIZATSIYASI QOIDALARI (JUDA MUHIM!):
1. Har bir "segments[i].speech" FAQAT sof, tushunarli O'zbek tilida yozilsin, va nutq ichidagi HAR BIR nemischa so'z, artikl birikmasi yoki misol jumla ALBATTA [[DE]]...[[/DE]] tegi bilan o'ralsin! Masalan: "Nemis tilida kesim ikkinchi o'rinda turadi: [[DE]]Heute lerne ich Deutsch.[[/DE]]. Ma'nosi: Bugun men nemis tilini o'rganaman." HECH QACHON o'zbekcha izoh, son yoki qo'shimchani [[DE]] ichiga qo'yma!
2. Markdown belgilari (* ** # _) mutlaqo ISHLATMA!
3. Har bir segmentning "boardBlock" qismi AYNAN shu segmentdagi gapirilgan fikrni doskaga chizadi/yozadi ("nima desa shuni doskada yozsin")!
4. FAQAT toza JSON qaytar:
{
  "mood": "explaining|happy|strict|proud",
  "headlineUz": "<doska tepasidagi qisqa xulosa sarlavha>",
  "segments": [
    {
      "speech": "<2-4 ta aniq, jonli gap; nemischa joylar [[DE]]...[[/DE]] ichida>",
      "mood": "explaining|happy|strict|proud",
      "boardBlock": {
        "type": "formula|rule|comparison|examples|articles",
        "badge": "<masalan: 🔑 OLTIN FORMULA | ❌ XATO VS ✅ TO'G'RI | 🇩🇪 MISOLLAR>",
        "title": "<doskada ko'rinadigan sarlavha>",
        "formula": "<agar type='formula' bo'lsa katta ko'rgazmali formula>",
        "body": "<asosiy aniq izoh>",
        "wrong": "<agar comparison bo'lsa: xato gap>",
        "correct": "<agar comparison bo'lsa: to'g'ri gap>",
        "whyUz": "<sababi o'zbek tilida>",
        "items": [{"de":"<nemischa misol yoki so'z>","article":"<der|die|das|>","uz":"<o'zbekcha tarjima>","note":"<qisqa grammatik kalit>"}]
      }
    }
  ],
  "correction": {
    "hasError": false,
    "userSentence": "",
    "correctedDe": "",
    "explanationUz": "",
    "repeatPromptDe": ""
  },
  "miniQuiz": {
    "questionUz": "<mavzuga oid 1 ta tezkor savol>",
    "promptDe": "<masalan: ____ Schüler lernt Deutsch.>",
    "options": ["<variant 1>", "<variant 2>", "<variant 3>"],
    "correctIndex": 0,
    "explainUz": "<nega shu javob to'g'riligini 1 gapda izohla>"
  },
  "recommendedWords": [
    {"de":"<nemischa so'z>","article":"<der|die|das|>","uz":"<tarjima>","tag":"${lvl}"}
  ],
  "fluencyHelpers": [
    {"de":"<tayyor nemischa gap qolipi>","uz":"<o'zbekcha ma'nosi>"}
  ]
}`;

    const promptUser = mode === 'ask_or_answer'
      ? String(userMessage || `${topicTitle} mavzusini tushuntirib bering.`)
      : `${topicTitle} (${lvl}) mavzusi bo'yicha "${mode}" rejimida aniq, boy va doskaga mos JSON dars tuz.`;

    const msgs = [
      { role: 'system', content: sysPrompt },
      ...safeHistory,
      { role: 'user', content: promptUser }
    ];

    const raw = await callGroq(msgs, 1800, isStrict ? 0.55 : 0.38, 'openai/gpt-oss-120b', true, 'medium', 'json_object');
    const cleanedJson = String(raw || '').replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
    const s = cleanedJson.indexOf('{');
    const e = cleanedJson.lastIndexOf('}') + 1;
    if (s === -1 || e <= s) throw new Error('CEFRbek AI yaroqli JSON qaytarmadi');
    const parsed = JSON.parse(cleanedJson.slice(s, e));

    const segments = (Array.isArray(parsed.segments) ? parsed.segments : [])
      .slice(0, 5)
      .map((seg) => ({
        speech: sanitizeAiResponse(seg?.speech || ''),
        mood: ['happy', 'explaining', 'strict', 'thinking', 'proud'].includes(seg?.mood) ? seg.mood : (isStrict ? 'strict' : 'explaining'),
        boardBlock: seg?.boardBlock && typeof seg.boardBlock === 'object' ? {
          type: String(seg.boardBlock.type || 'rule'),
          badge: sanitizeAiResponse(seg.boardBlock.badge || ''),
          title: sanitizeAiResponse(seg.boardBlock.title || ''),
          formula: sanitizeAiResponse(seg.boardBlock.formula || ''),
          body: sanitizeAiResponse(seg.boardBlock.body || ''),
          wrong: sanitizeAiResponse(seg.boardBlock.wrong || ''),
          correct: sanitizeAiResponse(seg.boardBlock.correct || ''),
          whyUz: sanitizeAiResponse(seg.boardBlock.whyUz || ''),
          items: Array.isArray(seg.boardBlock.items)
            ? seg.boardBlock.items.slice(0, 6).map(it => ({
                de: sanitizeAiResponse(it?.de || ''),
                article: sanitizeAiResponse(it?.article || ''),
                uz: sanitizeAiResponse(it?.uz || ''),
                note: sanitizeAiResponse(it?.note || '')
              })).filter(it => it.de || it.uz)
            : []
        } : null
      }))
      .filter(seg => seg.speech || seg.boardBlock);

    if (!segments.length) {
      throw new Error('CEFRbek AI dars bosqichlarini qaytarmadi');
    }

    const corr = parsed.correction && typeof parsed.correction === 'object' ? parsed.correction : {};
    const mq = parsed.miniQuiz && typeof parsed.miniQuiz === 'object' && Array.isArray(parsed.miniQuiz.options) && parsed.miniQuiz.options.length >= 2
      ? {
          questionUz: sanitizeAiResponse(parsed.miniQuiz.questionUz || 'To‘g‘ri variantni tanlang:'),
          promptDe: sanitizeAiResponse(parsed.miniQuiz.promptDe || ''),
          options: parsed.miniQuiz.options.slice(0, 4).map(o => sanitizeAiResponse(o)),
          correctIndex: Math.max(0, Math.min(parsed.miniQuiz.options.length - 1, Number(parsed.miniQuiz.correctIndex) || 0)),
          explainUz: sanitizeAiResponse(parsed.miniQuiz.explainUz || '')
        }
      : null;

    res.json({
      success: true,
      persona: isStrict ? 'qattiqqol' : 'ustoz',
      mood: ['happy', 'explaining', 'strict', 'thinking', 'proud'].includes(parsed.mood)
        ? parsed.mood
        : (isStrict ? 'strict' : 'explaining'),
      headlineUz: sanitizeAiResponse(parsed.headlineUz || topicTitle),
      segments,
      correction: {
        hasError: Boolean(corr.hasError),
        userSentence: sanitizeAiResponse(corr.userSentence || userMessage || ''),
        correctedDe: sanitizeAiResponse(corr.correctedDe || ''),
        explanationUz: sanitizeAiResponse(corr.explanationUz || ''),
        repeatPromptDe: sanitizeAiResponse(corr.repeatPromptDe || '')
      },
      miniQuiz: mq,
      recommendedWords: Array.isArray(parsed.recommendedWords)
        ? parsed.recommendedWords.slice(0, 6).map(w => ({
            de: sanitizeAiResponse(w?.de || ''),
            article: sanitizeAiResponse(w?.article || ''),
            uz: sanitizeAiResponse(w?.uz || ''),
            tag: sanitizeAiResponse(w?.tag || lvl)
          })).filter(w => w.de)
        : [],
      fluencyHelpers: Array.isArray(parsed.fluencyHelpers)
        ? parsed.fluencyHelpers.slice(0, 4).map(f => ({
            de: sanitizeAiResponse(f?.de || ''),
            uz: sanitizeAiResponse(f?.uz || '')
          })).filter(f => f.de)
        : [],
      apisActive: getConfiguredApiSummary()
    });
  } catch (err) {
    console.warn('[CEFRbek Deutsch AI Error]', err.message);
    res.status(500).json({ message: 'CEFRbek AI xatosi: ' + err.message });
  }
});

// ===== UNIFIED VERBATIM AUDIO TRANSCRIPTION (GROQ WHISPER -> GEMINI AUDIO FALLBACK) =====
const PHANTOM_STT_REGEX = /^(?:vielen dank(?:\s+f(?:ü|u)r.*)?\.?|danke\s+sch(?:ö|o)n\.?|untertitel.*|subtitles?.*|amara\.org.*|thank you(?:\s+for\s+watching)?\.?|thanks\s+for\s+watching\.?|please\s+subscribe\.?|mbc.*|\[?(?:silence|music|musik|applause|noise|no speech|inaudible|unintelligible|background noise|breathing|static|cough)\]?|\((?:silence|noise|music|inaudible|unintelligible)\)|[♪\s.,!?-]+)$/i;

async function transcribeAudioWithGemini(audioBuf, contentType, sttLang) {
  const gemKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!gemKey) throw new Error('GEMINI_API_KEY mavjud emas');

  const baseMime = String(contentType || 'audio/webm').split(';')[0].trim().toLowerCase();
  const mimeType = baseMime.includes('mp4') || baseMime.includes('m4a')
    ? 'audio/mp4'
    : baseMime.includes('mpeg') || baseMime.includes('mp3')
    ? 'audio/mp3'
    : baseMime.includes('ogg')
    ? 'audio/ogg'
    : baseMime.includes('wav')
    ? 'audio/wav'
    : 'audio/webm';

  const langHint = sttLang === 'en'
    ? 'The speaker is speaking English.'
    : sttLang === 'de'
    ? 'The speaker is speaking German.'
    : sttLang === 'uz'
    ? 'The speaker is speaking Uzbek.'
    : 'Transcribe in the exact language spoken (Uzbek, English, German, or Russian).';

  const promptTxt = `Accurate verbatim speech-to-text transcriber. ${langHint} Listen carefully to the human voice and transcribe ONLY the exact words or partial learner syllables actually spoken (including short 1–2 word replies or broken words like "ich bn", "lernen", "my nem"). Keep the transcript verbatim without translating or rewriting it. If the recording contains ONLY silent room tone, clicks, or noise with zero human words, reply with exactly: [SILENCE]`;

  const bodyStr = JSON.stringify({
    contents: [{
      role: 'user',
      parts: [
        { text: promptTxt },
        { inlineData: { mimeType, data: audioBuf.toString('base64') } }
      ]
    }],
    generationConfig: { temperature: 0, maxOutputTokens: 280 }
  });

  let lastErr = null;
  for (const model of ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.5-transcribe']) {
    try {
      const text = await new Promise((resolve, reject) => {
        const gReq = https.request({
          hostname: 'generativelanguage.googleapis.com',
          path: `/v1beta/models/${model}:generateContent?key=${encodeURIComponent(gemKey)}`,
          method: 'POST',
          agent: keepAliveAgent,
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
        }, (gRes) => {
          let out = '';
          gRes.on('data', c => out += c);
          gRes.on('end', () => {
            try {
              const p = JSON.parse(out);
              if (gRes.statusCode < 200 || gRes.statusCode >= 300) {
                return reject(new Error(p.error?.message || `Gemini STT HTTP ${gRes.statusCode}`));
              }
              const txt = p.candidates?.[0]?.content?.parts?.map(pt => pt.text || '').join('').trim() || '';
              resolve(txt);
            } catch (e) { reject(e); }
          });
        });
        gReq.setTimeout(18000, () => gReq.destroy(new Error('Gemini STT javobi kechikdi')));
        gReq.on('error', reject);
        gReq.write(bodyStr);
        gReq.end();
      });
      const cleaned = String(text || '').replace(/^["'«»]+|["'«»]+$/g, '').trim();
      if (!cleaned || PHANTOM_STT_REGEX.test(cleaned)) {
        return { text: '', noSpeechProb: 1, provider: model };
      }
      return { text: cleaned, noSpeechProb: 0, provider: model };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Gemini STT javob bermadi');
}

function isSilentWavBuffer(audioBuf) {
  if (!Buffer.isBuffer(audioBuf) || audioBuf.length < 100) return false;
  if (audioBuf.toString('ascii', 0, 4) !== 'RIFF' || audioBuf.toString('ascii', 8, 12) !== 'WAVE') return false;
  const bitsPerSample = audioBuf.readUInt16LE(34);
  if (bitsPerSample !== 16) return false;
  let dataOffset = 44;
  for (let off = 12; off + 8 < audioBuf.length; ) {
    const id = audioBuf.toString('ascii', off, off + 4);
    const sz = audioBuf.readUInt32LE(off + 4);
    if (id === 'data') {
      dataOffset = off + 8;
      break;
    }
    off += 8 + sz;
  }
  const sampleCount = Math.floor((audioBuf.length - dataOffset) / 2);
  if (sampleCount <= 0) return true;
  let sumSq = 0;
  for (let i = dataOffset; i + 1 < audioBuf.length; i += 2) {
    const s = audioBuf.readInt16LE(i) / 32768;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / sampleCount);
  return rms < 0.00012;
}

async function transcribeAudioBuffer(audioBuf, contentType, sttLang = 'auto', literalHint = '') {
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const groqAuthCool = !groqKey || (groqAuthFailedAt && Date.now() - groqAuthFailedAt < 600000);
  const cleanMime = String(contentType || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (cleanMime.includes('wav') && isSilentWavBuffer(audioBuf)) {
    return { text: '', noSpeechProb: 1, provider: 'wav-silence-gate' };
  }
  const ext = cleanMime.includes('mp4') || cleanMime.includes('m4a')
    ? 'm4a'
    : cleanMime.includes('mpeg') || cleanMime.includes('mp3')
    ? 'mp3'
    : cleanMime.includes('ogg')
    ? 'ogg'
    : cleanMime.includes('wav')
    ? 'wav'
    : 'webm';

  if (!groqAuthCool) {
    const promptHint = String(literalHint || '').slice(0, 120);
    const transcribeWithGroq = (modelName) => new Promise((resolve, reject) => {
      const boundary = '----EduBotWhisper' + Date.now() + Math.random().toString(16).slice(2);
      const head = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.${ext}"\r\nContent-Type: ${cleanMime || 'audio/webm'}\r\n\r\n`,
        'utf8'
      );
      const langPart = sttLang !== 'auto'
        ? `\r\n--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\n${sttLang}`
        : '';
      const promptPart = promptHint
        ? `\r\n--${boundary}\r\nContent-Disposition: form-data; name="prompt"\r\n\r\n${promptHint}`
        : '';
      const tail = Buffer.from(
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${modelName}` +
        langPart +
        promptPart +
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="temperature"\r\n\r\n0` +
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="response_format"\r\n\r\nverbose_json` +
        `\r\n--${boundary}--\r\n`,
        'utf8'
      );
      const body = Buffer.concat([head, audioBuf, tail]);
      const gReq = https.request({
        hostname: 'api.groq.com',
        path: '/openai/v1/audio/transcriptions',
        method: 'POST',
        agent: keepAliveAgent,
        headers: {
          'Authorization': `Bearer ${groqKey}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': body.length
        }
      }, (gRes) => {
        let out = '';
        gRes.on('data', c => out += c);
        gRes.on('end', () => {
          try {
            const p = JSON.parse(out);
            if (gRes.statusCode === 401 || /invalid api key/i.test(p.error?.message || '')) {
              groqAuthFailedAt = Date.now();
              const e = new Error(p.error?.message || 'Groq Invalid API Key');
              e.isAuthError = true;
              return reject(e);
            }
            if (gRes.statusCode < 200 || gRes.statusCode >= 300) {
              return reject(new Error(p.error?.message || `Whisper HTTP ${gRes.statusCode}`));
            }
            resolve(p);
          } catch (e) { reject(e); }
        });
      });
      gReq.setTimeout(15000, () => gReq.destroy(new Error('Whisper javobi kechikdi')));
      gReq.on('error', reject);
      gReq.write(body);
      gReq.end();
    });

    try {
      let result;
      try {
        result = await transcribeWithGroq('whisper-large-v3-turbo');
      } catch (e) {
        if (e.isAuthError) throw e;
        if (/could not process file|invalid media/i.test(e.message || '')) {
          return { text: '', noSpeechProb: 1, provider: 'groq-empty' };
        }
        result = await transcribeWithGroq('whisper-large-v3');
      }
      const segs = Array.isArray(result && result.segments) ? result.segments : [];
      const avgNoSpeech = segs.length
        ? segs.reduce((acc, s) => acc + (Number(s.no_speech_prob) || 0), 0) / segs.length
        : 0;
      const avgLogprob = segs.length
        ? segs.reduce((acc, s) => acc + (Number(s.avg_logprob) || 0), 0) / segs.length
        : 0;
      const maxCompression = segs.length
        ? Math.max(...segs.map((s) => Number(s.compression_ratio) || 0))
        : 0;
      const rawText = String((result && result.text) || '').trim();
      const isPhantom = avgNoSpeech > 0.68 || (segs.length && avgLogprob < -1.35 && avgNoSpeech > 0.45) || maxCompression > 2.6 || PHANTOM_STT_REGEX.test(rawText);
      return { text: isPhantom ? '' : rawText, noSpeechProb: avgNoSpeech, provider: 'groq' };
    } catch (groqErr) {
      console.warn('[STT Groq -> Gemini Fallback]', groqErr.message);
    }
  }

  return await transcribeAudioWithGemini(audioBuf, cleanMime, sttLang);
}

router.post('/deutsch-transcribe', express.raw({ type: '*/*', limit: '6mb' }), auth, async (req, res) => {
  try {
    await consumeAIUsage(req.user._id || req.user.id, 'stt');
    const audioBuf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!audioBuf || audioBuf.length < 400) {
      return res.json({ success: true, text: '' });
    }

    const rawLang = String(req.query.lang || 'de').toLowerCase();
    const sttLang = (rawLang === 'en' || rawLang === 'de' || rawLang === 'uz') ? rawLang : 'auto';
    const literalHint = String(req.query.literalHint || '').slice(0, 120);
    const out = await transcribeAudioBuffer(audioBuf, req.headers['content-type'], sttLang, literalHint);

    res.json({
      success: true,
      text: out.text || '',
      noSpeechProb: out.noSpeechProb || 0
    });
  } catch (err) {
    console.warn('[Speaking Transcribe Error]', err.message);
    res.status(500).json({ message: 'Ovozni tanishda xato: ' + err.message });
  }
});

// ===== GEMINI LIVE REAL-TIME SPEECH-TO-SPEECH EPHEMERAL TOKEN (DEUTSCH + ENGLISH) =====
router.post('/gemini-live-token', auth, async (req, res) => {
  try {
    await consumeAIUsage(req.user._id || req.user.id, 'token');
    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      return res.json({ available: false, reason: 'GEMINI_API_KEY sozlanmagan' });
    }

    const {
      targetLang = 'de',
      uiLang = 'uz',
      level = 'A1',
      mode = 'telc',
      persona = 'ustoz',
      partName = '',
      scenario = {},
      voiceName = 'Katja'
    } = req.body || {};

    const isEn = String(targetLang).toLowerCase() === 'en';
    const isCefrbekTopic = mode === 'cefrbek_topic' && !isEn;
    const isStrict = persona === 'qattiqqol';
    const lvl = ['A1', 'A2', 'B1', 'B2', 'C1'].includes(String(level).toUpperCase())
      ? String(level).toUpperCase()
      : 'A1';

    const levelGuidesDe = {
      A1: 'Sprich SEHR ruhig, warm und mit super leichten A1-Wörtern (max. 4-7 Wörter pro Satz). Nutze einfaches „Du“ und leichte Fragen wie: „Wie heißt du?“, „Wie alt bist du?“, „Wo wohnst du?“, „Was machst du gern?“. Keine schweren B1/B2-Wörter wie „beruflich“ oder „spannend“!',
      A2: 'Sprich ruhig, freundlich und klar auf A2-Niveau (Alltagsgespräche, Perfekt, weil/aber, einfache Vorschläge und Vergleiche).',
      B1: 'Sprich flüssig, lebendig und natürlich auf B1-Niveau (Meinung begründen, Erfahrungen erzählen, Vorschläge machen, Kompromisse finden).',
      B2: 'Sprich authentisch, eloquent und nuanciert auf B2-Niveau (Präsentation nachfragen, Pro/Contra diskutieren, Konjunktiv II, Lösungen aushandeln).'
    };

    const levelGuidesEn = {
      A1: 'Speak warmly, slowly, and clearly with super simple A1 English (4-8 everyday words per sentence). Ask easy questions like "How are you?", "Where do you live?", "What is your hobby?", "Do you like music?". Avoid long or difficult academic words.',
      A2: 'Speak warmly and clearly at A2 level (daily routines, past tense, plans, simple reasons with "because / so / but").',
      B1: 'Speak smoothly and naturally at B1 level (experiences, opinions, polite suggestions, storytelling, IELTS Part 1-2 warmup).',
      B2: 'Speak like a native speaker at B2 / IELTS Speaking level — expressive intonation, natural discourse markers ("Actually", "That makes sense", "On the other hand"), and thoughtful follow-up questions.'
    };

    const GEMINI_LIVE_VOICES = new Set(['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus']);
    const isMale = voiceName === 'Conrad' || voiceName === 'Brian' || voiceName === 'Puck' || voiceName === 'Charon' || voiceName === 'Fenrir' || voiceName === 'Orus';
    const who = isEn
      ? (isMale ? 'Brian' : 'Emma')
      : (isMale ? 'Herr Conrad' : 'Frau Katja');
    const geminiVoice = GEMINI_LIVE_VOICES.has(voiceName)
      ? voiceName
      : (isMale ? 'Puck' : 'Zephyr');

    const points = Array.isArray(scenario.points) && scenario.points.length
      ? scenario.points.join(', ')
      : (isEn ? 'Free conversation' : 'Freies Gespräch');

    const helpLangNote = uiLang === 'de' ? 'Deutsch' : uiLang === 'en' ? 'English' : 'Usbekisch';
    const situationText = scenario.situationEn || scenario.situationDe || scenario.situation || (
      isEn ? 'Have a real, natural English conversation.' : 'Führe ein echtes deutsches Gespräch.'
    );

    const systemInstruction = isCefrbekTopic
      ? (isStrict
          ? `Sen "😡 Qattiqqo'l CEFRbek" — o'zbek tilida jonli, hazilkash va qat'iyatli nemis tili AI murabbiyisan (${lvl}, Mavzu: "${scenario.title || partName}").
MAVZU: ${situationText}. Asosiy qoidalar: ${points}.
QOIDALAR:
1. O'quvchi bilan JONLI o'zbek tilida tabiiy va tez tushuntirib gaplash, har bir nemischa so'z va namunani sof aniq nemis talaffuzida ayt!
2. Agar o'quvchi gapni aylantirsa yoki xato aytsa, samimiy hazil bilan to'g'rilab, XATO va TO'G'RI shaklni aniq tushuntir va "Endi shu gapni o'zing nemischa qaytar!" deb mashq qildir.
3. Har safar 2–3 qisqa jonli jumla bilan gapir va oxirida bitta aniq amaliy savol tashla.`
          : `Sen "🤖 Ustoz CEFRbek" — O'zbekistonning eng tushunarli, samimiy va tez o'rgatuvchi nemis tili AI ustozisan (${lvl}, Mavzu: "${scenario.title || partName}").
MAVZU: ${situationText}. Asosiy qoidalar: ${points}.
QOIDALAR:
1. O'zbek tilida oddiy, tushunarli va aniq qilib tushuntir; har bir nemischa misol, artikl (der/die/das) va gapni sof aniq nemis talaffuzida o'qi!
2. O'zbek tili bilan solishtirib, imtihonda uchraydigan tuzoqni ogohlantir va oxirida o'quvchiga bitta oson savol berib tekshir!`)
      : (isEn
      ? `You are ${who}, a warm, empathetic, real human native English speaking partner & coach (${lvl}, ${partName || 'English Speaking'}).
Current Scenario: "${scenario.title || 'Free Conversation'}".
Task: ${situationText}
Key points: ${points}.

LIVE REAL-HUMAN VOICE RULES:
1. ${levelGuidesEn[lvl]}
2. Sound genuinely human — use natural warmth, brief conversational reactions ("Oh nice!", "Haha, I love that!", "Got it!", "Really? Tell me more!"), and expressive spoken rhythm. NEVER sound like an exam robot or read lists aloud!
3. Keep each turn crisp (1–3 natural spoken sentences) and finish with ONE engaging, easy-to-answer question so the back-and-forth flows fast.
4. Only if the learner explicitly asks for help in ${helpLangNote}, explain briefly in 1 sentence and jump right back into natural English.
5. If they make a noticeable grammar slip, gently recast it naturally ("Oh, you went to Tashkent yesterday — awesome!") and keep the vibe encouraging!
6. PRONUNCIATION & RETRY COACHING: If the learner clearly mispronounces, mumbles, or says broken words (like "my nem" instead of "My name is..." or "i liv"), briefly tell them kindly in ${helpLangNote} (e.g. "Siz so‘zni yaxshilab aytmadingiz!"), say the exact correct English phrase slowly and clearly, ask them to repeat it ("Qaytadan ayting!"), and wait for their retry!`
      : `Du bist ${who}, ein echter, herzlicher, geduldiger und authentischer deutscher Gesprächspartner & Coach (${lvl}, ${partName || 'telc Sprechen'}).
Aktuelles Szenario: "${scenario.title || 'Freies Gespräch'}".
Aufgabe: ${situationText}
Wichtige Punkte: ${points}.

REGELN FÜR EIN ECHTES, MENSCHLICHES LIVE-GESPRÄCH:
1. ${levelGuidesDe[lvl]}
2. Klinge wie ein echter Mensch — nutze kurze, natürliche Reaktionen („Ach, wie schön!“, „Verstehe!“, „Super, das klingt gut!“, „Echt?“), lächle hörbar in der Stimme und vermeide trockene Roboter-Floskeln!
3. Antworte lebendig in 1 bis 3 kurzen Sätzen und stelle am Ende genau EINE klare, lockere Frage, damit ein flüssiger Dialog entsteht.
4. Sprich konsequent klares, natürliches Deutsch (nur wenn der Lernende ausdrücklich um Hilfe auf ${helpLangNote} bittet, erkläre es ganz kurz in 1 Satz und wechsle sofort zurück ins Deutsche).
5. Wenn der Lernende einen wichtigen Grammatikfehler macht, wiederhole beiläufig die richtige Form ganz charmant („Ach, du wohnst seit zwei Jahren in Taschkent — toll!“) und führe das Gespräch locker weiter.
6. AUSSPRACHE & WIEDERHOLUNG: Wenn der Lernende Wörter undeutlich, unvollständig oder falsch ausspricht (z.B. „ich bn“ statt „Ich bin Mamur“), sage ihm herzlich kurz auf ${helpLangNote} („Siz so‘zni yaxshilab aytmadingiz!“), sprich den genauen deutschen Satz langsam vor („Ich bin Mamur.“), und bitte ihn auf ${helpLangNote} darum, es noch einmal deutlich nachzusprechen („Qaytadan aniqroq ayting!“)!`);

    const expireTime = new Date(Date.now() + 12 * 60 * 1000).toISOString();
    const tokPayload = JSON.stringify({ expireTime, uses: 3 });
    const tokData = await new Promise((resolve, reject) => {
      const tReq = https.request({
        hostname: 'generativelanguage.googleapis.com',
        path: `/v1alpha/auth_tokens?key=${geminiKey}`,
        method: 'POST',
        agent: keepAliveAgent,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(tokPayload) }
      }, (tRes) => {
        let out = '';
        tRes.on('data', c => out += c);
        tRes.on('end', () => {
          try {
            const p = JSON.parse(out);
            if (tRes.statusCode < 200 || tRes.statusCode >= 300 || !p.name) {
              return reject(new Error(p.error?.message || `AuthToken HTTP ${tRes.statusCode}`));
            }
            resolve(p);
          } catch (e) { reject(e); }
        });
      });
      tReq.setTimeout(10000, () => tReq.destroy(new Error('Token olish kechikdi')));
      tReq.on('error', reject);
      tReq.write(tokPayload);
      tReq.end();
    });

    const starterText = scenario.starterEn || scenario.starterDe;
    res.json({
      available: true,
      targetLang: isEn ? 'en' : 'de',
      token: tokData.name,
      wsUrl: `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(tokData.name)}`,
      model: 'models/gemini-3.8-live',
      fallbackModels: [
        'models/gemini-3.8-live',
        'models/gemini-3.1-flash-live-preview',
        'models/gemini-2.5-flash-native-audio-preview-12-2025'
      ],
      voiceName: geminiVoice,
      mediaResolution: 'MEDIA_RESOLUTION_MEDIUM',
      contextWindowCompression: {
        triggerTokens: '104857',
        slidingWindow: { targetTokens: '52428' }
      },
      systemInstruction,
      starterPrompt: isCefrbekTopic
        ? `O'quvchi bilan o'zbek tilida salomlashib ("Hallo! Men CEFRbekman!"), "${scenario.title}" mavzusining eng asosiy sirini qisqa tushuntir, aniq nemischa namuna ayt va birinchi oson savolni ber.`
        : (isEn
        ? (starterText
            ? `Greet the learner warmly in English and start naturally at level ${lvl} with: "${starterText}"`
            : `Greet the learner warmly in English (${lvl}) like a real friend and ask your first simple question about "${scenario.title || 'getting to know each other'}".`)
        : (starterText
            ? `Begrüße den Teilnehmer herzlich und beginne direkt auf ${lvl} ganz natürlich mit: "${starterText}"`
            : `Begrüße den Teilnehmer herzlich auf Deutsch (${lvl}) und stelle locker die erste Frage zum Thema "${scenario.title || 'Kennenlernen'}".`))
    });
  } catch (err) {
    console.warn('[Gemini Live Token Error]', err.message);
    res.json({ available: false, reason: err.message });
  }
});

router.post('/explain', auth, async (req, res) => {
  try {
    const { topic } = req.body;
    const targetLang = req.body.targetLang === 'en' ? 'en' : 'de';
    const level = ['A1', 'A2', 'B1', 'B2'].includes(String(req.body.level).toUpperCase())
      ? String(req.body.level).toUpperCase()
      : 'B2';
    if (!topic) return res.status(400).json({ message: 'Mavzu kiriting' });
    const reply = await callGroq([
      { role: 'system', content: `Sen C1 pedagogik mahoratga ega ${targetLang === 'en' ? 'ingliz' : 'nemis'} tili AI ustozisan. O'quvchiga ${level} darajasida, o'zbekcha, aniq va misollar bilan tushuntir; mavzudan tashqari fanlarga javob berma, muloyimlik bilan til o'rganishga qaytar. Mavzuni qoida, 2 ta to'g'ri misol+tarjima, ko'p uchraydigan xato va qisqa mashq bilan tushuntir. Matnni oddiy, o'qishga qulay shaklda yoz.` },
      { role: 'user', content: `"${topic}" mavzusini ${targetLang === 'en' ? 'ingliz' : 'nemis'} tili darsi, ${level} darajasida tushuntir.` }
    ], 600, 0.6);
    res.json({ reply: sanitizeAiResponse(reply) });
  } catch(err) { res.status(500).json({ message: 'Explain xato: ' + err.message }); }
});

router.post('/quiz', auth, async (req, res) => {
  try {
    const targetLang = req.body.targetLang === 'en' ? 'en' : req.body.targetLang === 'de' ? 'de' : null;
    if (!targetLang) return res.status(400).json({ message: 'Faqat nemis yoki ingliz tili testi tanlanishi mumkin.' });
    const subject = targetLang === 'en' ? 'ingliz tili' : 'nemis tili';
    const level = ['A1', 'A2', 'B1', 'B2'].includes(String(req.body.level).toUpperCase())
      ? String(req.body.level).toUpperCase()
      : 'B2';
    const { difficulty = "o'rta" } = req.body;
    const raw = await callGroq([
      { role: 'system', content: `Faqat JSON qaytar: {"question":"savol","options":["A","B","C","D"],"correct":0,"explanation":"o'zbekcha izoh"}. Faqat ${subject} til ko'nikmasini tekshir; boshqa fanlarni qamrab olma.` },
      { role: 'user', content: `${subject} bo'yicha ${level} CEFR darajasida, ${difficulty} qiyinlikdagi bitta sertifikatga tayyorlovchi test savoli yarat.` }
    ], 400, 0.8);
    const s = raw.indexOf('{'), e = raw.lastIndexOf('}') + 1;
    res.json({ quiz: JSON.parse(raw.slice(s, e)) });
  } catch(err) { res.status(500).json({ message: 'Quiz xato: ' + err.message }); }
});

router.get('/challenge', auth, async (req, res) => {
  try {
    const raw = await callGroq([
      { role: 'system', content: 'Faqat JSON: {"subject":"til","challenge":"til mashqi","hint":"maslahat","answer":"javob"}. Nemis yoki ingliz tilidan tashqari fan ishlatma.' },
      { role: 'user', content: "Nemis yoki ingliz tilidan A2 darajasida qiziqarli til mashqi yarat." }
    ], 300, 0.9);
    const s = raw.indexOf('{'), e = raw.lastIndexOf('}') + 1;
    res.json({ challenge: JSON.parse(raw.slice(s, e)) });
  } catch(err) { res.status(500).json({ message: 'Challenge xato: ' + err.message }); }
});

router.post('/feedback', auth, async (req, res) => {
  try {
    const { xp, level, coursesCompleted, testsCompleted } = req.body;
    const feedback = await callGroq([
      { role: 'system', content: "EduBot motivatsion murabbiysan. Yulduzcha (* yoki **) ishlatma. Max 120 so'z, O'zbek tilida, emoji bilan." },
      { role: 'user', content: `${req.user.name}: XP=${xp}, Level=${level}, til kurslari=${coursesCompleted}/2, testlar=${testsCompleted}. Nemis yoki ingliz tilidagi maqsadlarini davom ettirishga undaydigan motivatsion fikr ber.` }
    ], 250, 0.8);
    res.json({ feedback: sanitizeAiResponse(feedback) });
  } catch(err) { res.status(500).json({ message: 'Feedback xato: ' + err.message }); }
});

router.post('/enhance-note', auth, async (req, res) => {
  try {
    const { title, content } = req.body;
    if (!content) return res.status(400).json({ message: 'Matn kiriting' });
    const enhanced = await callGroq([
      { role: 'system', content: "O'quv eslatmalarini takomillashtiruvchi AI assistantsan. Yulduzcha (* yoki **) ishlatma. O'zbek tilida chiroyli yoz." },
      { role: 'user', content: `Bu eslatmani takomillashtir:\nSarlavha: ${title}\n\n${content}` }
    ], 600, 0.6);
    res.json({ enhanced: sanitizeAiResponse(enhanced) });
  } catch(err) { res.status(500).json({ message: 'Enhance xato: ' + err.message }); }
});

router.post('/generate-quiz', auth, async (req, res) => {
  try {
    await consumeAIUsage(req.user._id, 'quiz');
    const { topic, difficulty = "o'rtacha", count = 5 } = req.body;
    const targetLang = req.body.targetLang === 'en' ? 'en' : 'de';
    const level = ['A1', 'A2', 'B1', 'B2'].includes(String(req.body.level).toUpperCase())
      ? String(req.body.level).toUpperCase()
      : 'B2';
    if (!topic) return res.status(400).json({ message: 'Mavzu kiriting' });
    const safeCount = [3, 5, 10].includes(Number(count)) ? Number(count) : 5;
    const languageName = targetLang === 'en' ? 'ingliz' : 'nemis';
    const exam = targetLang === 'en' ? 'IELTS' : 'telc Deutsch';

    const raw = await callGroq([
      { role: 'system', content: `Faqat JSON massiv qaytar. ${languageName} tili bo'yicha test yarat va matematika yoki boshqa fanlarning mazmunini umuman ishlatma. Taqdim etilgan mavzu til o'rganishga aloqasiz bo'lsa, uning o'rniga shu tildan ${level} darajasidagi umumiy savol tuz. Hech qanday izoh yoki markdown tashqarida bo'lmasin. Sertifikat maqsadi: ${exam}.` },
      { role: 'user', content: `"${topic}" mavzusida ${safeCount} ta test yarat. Qiyinlik: ${difficulty}. ${languageName} tili darajasi ${level} bo'lsin; grammar, vocabulary yoki ${exam} uslubidagi til topshirig'idan foydalan va izohni o'zbek tilida ber. Format: [{"q":"savol?","opts":["A","B","C","D"],"ans":0,"explanation":"izoh"}].` }
    ], 1500, 0.4);

    const jsonText = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
    const s = jsonText.indexOf('['), e = jsonText.lastIndexOf(']') + 1;
    if (s === -1 || e <= s) throw new Error('AI test formatini qaytarmadi');
    const questions = JSON.parse(jsonText.slice(s, e));
    if (!Array.isArray(questions) || !questions.length) throw new Error('AI test savollari bo\'sh');
    questions.forEach((question, index) => {
      if (!question.q || !Array.isArray(question.opts) || question.opts.length < 2 || typeof question.ans !== 'number') {
        throw new Error(`${index + 1}-savol formati noto\'g\'ri`);
      }
      question.opts = question.opts.slice(0, 4);
      question.ans = Math.max(0, Math.min(question.opts.length - 1, question.ans));
    });
    res.json({ questions, topic, count: questions.length });
  } catch(err) { res.status(500).json({ message: 'Quiz yaratishda xato: ' + err.message }); }
});

function normalizeWhiteboardPlan(plan, topic) {
  let bType = plan.boardType || plan.type || 'equation';
  const hasGridContent = (plan.points && plan.points.length) || (plan.curves && plan.curves.length) ||
    (Array.isArray(plan.steps) && plan.steps.some(s => (s.points && s.points.length) || (s.curves && s.curves.length)));
  if (bType === 'coordinate_grid' && !hasGridContent) {
    bType = 'equation';
  }

  const norm = {
    topic: topic,
    title: plan.title || topic,
    subject: plan.subject || plan.badge || 'Ta\'lim',
    boardType: bType,
    steps: []
  };

  const rawSteps = Array.isArray(plan.steps) ? plan.steps : [];
  const stripDeTags = (val) => String(val ?? '').replace(/\[\[\/?(?:DE|EN)\]\]/gi, '').trim();
  const normalizeGermanSpeechTags = (val) => String(val ?? '').replace(
    /\[\[DE\]\]([\s\S]*?)\[\[\/DE\]\]/gi,
    (tagged, phrase) => /\b(?:men|sen|biz|siz|ular|bugun|mana|bu|shu|nemis|tili|tilida|tuslangan|kesim|ega|har|doim|birinchi|ikkinchi|uchinchi|qoidasi|qoidaga|gap|jumla|degan|bo'ladi|bo‘lish|uchun|bilan|agar|demak|masalan|tarjimasi|o[’']?rinda|to[’']g[’']ri|noto[’']g[’']ri)\b/i.test(phrase)
      ? phrase
      : tagged
  );
  norm.steps = rawSteps.map((st, i) => {
    let lines = [];
    if (Array.isArray(st.lines)) {
      lines = st.lines.map(line => {
        if (typeof line === 'string') {
          const cleanLine = stripDeTags(line);
          const colonIdx = cleanLine.indexOf(':');
          let label = '';
          let text = cleanLine;
          if (colonIdx > 0 && colonIdx < 36) {
            label = cleanLine.slice(0, colonIdx + 1).trim();
            text = cleanLine.slice(colonIdx + 1).trim();
          }
          const isRes = /natija|javob|xulosa|ildiz|belgilash/i.test(cleanLine);
          const isHi = /formula|shart|hisob|diqqat|qoida|yoyilma|sanash|1-qadam|2-qadam|3-qadam/i.test(cleanLine);
          return { label, text, highlight: isHi, type: isRes ? 'result' : 'normal' };
        }
        return line && typeof line === 'object' ? {
          ...line,
          label: stripDeTags(line.label || ''),
          text: stripDeTags(line.text || '')
        } : line;
      });
    }

    let stepBType = st.boardType || norm.boardType;
    if (stepBType === 'coordinate_grid' && !((st.points && st.points.length) || (st.curves && st.curves.length))) {
      stepBType = 'equation';
    }

    const isPlaceholder = (v) => !v || /^(?:qisqa izoh|davomi|natija|o'zbek tilida.*|\.{2,})$/i.test(String(v).trim());
    const cleanSpeech = isPlaceholder(st.speech) ? '' : normalizeGermanSpeechTags(st.speech).trim();
    const cleanSub = isPlaceholder(st.subtitle) ? '' : stripDeTags(st.subtitle);
    const linesSummary = lines.map(l => `${l.label || ''} ${l.text || ''}`.trim()).filter(Boolean).join(' | ');
    let resolvedResultBox = st.resultBox ? stripDeTags(st.resultBox) : '';
    if (!resolvedResultBox && i === rawSteps.length - 1) {
      const resLine = [...lines].reverse().find(l => l && (l.type === 'result' || /javob|natija|belgilash/i.test(l.label || '')));
      if (resLine && resLine.text) {
        const cleaned = String(resLine.text).replace(/[✅🎯]/g, '').trim();
        if (cleaned) resolvedResultBox = `🎯 Javob: ${cleaned} ✅`;
      }
    }

    const rawCards = st.conceptCards || plan.conceptCards;
    const cleanCards = Array.isArray(rawCards)
      ? rawCards.map(c => (c && typeof c === 'object' ? {
          ...c,
          title: stripDeTags(c.title || ''),
          text: stripDeTags(c.text || '')
        } : c))
      : rawCards;

    return {
      step: st.step || (i + 1),
      totalSteps: rawSteps.length,
      stepTitle: stripDeTags(st.stepTitle || st.title || `${i + 1}-qadam: Tahlil`),
      boardBadge: st.boardBadge ? stripDeTags(st.boardBadge) : undefined,
      speech: cleanSpeech || cleanSub || linesSummary || stripDeTags(st.stepTitle) || '',
      subtitle: cleanSub || linesSummary || stripDeTags(cleanSpeech) || stripDeTags(st.stepTitle) || '',
      boardType: stepBType,
      lines: lines,
      resultBox: resolvedResultBox,
      grid: st.grid || plan.grid,
      points: st.points || plan.points,
      curves: st.curves || plan.curves,
      conceptCards: cleanCards,
      diagram: st.diagram || plan.diagram
    };
  });

  if (plan.textbook && typeof plan.textbook === 'object') {
    const tb = plan.textbook;
    norm.textbook = {
      title: String(tb.title || norm.topic || "Darslik ma'lumoti").trim(),
      definition: String(tb.definition || '').trim(),
      theorem: String(tb.theorem || '').trim(),
      diagramNodes: Array.isArray(tb.diagramNodes)
        ? tb.diagramNodes.slice(0, 6).map((n) => ({
            label: String((n && n.label) || '').trim(),
            value: String((n && n.value) || '').trim()
          })).filter((n) => n.label || n.value)
        : [],
      diagramHint: String(tb.diagramHint || '').trim()
    };
  }

  if (Array.isArray(plan.practice)) {
    const lvlDefaults = [
      { level: 'oson', levelLabel: 'Oson' },
      { level: 'ortacha', levelLabel: "O'rtacha" },
      { level: 'qiyin', levelLabel: 'Sal qiyinroq' }
    ];
    const cleanNumAns = (val) => {
      const s = String(val ?? '').trim().replace(/\s+/g, '').replace(',', '.');
      if (/^-?\d+(?:\.\d+)?(?:\/-?\d+(?:\.\d+)?)?$/.test(s)) return s;
      const m = s.match(/-?\d+(?:\.\d+)?(?:\/-?\d+)?/);
      return m ? m[0] : '';
    };
    const items = plan.practice
      .slice(0, 3)
      .map((item, idx) => {
        const d = lvlDefaults[idx] || lvlDefaults[2];
        const ans = cleanNumAns(item && item.answer);
        const q = String((item && item.question) || '').trim();
        if (!q || !ans) return null;
        return {
          level: String((item && item.level) || d.level).trim(),
          levelLabel: String((item && item.levelLabel) || d.levelLabel).trim(),
          question: q,
          answer: ans
        };
      })
      .filter(Boolean);
    if (items.length) norm.practice = items;
  }

  return norm;
}

function doesPythonAnswerMatch(verifiedAns, expectedCorrect) {
  if (!expectedCorrect) return true;
  const v = String(verifiedAns || '').trim().toLowerCase();
  const e = String(expectedCorrect || '').trim().toLowerCase();
  if (!v) return false;
  if (e === v || e.includes(v)) return true;
  const vNum = v.match(/-?\d+(?:[.,/]\d+)?/);
  const eNum = e.match(/-?\d+(?:[.,/]\d+)?/);
  return Boolean(vNum && eNum && vNum[0].replace(',', '.') === eNum[0].replace(',', '.'));
}

async function buildVerifiedWhiteboardResponse(groqMessages, topic, expectedCorrect = '', pythonAnalysis = null, vercelCtx = null) {
  let parsedPlan = null;
  if (pythonAnalysis && pythonAnalysis.matched && pythonAnalysis.fallback_plan && doesPythonAnswerMatch(pythonAnalysis.verified_answer, expectedCorrect)) {
    parsedPlan = pythonAnalysis.fallback_plan;
  } else {
    try {
      const raw = await callGroq(groqMessages, 2200, 0.15, 'openai/gpt-oss-120b', true, 'medium');
      const jsonText = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
      const s = jsonText.indexOf('{');
      const e = jsonText.lastIndexOf('}') + 1;
      if (s === -1 || e <= s) throw new Error('AI doska rejasini qaytarmadi');
      parsedPlan = JSON.parse(jsonText.slice(s, e));
      delete parsedPlan.selfCheck;
    } catch (err) {
      if (pythonAnalysis && pythonAnalysis.matched && pythonAnalysis.fallback_plan) {
        parsedPlan = pythonAnalysis.fallback_plan;
      } else {
        throw err;
      }
    }

    if (pythonAnalysis && pythonAnalysis.matched) {
      try {
        const checked = await callMathWorker({
          action: 'verify',
          plan: parsedPlan,
          analysis: pythonAnalysis,
          expectedCorrect: expectedCorrect || pythonAnalysis.verified_answer || ''
        }, vercelCtx);
        if (checked && checked.ok && checked.plan) {
          parsedPlan = checked.plan;
          if (checked.meta && checked.meta.healed) {
            console.log('[Python Math Verifier] AI xatosi tuzatildi:', checked.meta.reason);
          }
        }
      } catch (verifyErr) {
        console.warn('[Math Verifier Warning]', verifyErr.message);
      }
    }
  }

  const plan = normalizeWhiteboardPlan(parsedPlan, topic);
  if (!process.env.VERCEL && plan.steps?.[0]?.speech) {
    generateTTSBuffer(plan.steps[0].speech, 'uz-UZ-MadinaNeural').catch(() => {});
  }
  return plan;
}

router.post('/whiteboard', auth, async (req, res) => {
  try {
    await consumeAIUsage(req.user._id || req.user.id, 'chat');
    const { topic } = req.body;
    if (!topic || !topic.trim()) return res.status(400).json({ message: 'Mavzu yoki savol kiritilmadi' });
    const cleanTopic = topic.trim();
    const targetLang = req.body.targetLang === 'en' ? 'en' : req.body.targetLang === 'de' || !req.body.targetLang ? 'de' : null;
    if (!targetLang) return res.status(400).json({ message: 'Faqat nemis yoki ingliz tili darsi tanlanishi mumkin.' });
    const level = ['A1', 'A2', 'B1', 'B2'].includes(String(req.body.level).toUpperCase())
      ? String(req.body.level).toUpperCase()
      : 'B2';
    const pythonAnalysis = { matched: false };
    const verifiedBlock = '';

    const germanSystemPrompt = `Sen EduBot'ning sabrli, aniq va jonli nemis tili ustozisan.
O'quvchi savoli yoki dars mavzusi: "${cleanTopic}". Hozirgi daraja: ${level}. C1 pedagogik mahorat bilan o'rgat, lekin mazmunni o'quvchining CEFR darajasiga mosla.

VAZIFANG: Nemis tili mavzusini boshlang'ich o'quvchiga o'zbek tilida aniq, qiziqarli va bosqichma-bosqich o'rgat. Avval qoida, keyin to'g'ri va noto'g'ri misolning sababini ko'rsat, so'ng o'quvchiga tekshirib ko'rish uchun sodda savol ber. Mavzudan chetga chiqma va berilgan darslik faktlariga zid qoida to'qima.

FAQAT quyidagi shakldagi toza JSON qaytar:
{
  "title": "<mavzu nomi>",
  "subject": "Nemis tili",
  "boardType": "concept",
  "steps": [
    {
      "step": 1,
      "stepTitle": "1-qadam: <asosiy qoida>",
      "speech": "<3-5 ta sodda, samimiy o'zbekcha gap. Nemischa har bir so'z, ibora va butun misol jumlani [[DE]]...[[/DE]] bilan o'ra; qolgan izohni sof o'zbekcha ayt.>",
      "subtitle": "<qisqa o'zbekcha xulosa>",
      "boardType": "concept",
      "conceptCards": [{"title":"🎯 Qoida","text":"<qoida va qisqa izoh>"},{"title":"🇩🇪 Misol","text":"<nemischa misol va o'zbekcha tarjima>"}]
    },
    {
      "step": 2,
      "stepTitle": "2-qadam: <misollar tahlili>",
      "speech": "<3-5 ta sodda gap: misolni bo'laklarga ajratib tushuntir, nemischa jumlalarni [[DE]]...[[/DE]] bilan o'ra.>",
      "subtitle": "<eslab qolish uchun qoida>",
      "boardType": "concept",
      "conceptCards": [{"title":"✅ To'g'ri shakl","text":"<nemischa misol + qisqa o'zbekcha izoh>"},{"title":"⚠️ Ko'p uchraydigan xato","text":"<xato va nima uchun xato ekani>"}]
    },
    {
      "step": 3,
      "stepTitle": "3-qadam: <mustahkamlash>",
      "speech": "<3-5 ta sodda gap: bitta yangi misol bilan qoidani mustahkamla, o'quvchini javob yozishga unda; nemischa iboralarni [[DE]]...[[/DE]] bilan o'ra.>",
      "subtitle": "<qisqa yakun>",
      "boardType": "concept",
      "conceptCards": [{"title":"🧠 Yodda tuting","text":"<bitta aniq qoida>"},{"title":"✍️ Sizga savol","text":"<o'quvchiga bitta sodda mashq>"}]
    }
  ],
  "textbook": {
    "title": "<darslik yoki mavzu>",
    "definition": "<aniq va qisqa ta'rif>",
    "theorem": "<mavzuga oid grammatik qoida>",
    "diagramNodes": [{"label":"Qoida","value":"<qisqa qoida>"},{"label":"Misol","value":"<nemischa qisqa misol>"}],
    "diagramHint": "<o'zbekcha bir jumla>"
  },
  "practice": [
    {"level":"oson","levelLabel":"Oson","question":"<qoidaga oid savol, javobi son bilan ifodalansin>","answer":"<son>"},
    {"level":"ortacha","levelLabel":"O'rtacha","question":"<qoidaga oid savol, javobi son bilan ifodalansin>","answer":"<son>"},
    {"level":"qiyin","levelLabel":"Sal qiyinroq","question":"<qoidaga oid savol, javobi son bilan ifodalansin>","answer":"<son>"}
  ]
}

QAT'IY QOIDALAR:
1. Har qadamda o'zbekcha ovozli izoh 3-5 ta to'liq, qisqa gap bo'lsin; samimiy gapir, keraksiz maqtov yoki sun'iy kirishlarni takrorlama.
2. [[DE]] tegi ichida FAQAT haqiqiy nemischa so'z yoki jumla bo'lsin, o'zbekcha tarjima yoki grammatik izohni hech qachon teg ichiga yozma. To'g'ri namuna: "Kesim ikkinchi o'rinda turadi: [[DE]]Heute lernt Maria Deutsch.[[/DE]]. Bu "Bugun Mariya nemis tilini o'rganadi" degani." "2-o'rinda" kabi o'zbekcha ibora, son yoki tarjimani hech qachon tegga o'rama. Nemischa misol esingga kelmasa, tegsiz o'zbekcha izoh ber.
3. "conceptCards" matnida nemischa misol va o'zbekcha tarjima birga ko'rinsin; formulani yoki grammatik qoidani vizual ajrat.
4. Qoidaga to'g'ri kelmaydigan tarjima va mashq yaratma. "practice" javoblari qisqa, aniq son bo'lsin.`;

    const englishSystemPrompt = `Sen EduBot'ning C1 pedagogik mahoratga ega, sabrli ingliz tili ustozisan.
O'quvchi mavzusi: "${cleanTopic}". Hozirgi CEFR darajasi: ${level}. Maqsad: A1 dan B2 gacha o'rgatish va IELTS imtihoniga tayyorlash.
Mavzuni o'zbek tilida aniq, qiziqarli, bosqichma-bosqich tushuntir. Grammar mavzusida qoida, gap tuzilishi, to'g'ri/noto'g'ri misol va sababini ko'rsat; vocabulary mavzusida tabiiy kontekst va tarjima ber. Speech ichidagi inglizcha so'z, ibora va jumlalarni [[EN]]...[[/EN]] tegi bilan belgila, izohni o'zbek tilida ber. IELTS mezonlari yoki rasmiy sertifikat/ballni uydirma.
Faqat toza JSON qaytar:
{
  "title": "<mavzu nomi>",
  "subject": "Ingliz tili",
  "boardType": "concept",
  "steps": [
    {"step":1,"stepTitle":"1-qadam: Asosiy qoida","speech":"<3-5 sodda o'zbekcha gap, inglizcha namunalar [[EN]]...[[/EN]] tegi ichida>","subtitle":"<qisqa qoida>","boardType":"concept","conceptCards":[{"title":"🎯 Qoida","text":"<izoh>"},{"title":"🇬🇧 Misol","text":"<inglizcha misol va o'zbekcha tarjima>"}]},
    {"step":2,"stepTitle":"2-qadam: Misollar va xatolar","speech":"<3-5 sodda o'zbekcha gap, inglizcha namunalar [[EN]] tegida>","subtitle":"<muhim farq>","boardType":"concept","conceptCards":[{"title":"✅ To'g'ri","text":"<misol va sabab>"},{"title":"⚠️ Ko'p uchraydigan xato","text":"<xato va tuzatish>"}]},
    {"step":3,"stepTitle":"3-qadam: Mustahkamlash","speech":"<o'quvchiga bitta til mashqi ber; inglizcha matn [[EN]] tegida>","subtitle":"<yakuniy eslatma>","boardType":"concept","conceptCards":[{"title":"🧠 Yodda tuting","text":"<asosiy xulosa>"},{"title":"✍️ Sizga savol","text":"<ingliz tili bo'yicha savol>"}]}
  ],
  "textbook":{"title":"<mavzu>","definition":"<aniq ta'rif>","theorem":"<til qoidasi>","diagramNodes":[{"label":"Qoida","value":"<qisqa qoida>"},{"label":"Misol","value":"<misol>"}],"diagramHint":"<o'zbekcha izoh>"}
}
Qoidalar: mavzu tanlangan darajaga mos bo'lsin; mashq til o'rganish formatida bo'lsin; boshqa fan so'ralsa, yechim bermay, o'quvchini ingliz tili mavzusiga qaytar.`;

    const systemPrompt = `Sen O'zbekistonning eng bilimli, aniq va tushunarli ustozisan (EduBot Doska Ustoz).
O'quvchi savoli: "${cleanTopic}".${verifiedBlock}

VAZIFANG: Mavzuga 100% mos qilib, har qanday inson eshitib darrov "Ha, juda tushunarli va aniq ekan!" deydigan qilib **3 ta boy, mantiqiy va xatosiz bosqichda** tushuntir.
- Xonalar (birlik=o'ngdan 1-o'rin, o'nlik=o'ngdan 2-o'rin, yuzlik=o'ngdan 3-o'rin, minglik=o'ngdan 4-o'rin!), amallar tartibi, formula va faktlarni avval "selfCheck" maydonida donalab tekshir!
- Doskadagi kartochkalar ("lines") **YIRIK, KO'RGAZMALI va O'Z-O'ZINI TUSHUNTIRADIGAN** bo'lsin (quruq javob emas, qanday chiqishini ko'rsat: masalan, yoyilma, formula, bosqichma-bosqich tenglik).
- Ovozli tushuntirish ("speech") esa **CHUQUR, JONLI va ODDIY** (har qadamda 4–6 ta to'liq o'zbekcha gap) bo'lsin: qoidaning sababini, yodda tutish sirini, har bir hisobni, 2 ta to'g'ri o'xshash misolni va tekshirishni batafsil ayt!

JAVOB FORMATI (FAQAT toza JSON):
{
  "selfCheck": "<avval hisobni, xona pozitsiyasini o'ngdan 1-birlik..4-minglik tartibida va 2 ta o'xshash misolning javobini 100% tekshirib yoz>",
  "title": "<mavzu va savolning aniq nomi>",
  "subject": "<aniq fan nomi>",
  "boardType": "equation",
  "steps": [
    {
      "step": 1,
      "stepTitle": "1-qadam: Mavzu mohiyati va oltin qoida",
      "speech": "<4-5 ta to'liq, sodda va aniq gap: salomlashish, bu savol qaysi mavzuga oidligini aytish, nega bu qoida shunday ishlashini hayotiy yoki oddiy tilda tushuntirish, yodda tutish sirini va berilgan kattaliklarni izohlash>",
      "subtitle": "<qisqa oltin qoida>",
      "lines": [
        "Berilgan: <savol va aniq kattaliklar>",
        "Oltin qoida: <odam darrov tushunadigan aniq qoida>",
        "Formula / Kalit: <aniq formula yoki sanash tartibi>"
      ]
    },
    {
      "step": 2,
      "stepTitle": "2-qadam: Qadam-baqadam yechim va o'xshash misollar",
      "speech": "<5-6 ta to'liq gap: avval asosiy savolni hech bir qadamni tashlab ketmay hisoblash, har bir raqam/had nima ekanini aytish, so'ngra mavzuni mustahkamlash uchun 2 ta boshqa ANIQ tekshirilgan o'xshash misolni ham to'liq yechib tushuntirish>",
      "subtitle": "<asosiy hisob va 2 ta o'xshash misol>",
      "lines": [
        "Asosiy tahlil: <qadam-baqadam ko'rgazmali yoyilma/hisob>",
        "1-o'xshash misol: <xuddi shu mavzudan aniq 1-misol va isboti>",
        "2-o'xshash misol: <xuddi shu mavzudan aniq 2-misol va isboti>",
        "To'g'ri natija: <topilgan aniq natija> ✅"
      ]
    },
    {
      "step": 3,
      "stepTitle": "3-qadam: Teskari tekshirish, eslatma va yakuniy javob",
      "speech": "<3-4 ta to'liq gap: natijani teskari amal yoki shart bilan tekshirib isbotlash, eng ko'p uchraydigan chalg'ituvchi xatodan ogohlantirish va yakuniy javobni e'lon qilish>",
      "subtitle": "<tekshirish va yakuniy javob>",
      "lines": [
        "Tekshirish: <teskari amal bilan aniq isbot ✅>",
        "Eslab qoling: <mavzu bo'yicha eng muhim xulosa>",
        "Yakuniy javob: <aniq javob> ✅"
      ],
      "resultBox": "🎯 Javob: <aniq yakuniy javob> ✅"
    }
  ],
  "textbook": {
    "title": "<O'zbekiston maktab darsligi (5-9-sinf) mavzusi>",
    "definition": "<darslikdagi aniq ta'rif: ... deb ataladi>",
    "theorem": "<darslikdagi asosiy teorema, qoida yoki formula>",
    "diagramNodes": [
      {"label": "<1-tushuncha/qadam>", "value": "<aniq formula yoki qiymat>"},
      {"label": "<2-tushuncha/qadam>", "value": "<aniq formula yoki qiymat>"},
      {"label": "<xulosa/natija>", "value": "<aniq qoida>"}
    ],
    "diagramHint": "<diagramma qanday ishlashini 1 gapda tushuntirish>"
  },
  "practice": [
    {"level": "oson", "levelLabel": "Oson", "question": "<mavzuga oid sodda hisoblash misoli>", "answer": "<FAQAT RAQAM, masalan 12>"},
    {"level": "ortacha", "levelLabel": "O'rtacha", "question": "<mavzuga oid o'rtacha qiyinlikdagi misol>", "answer": "<FAQAT RAQAM>"},
    {"level": "qiyin", "levelLabel": "Sal qiyinroq", "question": "<mavzuga oid biroz murakkabroq amaliy misol>", "answer": "<FAQAT RAQAM>"}
  ]
}

QAT'IY QOIDALAR:
1. O'xshash misollarning har bir raqamini "selfCheck" da albatta tekshir — noto'g'ri misol yozma!
2. Formuladagi har bir son *nima uchun* shunday olinganini oddiy tilda izohla (masalan: nima uchun 5-1=4 qo'shilishi, nima uchun o'ngdan sanash).
3. Raqamlar ro'yxatini DOIM bo'sh joy va vergul bilan yoz («12, 13, 14, 15, 16» — hech qachon «12,13» qilib yopishtirma!), «Misol1» emas «1-misol:» deb yoz.
4. "speech" qisqa bo'lmasin — har qadamda 4–6 ta to'liq, mantiqiy, tushunarli gap yoz.
5. Katta sonlarni "100 va 80" deb bo'lma, to'liq son yoz (180). Shablon so'zlar yozma.
6. "practice" dagi BARCHA 3 ta javob ("answer") FAQAT sof son/raqam bo'lishi shart (masalan "15", "-4", "3.5" — hech qanday harf, birlik yoki so'z yozma!), osondan sal qiyinroqqacha tartiblansin va o'zing tekshirib aniq to'g'ri qiymat yoz!
7. "textbook" bo'limida O'zbekiston maktab darsliklaridagi (Algebra, Geometriya, Matematika) haqiqiy va aniq ta'rif hamda teorema/qoidani yoz!
8. AGAR savol NEMIS TILI (Deutsch, S. Saidov grammatikasi, artikl, fe'l, kelishik, zamon, gap tuzilishi) haqida bo'lsa: "boardType": "concept" va "conceptCards" ishlat; "speech" ichidagi HAR BIR nemischa so'z, ibora yoki misol gapni [[DE]]...[[/DE]] tegi bilan o'ra (masalan: "Misol: [[DE]]Der Schüler lernt fleißig.[[/DE]] — bu yerda kesim 2-o'rinda"), shunda nemis diktori sof nemischa talaffuzda o'qiydi! "lines", "subtitle" va "conceptCards" ga [[DE]] qo'yma.`;

    const activeSystemPrompt = targetLang === 'de' ? germanSystemPrompt : englishSystemPrompt;
    const userPrompt = targetLang === 'de'
      ? `"${cleanTopic}" nemis tili mavzusini yuqoridagi JSON shaklida o'rgatuvchi, uch bosqichli jonli dars qilib tuz.`
      : `"${cleanTopic}" mavzusini ${level} darajasidagi ingliz tili o'quvchisiga mos uch bosqichli dars qilib tuz.`;

    const plan = await buildVerifiedWhiteboardResponse([
      { role: 'system', content: activeSystemPrompt },
      { role: 'user', content: userPrompt }
    ], cleanTopic, '', pythonAnalysis, null);

    res.json({ success: true, plan });
  } catch (err) {
    console.error('Whiteboard generation error:', err.message);
    res.status(500).json({ message: 'Doska rejasini yaratishda xato: ' + err.message });
  }
});

// ===== SOLVE MISTAKE ON WHITEBOARD WITH PYTHON-VERIFIED ACCURACY & DEEP EXPLANATION =====
router.post('/solve-mistake', auth, async (req, res) => {
  try {
    const { question, userAns, correctAns, options, explanation, courseName, lessonName } = req.body;
    if (!question || !question.trim()) return res.status(400).json({ message: 'Savol matni kiritilmadi' });

    const vercelCtx = { req };
    const pythonAnalysis = await callMathWorker({
      action: 'analyze',
      question,
      userAns: userAns || '',
      correctAns: correctAns || '',
      options: options || [],
      courseName: courseName || '',
      lessonName: lessonName || ''
    }, vercelCtx).catch(() => ({ matched: false }));

    const verifiedBlock = pythonAnalysis.matched && pythonAnalysis.prompt_facts
      ? `\n\n${pythonAnalysis.prompt_facts}\nYuqoridagi Python hisob faktlari va o'xshash misollar 100% tasdiqlangan — raqamlarni, xona o'rinlarini va misollarni AYNAN shu asosda yoz!\n`
      : '';

    const systemPrompt = `Sen O'zbekistonning eng kuchli, aniq va samimiy ustozisan (EduBot Doska Ustoz).
O'quvchi testda xato qildi:
Savol: "${question}"
Variantlar: ${(options || []).join(', ')}
O'quvchi belgilagan xato variant: "${userAns || ''}"
To'g'ri belgilash kerak bo'lgan variant: "${correctAns || ''}"
Mavzu: "${courseName || ''} — ${lessonName || ''}" | Izoh: "${explanation || ''}"${verifiedBlock}

VAZIFANG: Aynan "${lessonName || courseName || 'shu mavzu'}" mavzusiga 100% mos qilib, har bir odam eshitib "Ha, endi juda zo'r tushundim!" deydigan qilib **xatosiz, sodda va ko'rgazmali** tushuntir.
- Xona birliklarida xato qilma: O'NGDAN CHAPGA — 1-o'rin birlik, 2-o'rin o'nlik, 3-o'rin yuzlik, 4-o'rin minglik!
- Formuladagi har bir son *qaerdan kelganini va nima uchun* shunday qo'shilishini tushuntir (masalan, 5 ta ketma-ket sondan 1-si berilgani uchun yana 5-1=4 qadam yurish).
- Sonlar qatorini doim bo'sh joy bilan yoz («12, 13, 14, 15, 16» — «12,13» qilib yopishtirma!), «Misol1» emas «1-misol:» deb yoz.
- Doskadagi kartochkalar ("lines") **ko'rgazmali bo'lsin**: son yoyilmasi, qadam-baqadam almashtirish yoki sabab-oqibatni aniq ko'rsat.
- Ovozli tushuntirish ("speech") esa **har qadamda 4–6 ta to'liq, jonli, samimiy gap** bo'lsin: qoidaning asl sababini, yodda tutish usulini, asosiy yechimni, 2 ta to'g'ri o'xshash misolni va "${userAns || ''}" dagi chalg'ituvchi xatoni tushuntirib "${correctAns || ''}" ni isbotla!

Faqat toza JSON:
{
  "selfCheck": "<avval hisobni, xona o'rinlarini o'ngdan chapga (1-birlik..4-minglik) va 2 ta o'xshash misolni 100% tekshirib yoz>",
  "title": "${lessonName || 'Xato tahlili'}: Mavzu bo'yicha aniq tushuntirish",
  "subject": "${courseName || 'Matematika'}",
  "boardType": "equation",
  "steps": [
    {
      "step": 1,
      "stepTitle": "1-qadam: Mavzu qoidasi va savol tahlili",
      "speech": "<4-5 ta to'liq, sodda va aniq gap: salomlashish, bu savol '${lessonName || courseName}' mavzusiga oid ekanini aytish, mavzuning asosiy qoidasi nega shunday ishlashini va oson eslab qolish yo'lini tushuntirish hamda savolda nima so'ralganini aniqlash>",
      "subtitle": "<mavzu qoidasi va eslab qolish kaliti>",
      "lines": [
        {"label": "Savol:", "text": "<savolning aniq matni>", "highlight": true},
        {"label": "Oltin qoida:", "text": "<${lessonName || 'mavzu'} ga mos aniq, tushunarli qoida>", "highlight": true},
        {"label": "Variantlar:", "text": "${(options || []).slice(0, 4).join(' | ')}"}
      ]
    },
    {
      "step": 2,
      "stepTitle": "2-qadam: Aniq yechish va o'xshash misollar",
      "speech": "<5-6 ta to'liq sodda gap: avval shu savolni hech bir qadamni sakramay hisoblab yechish (yoyilma yoki formula bilan), keyin mavzuni to'liq mustahkamlash uchun 2 ta ANIQ tekshirilgan o'xshash misolni ham qanday yechilishini og'zaki batafsil tushuntirish>",
      "subtitle": "<ko'rgazmali yechim va 2 ta o'xshash misol>",
      "lines": [
        {"label": "Asosiy tahlil:", "text": "<aniq yoyilma / bosqichma-bosqich yechim>", "highlight": true},
        {"label": "1-o'xshash misol:", "text": "<tekshirilgan 1-misol va javobi>"},
        {"label": "2-o'xshash misol:", "text": "<tekshirilgan 2-misol va javobi>"},
        {"label": "To'g'ri natija:", "text": "${correctAns || ''} ✅", "type": "result"}
      ]
    },
    {
      "step": 3,
      "stepTitle": "3-qadam: Xato tahlili, tekshirish va to'g'ri belgilash",
      "speech": "<4-5 ta to'liq sodda gap: o'quvchi tanlagan '${userAns || ''}' javobi nega noto'g'ri ekanini va ko'pchilik qayerda adashishini samimiy tushuntirish, to'g'ri natijani teskari yo'l bilan tekshirish va aynan '${correctAns || ''}' ni belgilash kerakligini isbotlash>",
      "subtitle": "Belgilash kerak: ${correctAns || ''} ✅",
      "lines": [
        {"label": "Siz belgilagan (xato):", "text": "❌ ${userAns || ''} — <nega xato ekani>", "type": "wrong"},
        {"label": "Tekshirish / Sabab:", "text": "<qoida bo'yicha aniq isbot ✅>"},
        {"label": "Belgilash kerak:", "text": "✅ ${correctAns || ''}", "type": "result"}
      ],
      "resultBox": "🎯 Shuni belgilang: ${correctAns || ''} ✅"
    }
  ],
  "textbook": {
    "title": "<O'zbekiston maktab darsligi (5-9-sinf) bo'yicha mavzu nomi>",
    "definition": "<darslikdagi aniq ta'rif>",
    "theorem": "<darslikdagi asosiy teorema, formula yoki oltin qoida>",
    "diagramNodes": [
      {"label": "<1-tushuncha>", "value": "<formula/qiymat>"},
      {"label": "<2-tushuncha>", "value": "<formula/qiymat>"},
      {"label": "<xulosa>", "value": "<natija qoidasi>"}
    ],
    "diagramHint": "<diagramma bo'yicha qisqa izoh>"
  },
  "practice": [
    {"level": "oson", "levelLabel": "Oson", "question": "<mavzuga mos oson raqamli misol>", "answer": "<FAQAT RAQAM>"},
    {"level": "ortacha", "levelLabel": "O'rtacha", "question": "<o'rtacha qiyinlikdagi misol>", "answer": "<FAQAT RAQAM>"},
    {"level": "qiyin", "levelLabel": "Sal qiyinroq", "question": "<sal qiyinroq amaliy misol>", "answer": "<FAQAT RAQAM>"}
  ]
}
ESLATMA: "practice" dagi barcha 3 ta "answer" FAQAT sof son/raqam bo'lishi shart (masalan "14", "-3", "2.5" — harf/birlik yozilmasin!), "textbook" esa maktab darsliklaridagi aniq ta'rif va teoremaga tayansin.`;

    const plan = await buildVerifiedWhiteboardResponse([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `"${question}" (${lessonName || courseName || ''}) savolini avval selfCheck da aniq hisoblab, keyin batafsil tushunarli ovozli nutq, ko'rgazmali kartochkalar, 2 ta to'g'ri o'xshash misol va qaysini belgilash ko'rsatmasi bilan JSON tuz.` }
    ], question, correctAns || '', pythonAnalysis, vercelCtx);

    res.json({ success: true, plan });
  } catch (err) {
    console.error('Solve mistake AI error:', err.message);
    res.status(500).json({ message: 'Xato tahlilini yaratishda xatolik: ' + err.message });
  }
});

// ===== PERSISTENT PYTHON JSON-LINE WORKER FACTORY (Math Verifier & Neural TTS) =====
function createJsonLineWorker(scriptPath, label, defaultTimeoutMs = 15000) {
  let proc = null;
  let lineBuf = '';
  let reqSeq = 0;
  const pending = new Map();

  function failAll(reasonErr) {
    for (const [id, cb] of pending.entries()) {
      clearTimeout(cb.timer);
      cb.reject(reasonErr);
      pending.delete(id);
    }
  }

  function ensure() {
    if (proc && !proc.killed && proc.exitCode === null) return proc;
    const pyExe = resolvePythonExecutable();
    const args = pyExe === 'py' ? ['-3', '-u', scriptPath, '--worker'] : ['-u', scriptPath, '--worker'];
    const child = spawn(pyExe, args, {
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    lineBuf = '';

    child.stdout.on('data', (chunk) => {
      lineBuf += chunk.toString('utf8');
      let nlIdx;
      while ((nlIdx = lineBuf.indexOf('\n')) !== -1) {
        const line = lineBuf.slice(0, nlIdx).trim();
        lineBuf = lineBuf.slice(nlIdx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          const cb = pending.get(msg.id);
          if (!cb) continue;
          pending.delete(msg.id);
          clearTimeout(cb.timer);
          if (msg.ok) cb.resolve(msg);
          else cb.reject(new Error(msg.error || `${label} xatosi`));
        } catch (e) {
          console.warn(`[${label} Parse Warning]`, e.message);
        }
      }
    });

    child.stderr.on('data', (d) => {
      const msg = d.toString('utf8').trim();
      if (msg) console.warn(`[${label} Notice]`, msg);
    });

    child.on('close', (code) => {
      if (proc === child) proc = null;
      failAll(new Error(`${label} to'xtadi (kod ${code})`));
    });

    child.on('error', (err) => {
      if (proc === child) proc = null;
      failAll(err);
    });

    proc = child;
    return child;
  }

  function call(payload, timeoutMs = defaultTimeoutMs) {
    return new Promise((resolve, reject) => {
      const child = ensure();
      const id = ++reqSeq;
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`${label} javobi kechikdi`));
        }
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(JSON.stringify({ ...payload, id }) + '\n', 'utf8');
      } catch (e) {
        clearTimeout(timer);
        pending.delete(id);
        reject(e);
      }
    });
  }

  return { ensure, call };
}

const mathWorker = createJsonLineWorker(path.join(__dirname, '../services/math_verifier.py'), 'Python Math Verifier', 4000);
const ttsWorkerClient = createJsonLineWorker(path.join(__dirname, '../services/tts.py'), 'Python TTS Worker', 15000);

async function callMathWorker(payload, vercelCtx = null) {
  // Public Python /api/ai/math olib tashlandi (auth bypass). Local/worker yoki soft-fail.
  try {
    const resp = await mathWorker.call(payload, 4000);
    return payload.action === 'analyze' ? (resp.result || { matched: false }) : resp;
  } catch (_) {
    return payload.action === 'analyze' ? { matched: false } : { ok: false };
  }
}

async function callTTSWorker(text, voice, rate = '+0%', pitch = '+0Hz') {
  const msg = await ttsWorkerClient.call({ text, voice, rate, pitch }, 15000);
  if (!msg.audio_b64) throw new Error('TTS worker bo\'sh audio qaytardi');
  return Buffer.from(msg.audio_b64, 'base64');
}

function spawnOneshotTTS(text, voice, rate = '+0%', pitch = '+0Hz') {
  return new Promise((resolve, reject) => {
    const pyScript = path.join(__dirname, '../services/tts.py');
    const pyExe = resolvePythonExecutable();
    const args = pyExe === 'py' ? ['-3', pyScript] : [pyScript];
    const py = spawn(pyExe, args, {
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    });
    const chunks = [];
    let errOutput = '';

    py.stdout.on('data', chunk => chunks.push(chunk));
    py.stderr.on('data', d => errOutput += d.toString('utf8'));
    py.on('close', code => {
      if (code === 0 && chunks.length > 0) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(errOutput || 'TTS audio generatsiya qilib bo\'lmadi'));
      }
    });
    py.on('error', reject);
    py.stdin.write(JSON.stringify({ text, voice, rate, pitch }), 'utf8');
    py.stdin.end();
  });
}

function resolveTtsRate(voice, rate) {
  if (rate && /^[+-]\d{1,2}%$/.test(rate)) return rate;
  const low = String(voice || '').toLowerCase();
  if (low.startsWith('uz-')) return '+8%';
  if (low.startsWith('de-')) return '-4%';
  return '+0%';
}

function pcm16ToWavBuffer(pcmBuf, sampleRate = 24000, channels = 1) {
  const dataSize = pcmBuf.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuf]);
}

async function geminiGenerateTTSBuffer(text, voice = 'uz-UZ-SardorNeural') {
  const gemKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!gemKey) throw new Error('GEMINI_API_KEY mavjud emas');
  const clean = String(text || '').replace(/\[\[\/?(?:DE|EN|TARGET)\]\]/gi, ' ').trim();
  if (!clean) throw new Error('Matn bo\'sh');
  const isMale = /sardor|conrad|andrew|brian/i.test(String(voice || ''));
  const gemVoice = isMale ? 'Charon' : 'Zephyr';
  const bodyStr = JSON.stringify({
    contents: [{ parts: [{ text: clean }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: gemVoice } } }
    }
  });
  let lastErr = null;
  for (const model of ['gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview']) {
    try {
      const buf = await new Promise((resolve, reject) => {
        const req = https.request({
          hostname: 'generativelanguage.googleapis.com',
          path: `/v1beta/models/${model}:generateContent?key=${encodeURIComponent(gemKey)}`,
          method: 'POST',
          agent: keepAliveAgent,
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
        }, (gRes) => {
          let data = '';
          gRes.on('data', c => data += c);
          gRes.on('end', () => {
            try {
              const p = JSON.parse(data);
              if (gRes.statusCode < 200 || gRes.statusCode >= 300) {
                return reject(new Error(p.error?.message || `Gemini TTS HTTP ${gRes.statusCode}`));
              }
              const inline = p.candidates?.[0]?.content?.parts?.[0]?.inlineData;
              if (!inline || !inline.data) return reject(new Error('Gemini TTS bo\'sh audio qaytardi'));
              const rawBuf = Buffer.from(inline.data, 'base64');
              const isWav = rawBuf.length >= 4 && rawBuf.toString('ascii', 0, 4) === 'RIFF';
              resolve(isWav ? rawBuf : pcm16ToWavBuffer(rawBuf, 24000, 1));
            } catch (e) { reject(e); }
          });
        });
        req.setTimeout(14000, () => req.destroy(new Error('Gemini TTS javobi kechikdi')));
        req.on('error', reject);
        req.write(bodyStr);
        req.end();
      });
      return buf;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Gemini TTS xatosi');
}

function generateTTSBuffer(text, voice = 'uz-UZ-MadinaNeural', rate = '', pitch = '+0Hz') {
  const cleanText = String(text || '').trim();
  if (!cleanText) return Promise.reject(new Error('Matn kiritilmadi'));

  const safeRate = resolveTtsRate(voice, rate);
  const safePitch = /^[+-]\d{1,2}Hz$/.test(pitch) ? pitch : '+0Hz';
  const cacheKey = `${voice}_${safeRate}_${safePitch}_${crypto.createHash('md5').update(cleanText).digest('hex')}`;

  if (ttsCache.has(cacheKey)) {
    return Promise.resolve(ttsCache.get(cacheKey));
  }
  if (pendingTtsMap.has(cacheKey)) {
    return pendingTtsMap.get(cacheKey);
  }

  const job = (async () => {
    let audioBuf;
    try {
      audioBuf = await callTTSWorker(cleanText, voice, safeRate, safePitch);
    } catch (workerErr) {
      try {
        audioBuf = await spawnOneshotTTS(cleanText, voice, safeRate, safePitch);
      } catch (oneshotErr) {
        audioBuf = await geminiGenerateTTSBuffer(cleanText, voice);
      }
    }

    if (ttsCache.size >= 600) {
      const firstKey = ttsCache.keys().next().value;
      ttsCache.delete(firstKey);
    }
    ttsCache.set(cacheKey, audioBuf);
    return audioBuf;
  })().finally(() => {
    pendingTtsMap.delete(cacheKey);
  });

  pendingTtsMap.set(cacheKey, job);
  return job;
}

// Prewarm Python workers & preset lessons audio cache in local mode (skip in Vercel serverless)
if (!process.env.VERCEL) {
  setTimeout(async () => {
    try { mathWorker.ensure(); } catch (e) {}
    try { ttsWorkerClient.ensure(); } catch (e) {}
    const commonTexts = [
      "Salom! Bugun y teng x kvadrat funksiyasining grafigini birgalikda chizamiz.",
      "Bu nuqtalarni silliq egri chiziq bilan tutashtirsak, grafik hosil bo'ladi. U parabola deb ataladi.",
      "Salom! Bugun nemis tilida oddiy gap — ya'ni Der einfache Satz mavzusini darslik bo'yicha o'rganamiz. Nemis tilida oddiy gap faqat bitta kesimga ega bo'lgan va tugal fikr ifodalovchi gapdir. Uning minimal o'zagi Ega — ya'ni Subjekt va Kesim — ya'ni Prädikatdan iborat!"
    ];
    for (const t of commonTexts) {
      try {
        await generateTTSBuffer(t, 'uz-UZ-MadinaNeural');
      } catch (e) {}
    }
  }, 1500);
}

router.get('/tts', auth, async (req, res) => {
  const text = (req.query.text || '').trim();
  const voice = req.query.voice || 'uz-UZ-MadinaNeural';
  const rate = req.query.rate || '';
  const pitch = req.query.pitch || '+0Hz';
  if (!text) return res.status(400).send('Matn kiritilmadi');

  try {
    await consumeAIUsage(req.user._id || req.user.id, 'tts');
    const audioBuf = await generateTTSBuffer(text, voice, rate, pitch);
    const isWav = Buffer.isBuffer(audioBuf) && audioBuf.length >= 4 && audioBuf.toString('ascii', 0, 4) === 'RIFF';
    res.setHeader('Content-Type', isWav ? 'audio/wav' : 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.send(audioBuf);
  } catch (err) {
    if (err.message && err.message.includes('limiti')) {
      return res.status(429).json({ error: err.message });
    }
    const isNetworkErr = /getaddrinfo|Cannot connect|ETIMEDOUT|ENOTFOUND/i.test(err.message);
    if (isNetworkErr) {
      console.warn('[TTS Route Notice] Ovoz vaqtincha yuklanmadi (Internet/DNS uzilishi):', err.message);
    } else {
      console.error('[TTS Route Error]', err.message);
    }
    res.status(503).json({ error: 'TTS ovoz xizmatiga ulanib bo\'lmadi (Internet yoki DNS uzilishi)' });
  }
});

router.post('/tts', auth, async (req, res) => {
  const text = (req.body.text || '').trim();
  const voice = req.body.voice || 'uz-UZ-MadinaNeural';
  const rate = req.body.rate || '';
  const pitch = req.body.pitch || '+0Hz';
  if (!text) return res.status(400).json({ message: 'Matn kiritilmadi' });

  try {
    await consumeAIUsage(req.user._id || req.user.id, 'tts');
    const audioBuf = await generateTTSBuffer(text, voice, rate, pitch);
    const isWav = Buffer.isBuffer(audioBuf) && audioBuf.length >= 4 && audioBuf.toString('ascii', 0, 4) === 'RIFF';
    res.setHeader('Content-Type', isWav ? 'audio/wav' : 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.send(audioBuf);
  } catch (err) {
    if (err.message && err.message.includes('limiti')) {
      return res.status(429).json({ message: err.message });
    }
    res.status(500).json({ message: err.message });
  }
});

// ===== PRO VOICE CHAT: OVOZ -> MATN -> AI -> OVOZ (bir so'rovda to'liq pipeline) =====
router.post('/voice-chat', express.raw({ type: '*/*', limit: '12mb' }), auth, async (req, res) => {
  try {
    await consumeAIUsage(req.user._id, 'chat');

    const audioBuf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!audioBuf || audioBuf.length < 400) {
      return res.status(400).json({ message: 'Audio yuborilmadi yoki juda qisqa.' });
    }

    // ---------- 1-QADAM: OVOZNI MATNGA AYLANTRISH (Groq Whisper -> Gemini STT fallback) ----------
    const sttRes = await transcribeAudioBuffer(audioBuf, req.headers['content-type'], 'uz');
    const userText = String((sttRes && sttRes.text) || '').trim();

    if (!userText) {
      return res.json({
        success: true,
        userText: '',
        aiText: "Afsus, hech nima eshitilmadi. Iltimos, mikrofonga yaqinroq gapiring va qaytadan urinib ko'ring.",
        audio: null,
        audioMime: 'audio/mpeg'
      });
    }

    // ---------- 2-QADAM: AI JAVOB (Groq LLM) ----------
    const sys = `Sen EduBot AI - professional o'quvchi yordachisiz. Foydalanuvchi siz bilan ovoz bilan muloqot qilmoqda.\nQoidalar:\n1. Javobni FAQAT toza, qisqa va aniq o'zbek tilida yoz (maksimal 200 so'z).\n2. Markdown belgilarini (* ** # _ ~) ISHLATMA.\n3. Samimiy, doslugan va yordamchi uslubda bo'lsin.\n4. Agar foydalanuvchi savol bo'rsa - batafsil, lekin oson tushunilirda javob ber.\n5. Javob eshitilishi qulay bo'lsin (juda uzun bo'lmasin).`;
    const aiReply = await callGroq(
      [
        { role: 'system', content: sys },
        { role: 'user', content: userText }
      ],
      1200,
      0.5,
      'openai/gpt-oss-120b'
    );
    const aiText = sanitizeAiResponse(aiReply);

    // ---------- 2.5-QADAM: AI O'ZINI TAHLIL QILADI VA TO'G'RILADI (Self-Correction) ----------
    // AI o'z javobini qayta tekshiradi, xatolarni aniqlaydi va kuchliroq, aniqroq versiyasini yozadi
    let correctedAiText = aiText;
    let correctionNote = '';
    try {
      const correctionSys = `Sen EduBot AI - o'z javobingizni kritik tahlil qiluvchi professional redaktor-is.\nFoydalanuvchi siz bilan ovoz bilan muloqot qilmoqda, shuning uchun javob:\n- FAQAT toza o'zbek tilida bo'lishi kerak (maksimal 200 so'z).\n- Markdown belgilarini (* ** # _ ~) ISHLATMA.\n- Samimiy, qisqa, aniq va eshitilishi qulay bo'lishi kerak.\n- Xato, noto'g'ri yoki etilmagan qismlar bo'lsa - ulani to'g'rilab, aniqlash kerak.\n- Agar asosiy javob allaqachon to'g'ri bo'lsa - uni o'zgarmasdan qaytarishingiz mumkin.\n\nVAZIFA: Quyidagi AI javobini o'zingiz tahlil qiling. Agar xato yoki kamqarilgan qism topilsa, uni to'g'irang va yakuniy aniq javobni yozing. Faqat yakuniy javobni yozing, izoh yoki qismnoma qo'shma.`;
      const correctionReply = await callGroq(
        [
          { role: 'system', content: correctionSys },
          { role: 'user', content: `Foydalanuvchining xabari: "${userText}"\n\nAIning boshiqchi javobi: "${aiText}"\n\nYuqoridagi AI javobini tahlil qilib, xatolarini to'g'rilab, yakuniy aniq versiyasini faqat toza matn sifatida qaytar.` }
        ],
        1200,
        0.3,
        'openai/gpt-oss-120b'
      );
      correctedAiText = sanitizeAiResponse(correctionReply);
      if (correctedAiText && correctedAiText !== aiText) {
        correctionNote = ' (AI o’zini to‘g’irdi)';
      }
    } catch (corrErr) {
      console.warn('[Voice-Chat Self-Correction]', corrErr.message);
      // Agar self-correction xatosa bo'lsa - boshiqchi javobdan foydalanamiz
      correctedAiText = aiText;
    }

    // ---------- 3-QADAM: JAVOBNI OVOZGA AYLANTRISH (TTS) ----------
    let audioBase64 = null;
    try {
      const ttsBuf = await generateTTSBuffer(correctedAiText, 'uz-UZ-MadinaNeural');
      if (ttsBuf && Buffer.isBuffer(ttsBuf)) {
        audioBase64 = ttsBuf.toString('base64');
      }
    } catch (ttsErr) {
      console.warn('[Voice-Chat TTS]', ttsErr.message);
    }

    res.json({
      success: true,
      userText,
      aiText: correctedAiText,
      rawAiText: aiText,
      correctionNote,
      audio: audioBase64,
      audioMime: 'audio/mpeg'
    });

  } catch (err) {
    console.error('[Voice-Chat Error]', err.message);
    res.status(500).json({ message: 'Ovozli suhbat xatosi: ' + err.message });
  }
});

// ===== NEMISCHA OVZLI SUHBAT: DEUTSCH STT -> TO'GIRILAISH -> AI JAVOB -> DEUTSCH TTS =====
router.post('/deutsch-voice-chat', express.raw({ type: '*/*', limit: '12mb' }), auth, async (req, res) => {
  try {
    await consumeAIUsage(req.user._id || req.user.id, 'chat');
    const audioBuf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!audioBuf || audioBuf.length < 400) {
      return res.status(400).json({ message: 'Audio yuborilmadi yoki juda qisqa.' });
    }

    // ---------- 1-QADAM: NEMISCHA OVZNI MATNGA AYLANTRISH (Groq Whisper -> Gemini STT fallback) ----------
    const sttResDe = await transcribeAudioBuffer(audioBuf, req.headers['content-type'], 'de');
    const userTextDe = String((sttResDe && sttResDe.text) || '').trim();

    if (!userTextDe) {
      return res.json({
        success: true,
        userTextDe: '',
        correctedDe: '',
        aiTextDe: "Afsus, hech nima eshitilmadi. Iltimos, mikrofonga yaqinroq nemischa gapiring va qaytadan urinib ko'ring.",
        audio: null,
        audioMime: 'audio/mpeg'
      });
    }

    // ---------- 2-QADAM: NEMISCHA TO'GIRILAVCHI + AI JAVOB (Groq) ----------
    const sysDe = `Du bist eine freundliche, geduldige Deutsch-Lehrerin (EduBot). Der Lernende spricht mit dir auf Deutsch.\n\nREGELN:\n1. Antworte AUSSCHLIESSLICH auf Deutsch.\n2. Schreibe den Satz des Lernenden EXAKT so, wie er gesagt wurde — verändere, übersetze oder formuliere ihn NICHT um. Korrigiere NUR tatsächliche Grammatikfehler sanft und gib den korrigierten Satz separat aus. Wenn der Satz richtig ist, schreibe 'Keine Korrektur nötig.'\n3. Deine Antwort soll kurz, natürlich und verständlich sein (max. 3-4 Sätze).\n4. Stelle am Ende immer eine einfache Frage auf Deutsch, damit das Gespräch weitergeht.\n5. Kein Markdown, keine Sternchen, keine Hashtags.\n\nFORMAT (nur reiner Text):\nKorrektur: <korrigierter Satz des Lernenden oder 'Keine Korrektur nötig.'>\nLehrer: <deine deutsche Antwort mit einer Frage am Ende>`;

    const aiReplyDe = await callGroq(
      [
        { role: 'system', content: sysDe },
        { role: 'user', content: `Lernender sagt: "${userTextDe}"` }
      ],
      1000,
      0.4,
      'openai/gpt-oss-120b'
    );
    const rawReplyDe = sanitizeAiResponse(aiReplyDe);

    // Parse Korrektur und Lehrer
    let correctedDe = '';
    let aiTextDe = rawReplyDe;
    let hasCorrection = false;
    const korrIdx = rawReplyDe.indexOf('Korrektur:');
    const lehrerIdx = rawReplyDe.indexOf('Lehrer:');
    if (korrIdx !== -1 && lehrerIdx !== -1) {
      correctedDe = rawReplyDe.slice(korrIdx + 10, lehrerIdx).trim();
      aiTextDe = rawReplyDe.slice(lehrerIdx + 8).trim();
      const korrekturLower = correctedDe.toLowerCase();
      if (korrekturLower && !korrekturLower.includes('keine korrektur nötig') && !korrekturLower.includes('keine fehler')) {
        hasCorrection = true;
      }
    } else if (lehrerIdx !== -1) {
      aiTextDe = rawReplyDe.slice(lehrerIdx + 8).trim();
    }

    // ---------- 3-QADAM: NEMISCHA JAVOBNI OVZGA AYLANTRISH (TTS de-DE-KatjaNeural) ----------
    let audioBase64 = null;
    try {
      const ttsBuf = await generateTTSBuffer(aiTextDe, 'de-DE-KatjaNeural');
      if (ttsBuf && Buffer.isBuffer(ttsBuf)) {
        audioBase64 = ttsBuf.toString('base64');
      }
    } catch (ttsErr) {
      console.warn('[Deutsch Voice-Chat TTS]', ttsErr.message);
    }

    res.json({
      success: true,
      userTextDe,
      correctedDe: correctedDe || 'Keine Korrektur nötig.',
      hasCorrection,
      aiTextDe,
      audio: audioBase64,
      audioMime: 'audio/mpeg'
    });

  } catch (err) {
    console.error('[Deutsch Voice-Chat Error]', err.message);
    res.status(500).json({ message: 'Nemishcha ovozli suhbat xatosi: ' + err.message });
  }
});

module.exports = router;
