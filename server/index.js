require('dotenv').config();
const express       = require('express');
const mongoose      = require('mongoose');
const cors          = require('cors');
const helmet        = require('helmet');
const rateLimit     = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');
const xss           = require('xss-clean');
const path          = require('path');

const compression = require('compression');

const app = express();
app.set('trust proxy', 1);
app.use(compression());

mongoose.set('bufferCommands', false);

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      "script-src": ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://unpkg.com"],
      "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
      "img-src": ["'self'", "data:", "blob:", "https:"],
      "connect-src": ["'self'", "https:", "wss:"],
      "media-src": ["'self'", "blob:", "data:", "https:"],
      "frame-src": ["'self'", "https://www.youtube.com", "https://youtube.com"],
      "object-src": ["'none'"],
      "base-uri": ["'self'"]
    }
  }
}));

// CORS - Vercel domenlarini avtomatik qabul qiladi
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);

app.use(cors({
  origin: (origin, cb) => {
    // No origin (curl/mobile/server-side) - allow
    if (!origin) return cb(null, true);
    let host = '';
    try { host = new URL(origin).hostname; } catch (_) {
      return cb(new Error('CORS: ruxsat berilmagan manba: ' + origin));
    }
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    const isAllowed = allowedOrigins.includes(origin);
    const isCursorHost =
      host.endsWith('.cursor.app') ||
      host.endsWith('.cursor.com') ||
      host === 'cursor.app' ||
      host === 'cursor.com';
    // Faqat aniq ruxsat etilgan preview domenlar (wildcard *.vercel.app emas)
    const isTrustedPreview =
      host.endsWith('.tmp.now') ||
      /^[a-z0-9-]+-edubot(-[a-z0-9]+)?\.vercel\.app$/i.test(host) ||
      host === 'edubot-uz.vercel.app';
    if (isLocal || isAllowed || isCursorHost || isTrustedPreview) {
      return cb(null, true);
    }
    cb(new Error('CORS: ruxsat berilmagan manba: ' + origin));
  },
  credentials: true
}));

app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: true, limit: '256kb' }));
app.use(mongoSanitize());
app.use(xss());

// Rate limiting - Vercel serverless uchun moslashtirilgan
const globalLimit = rateLimit({ windowMs: 15*60*1000, max: 500, standardHeaders: true, legacyHeaders: false, message: { message: "Juda ko'p so'rov. 15 daqiqadan keyin urinib ko'ring." } });
const authLimit   = rateLimit({ windowMs: 15*60*1000, max: 50,  message: { message: "Juda ko'p urinish. 15 daqiqadan keyin urinib ko'ring." } });
const aiLimit     = rateLimit({ windowMs: 60*1000,    max: 30,  message: { message: 'AI limitiga yetdingiz. Bir daqiqa kuting.' } });
const battleLimit = rateLimit({ windowMs: 60*1000,    max: 60,  message: { message: 'Battle limitiga yetdingiz.' } });

app.use('/api',          globalLimit);
app.use('/api/auth',     authLimit);
app.use('/api/ai',       aiLimit);
app.use('/api/battle',   battleLimit);

// Static fayllar (local serverda) - keshlash bilan
app.use(express.static(path.join(__dirname, '../client'), {
  etag: true,
  maxAge: '1d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    }
  }
}));

// MongoDB ulanishi - lazy connection
let dbConnected = false;
let dbConnecting = false;

async function connectDB() {
  if (dbConnected || dbConnecting) return;
  if (mongoose.connection.readyState === 1) { dbConnected = true; return; }
  if (!process.env.MONGO_URI || (process.env.MONGO_URI.includes('127.0.0.1') && process.env.VERCEL)) {
    return;
  }
  
  dbConnecting = true;
  try {
    await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 2000,
      connectTimeoutMS: 2000,
      maxPoolSize: 10,
      minPoolSize: 2,
    });
    dbConnected = true;
    console.log('✅ MongoDB ulandi!');
  } catch (err) {
    console.warn('⚡ MongoDB ulanmadi, standalone rejimda davom etmoqda:', err.message);
    // Yarim ulanish holatida so'rovlar bufferda qolib ketmasin
    try { await mongoose.disconnect().catch(() => {}); } catch (e) {}
  } finally {
    dbConnecting = false;
  }
}

// DB ulanishini boshlash
connectDB().catch(() => {});

// Har bir so'rovda DB ni fonda tekshirish (so'rovni kutdirib to'xtatmaydi)
app.use((req, res, next) => {
  if (req.path.startsWith('/api') && mongoose.connection.readyState !== 1 && process.env.MONGO_URI) {
    connectDB().catch(() => {});
  }
  next();
});

// API Routes
app.use('/api/auth',     require('./routes/auth'));
app.use('/api/users',    require('./routes/users'));
app.use('/api/ai',       require('./routes/ai'));
app.use('/api/notes',    require('./routes/notes'));
app.use('/api/goals',    require('./routes/goals'));
app.use('/api/admin',    require('./routes/admin'));
app.use('/api/mistakes', require('./routes/mistakes'));
app.use('/api/battle',   require('./routes/battle'));
app.use('/api/quests',   require('./routes/quests'));

// Health check — minimal (recon ma'lumot bermaydi)
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK' });
});

// SPA fallback - barcha boshqa so'rovlar uchun
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ message: "API endpoint topilmadi" });
  }
  res.sendFile(path.join(__dirname, '../client/index.html'));
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Global xato:', err.message);
  res.status(err.status || 500).json({ message: err.message || 'Server xatosi.' });
});

// Local server uchun
if (!process.env.VERCEL && require.main === module) {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🎓 EduBot ishga tushdi!`);
    console.log(`💻 Kompyuterda: http://localhost:${PORT}`);
    console.log(`📱 Telefonda:   http://10.47.65.16:${PORT}\n`);
  });
}

module.exports = app;
