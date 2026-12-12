const express = require('express');
const mongoose = require('mongoose');
const router  = express.Router();
const jwt     = require('jsonwebtoken');
const bcrypt  = require('bcryptjs');
const User    = require('../models/User');
const ActivityLog = require('../models/ActivityLog');
const auth    = require('../middleware/auth');
const fallbackStore = require('../utils/fallbackStore');

const JWT_SECRET = require('../utils/jwtSecret');
const MONGO_CONNECT_MS = 2500;

async function sendResendEmail(payload) {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
    const error = new Error('Email yuborish sozlanmagan. .env yoki Vercel sozlamalariga RESEND_API_KEY va EMAIL_FROM kiriting.');
    error.status = 503;
    throw error;
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, ...payload })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('Resend email xatosi:', result.message || response.status);
    const error = new Error('Email yuborilmadi. Email xizmati sozlamalarini tekshiring.');
    error.status = 502;
    throw error;
  }
  return result;
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(label || 'Amal vaqti tugadi');
        error.status = 503;
        reject(error);
      }, ms);
    })
  ]);
}

/** Mongo ulanishini tez sinaydi. Muvaffaqiyatsiz bo'lsa throw qilmaydi — false qaytaradi. */
async function tryMongoConnection() {
  if (mongoose.connection.readyState === 1) return true;
  if (!process.env.MONGO_URI) return false;

  try {
    if (mongoose.connection.readyState === 2) {
      await withTimeout(mongoose.connection.asPromise(), MONGO_CONNECT_MS, 'MongoDB ulanishi sekin');
    } else {
      await withTimeout(
        mongoose.connect(process.env.MONGO_URI, {
          serverSelectionTimeoutMS: MONGO_CONNECT_MS,
          connectTimeoutMS: MONGO_CONNECT_MS
        }),
        MONGO_CONNECT_MS + 500,
        'MongoDB ulanishi sekin'
      );
    }
  } catch (cause) {
    console.warn('Auth MongoDB fallback rejimiga o‘tdi:', cause.message);
    return false;
  }

  return mongoose.connection.readyState === 1;
}

