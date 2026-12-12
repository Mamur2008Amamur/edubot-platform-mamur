const bcrypt = require('bcryptjs');

// ── Xotiradagi ma'lumotlar bazasi (MongoDB shart emas rejim) ───────────
const users = new Map();
const notes = new Map();
const goals = new Map();
const mistakes = new Map();

// ── USERS ─────────────────────────────────────────────────────────────
function findUserByEmail(email) {
  if (!email) return null;
  return users.get(email.toLowerCase().trim()) || null;
}

function findUserById(id) {
  if (!id) return null;
  for (const u of users.values()) {
    if (String(u._id) === String(id) || String(u.id) === String(id)) return u;
  }
  return null;
}

function getAllUsers() {
  return Array.from(users.values()).map(u => {
    const copy = { ...u };
    delete copy.passwordHash;
    return copy;
  });
}

function saveUser(userData) {
  const email = (userData.email || '').toLowerCase().trim();
  const id = userData._id || userData.id || 'usr_' + Date.now();
  const existing = users.get(email) || {};
  const updated = {
    ...existing,
    ...userData,
    _id: id,
    id,
    email,
    xp: userData.xp !== undefined ? userData.xp : (existing.xp || 0),
    streak: userData.streak !== undefined ? userData.streak : (existing.streak || 0),
    subscription: userData.subscription || existing.subscription || { plan: 'FREE' },
    xpHistory: userData.xpHistory || existing.xpHistory || []
  };
  users.set(email, updated);
  return updated;
}

function updateUserById(id, fields) {
  const u = findUserById(id);
  if (!u) return null;
  const updated = { ...u, ...fields };
  users.set(u.email.toLowerCase(), updated);
  return updated;
}

function getLeaderboard() {
  return Array.from(users.values())
    .filter(u => u.role === 'student')
    .map(u => ({
      _id: u._id,
      id: u._id,
      name: u.name,
      email: u.email,
      role: u.role,
      xp: u.xp || 0,
      streak: u.streak || 0
    }))
    .sort((a, b) => b.xp - a.xp);
}

// ── NOTES ─────────────────────────────────────────────────────────────
function getNotesByUser(userId) {
  const uid = String(userId);
  return Array.from(notes.values())
    .filter(n => String(n.user) === uid)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
}

function createNote(userId, data) {
  const id = 'note_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
  const now = new Date();
  const note = {
    _id: id,
    id,
    user: String(userId),
    title: data.title || 'Yangi eslatma',
    content: data.content || '',
    subject: data.subject || 'Umumiy',
    tags: Array.isArray(data.tags) ? data.tags : [],
    createdAt: now,
    updatedAt: now
  };
  notes.set(id, note);
  return note;
}

function updateNote(id, userId, data) {
  const note = notes.get(String(id));
  if (!note || String(note.user) !== String(userId)) return null;
  const updated = { ...note, ...data, updatedAt: new Date() };
  notes.set(String(id), updated);
  return updated;
}

function deleteNote(id, userId) {
  const note = notes.get(String(id));
  if (!note || String(note.user) !== String(userId)) return false;
  notes.delete(String(id));
  return true;
}

// ── GOALS ─────────────────────────────────────────────────────────────
function getGoalsByUser(userId) {
  const uid = String(userId);
  return Array.from(goals.values())
    .filter(g => String(g.user) === uid)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function createGoal(userId, data) {
  const id = 'goal_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
  const goal = {
    _id: id,
    id,
    user: String(userId),
    title: data.title,
    subject: data.subject || 'Umumiy',
    emoji: data.emoji || '🎯',
    targetXP: Number(data.targetXP) || 100,
    currentXP: Number(data.currentXP) || 0,
    completed: Boolean(data.completed),
    deadline: data.deadline ? new Date(data.deadline) : null,
    notes: data.notes || '',
    createdAt: new Date()
  };
  goals.set(id, goal);
  return goal;
}

function updateGoal(id, userId, data) {
  const goal = goals.get(String(id));
  if (!goal || String(goal.user) !== String(userId)) return null;
  const updated = { ...goal, ...data };
  goals.set(String(id), updated);
  return updated;
}

function deleteGoal(id, userId) {
  const goal = goals.get(String(id));
  if (!goal || String(goal.user) !== String(userId)) return false;
  goals.delete(String(id));
  return true;
}

// ── MISTAKES ──────────────────────────────────────────────────────────
function getMistakesByUser(userId) {
  const uid = String(userId);
  return Array.from(mistakes.values())
    .filter(m => String(m.user) === uid)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function createMistake(userId, data) {
  const id = 'mstk_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
  const mistake = {
    _id: id,
    id,
    user: String(userId),
    courseId: data.courseId,
    courseName: data.courseName || '',
    lessonId: data.lessonId,
    lessonName: data.lessonName || '',
    question: data.question || '',
    options: data.options || [],
    correctAns: data.correctAns,
    userAns: data.userAns,
    explanation: data.explanation || '',
    createdAt: new Date()
  };
  mistakes.set(id, mistake);
  return mistake;
}

function deleteMistake(id, userId) {
  const m = mistakes.get(String(id));
  if (!m || String(m.user) !== String(userId)) return false;
  mistakes.delete(String(id));
  return true;
}

function clearMistakes(userId) {
  const uid = String(userId);
  for (const [key, val] of mistakes.entries()) {
    if (String(val.user) === uid) mistakes.delete(key);
  }
  return true;
}

module.exports = {
  users,
  findUserByEmail,
  findUserById,
  getAllUsers,
  saveUser,
  updateUserById,
  getLeaderboard,
  getNotesByUser,
  createNote,
  updateNote,
  deleteNote,
  getGoalsByUser,
  createGoal,
  updateGoal,
  deleteGoal,
  getMistakesByUser,
  createMistake,
  deleteMistake,
  clearMistakes
};
