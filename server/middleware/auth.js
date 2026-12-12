const jwt  = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const { findUserById } = require('../utils/fallbackStore');

const JWT_SECRET = require('../utils/jwtSecret');

module.exports = async (req, res, next) => {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Token kerak' });
    }
    const token = header.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET);

    if (mongoose.connection.readyState === 1) {
      try {
        const user = await User.findById(decoded.id).select('-password');
        if (user) {
          if (user.isBanned) return res.status(403).json({ message: 'Hisobingiz bloklangan.' });
          req.user = user;
          return next();
        }
      } catch (err) {
        // Fallback
      }
    }

    // Faqat haqiqiy saqlangan hisob — ghost JWT rad etiladi
    const stored = findUserById(decoded.id);
    if (!stored) {
      return res.status(401).json({ message: 'Hisob topilmadi. Qayta kiring.' });
    }
    req.user = stored;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Token muddati tugagan. Qayta kiring.' });
    }
    res.status(401).json({ message: "Token noto'g'ri" });
  }
};