function createToken(user) {
  return jwt.sign(
    {
      id: user._id || user.id,
      email: user.email,
      name: user.name,
      role: user.role || 'student',
      xp: user.xp || 0
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function formatUserResponse(user) {
  const cleanHistory = (user.xpHistory || []).filter(h => h && h.source !== 'seed' && h.label !== "Boshlang'ich XP" && h.label !== "Admin XP" && Number(h.amount) > 0);
  const realXP = cleanHistory.reduce((s, h) => s + (Number(h.amount) || 0), 0);
  return {
    id: user._id || user.id,
    _id: user._id || user.id,
    name: user.name,
    email: user.email,
    role: user.role || 'student',
    xp: realXP,
    streak: user.streak || 0,
    subscription: user.subscription || { plan: 'FREE' },
    xpHistory: cleanHistory
  };
}

function registerWithFallback(name, cleanEmail, password) {
  const existingFallback = fallbackStore.findUserByEmail(cleanEmail);
  if (existingFallback && existingFallback.passwordHash) {
    // Email allaqachon bor — parol mos kelsa login, aks holda rad (overwrite yo'q)
    const samePassword = bcrypt.compareSync(password, existingFallback.passwordHash);
    if (samePassword) {
      const token = createToken(existingFallback);
      return { token, user: formatUserResponse(existingFallback), status: 200 };
    }
    const error = new Error("Bu email allaqachon ro'yxatdan o'tgan");
    error.status = 400;
    throw error;
  }

  const newUser = fallbackStore.saveUser({
    name,
    email: cleanEmail,
    role: 'student',
    xp: 0,
    streak: 0,
    xpHistory: [],
    passwordHash: bcrypt.hashSync(password, 10),
    subscription: { plan: 'FREE' }
  });

  return {
    token: createToken(newUser),
    user: formatUserResponse(newUser),
    status: 201
  };
}

function loginWithFallback(cleanEmail, password) {
  const fallbackUser = fallbackStore.findUserByEmail(cleanEmail);
  if (!fallbackUser || !fallbackUser.passwordHash) {
    const error = new Error("Email yoki parol noto'g'ri");
    error.status = 401;
    throw error;
  }

  let isMatch = false;
  try {
    isMatch = bcrypt.compareSync(password, fallbackUser.passwordHash);
  } catch (e) {
    isMatch = false;
  }

  if (!isMatch) {
    const error = new Error("Email yoki parol noto'g'ri");
    error.status = 401;
    throw error;
  }

  return {
    token: createToken(fallbackUser),
    user: formatUserResponse(fallbackUser)
  };
}

// ── Ro'yxatdan o'tish ───────────────────────────────────────────────
router.post('/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password)
      return res.status(400).json({ message: "Barcha maydonlarni to'ldiring" });

    if (typeof name !== 'string' || name.trim().length < 2)
      return res.status(400).json({ message: "Ism kamida 2 ta harf bo'lishi kerak" });

    const emailRx = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (typeof email !== 'string' || !emailRx.test(email.trim()))
      return res.status(400).json({ message: "Email formati noto'g'ri" });

    if (typeof password !== 'string' || password.length < 6)
      return res.status(400).json({ message: "Parol kamida 6 ta belgidan iborat bo'lishi kerak" });

    const cleanEmail = email.toLowerCase().trim();
    const trimmedName = name.trim();
    const mongoReady = await tryMongoConnection();

    if (mongoReady) {
      try {
        const existing = await withTimeout(
          User.findOne({ email: cleanEmail }).select('+password').maxTimeMS(2000).exec(),
          2500,
          'MongoDB so‘rovi sekin'
        );
        if (existing) return res.status(400).json({ message: "Bu email allaqachon ro'yxatdan o'tgan" });

        const user = await withTimeout(
          User.create({
            name: trimmedName,
            email: cleanEmail,
            password
          }),
          4000,
          'Hisob yaratish sekinlashdi'
        );

        fallbackStore.saveUser({
          _id: String(user._id),
          name: user.name,
          email: user.email,
          role: user.role,
          xp: user.xp,
          passwordHash: bcrypt.hashSync(password, 10),
          subscription: user.subscription || { plan: 'FREE' }
        });

        const token = createToken(user);
        return res.status(201).json({ token, user: formatUserResponse(user) });
      } catch (dbErr) {
        console.warn('MongoDB register xatosi, fallback ishlatiladi:', dbErr.message);
      }
    }

    const result = registerWithFallback(trimmedName, cleanEmail, password);
    return res.status(result.status).json({ token: result.token, user: result.user });
  } catch (err) {
    console.error('Register xato:', err.message);
    res.status(err.status || 500).json({ message: err.message || "Ro'yxatdan o'tishda server xatosi." });
  }
});

// ── Tizimga kirish (Login) ─────────────────────────────────────────
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password)
      return res.status(400).json({ message: 'Email va parol kiriting' });

    const cleanEmail = email.toLowerCase().trim();
    const mongoReady = await tryMongoConnection();

    if (mongoReady) {
      try {
        const user = await withTimeout(
          User.findOne({ email: cleanEmail })
            .select('+password +loginAttempts +lockUntil')
            .maxTimeMS(2000)
            .exec(),
          2500,
          'MongoDB so‘rovi sekin'
        );

        if (user) {
          if (user.isBanned)
            return res.status(403).json({ message: 'Hisobingiz bloklangan.' });

          const isMatch = await user.comparePassword(password);
          if (isMatch) {
            user.lastLogin = new Date();
            await user.save({ validateBeforeSave: false }).catch(() => {});
            const token = createToken(user);
            return res.json({ token, user: formatUserResponse(user) });
          }
          return res.status(401).json({ message: "Email yoki parol noto'g'ri" });
        }
      } catch (dbErr) {
        console.warn('MongoDB login xatosi, fallback ishlatiladi:', dbErr.message);
      }
    }

    const result = loginWithFallback(cleanEmail, password);
    return res.json(result);
  } catch (err) {
    console.error('Login xato:', err.message);
    res.status(err.status || 500).json({ message: err.message || 'Kirishda server xatosi.' });
  }
});

// ── Joriy foydalanuvchi (Me) ───────────────────────────────────────
router.get('/me', auth, (req, res) => {
  res.json({ user: formatUserResponse(req.user) });
});

// ── Parol o'zgartirish ─────────────────────────────────────────────
router.patch('/change-password', auth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword)
      return res.status(400).json({ message: 'Joriy va yangi parolni kiriting' });
    if (newPassword.length < 6)
      return res.status(400).json({ message: 'Yangi parol kamida 6 ta belgi bo\'lsin' });

    if (mongoose.connection.readyState === 1 && req.user._id) {
      try {
        const user = await User.findById(req.user._id).select('+password').maxTimeMS(2000);
        if (user) {
          const match = await user.comparePassword(currentPassword);
          if (!match) return res.status(400).json({ message: "Joriy parol noto'g'ri" });
          user.password = newPassword;
          await user.save();
          return res.json({ message: 'Parol muvaffaqiyatli almashtirildi' });
        }
      } catch (e) {}
    }

    // Fallback rejimda parolni yangilash
    const existing = fallbackStore.findUserById(req.user._id || req.user.id) ||
      fallbackStore.findUserByEmail(req.user.email);
    if (existing && existing.passwordHash) {
      const match = bcrypt.compareSync(currentPassword, existing.passwordHash);
      if (!match) return res.status(400).json({ message: "Joriy parol noto'g'ri" });
    }

    fallbackStore.saveUser({
      ...req.user,
      ...(existing || {}),
      passwordHash: bcrypt.hashSync(newPassword, 10)
    });

    res.json({ message: 'Parol muvaffaqiyatli almashtirildi' });
  } catch (err) {
    res.status(500).json({ message: 'Xato: ' + err.message });
  }
});

module.exports = router;
