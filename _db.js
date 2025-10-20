const fs = require('fs');
const path = require('path');

const dbDir = path.join(__dirname, '..', 'db');
const usersFile = path.join(dbDir, 'users.json');
const cardsFile = path.join(dbDir, 'cards.json');

function ensureDir() {
  if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
}

function ensureFile(file, initial) {
  ensureDir();
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(initial, null, 2));
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function writeJSON(file, data) {
  ensureDir();
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function getUsers() {
  ensureFile(usersFile, [
    { username: 'admin', password: 'admin123', role: 'admin' },
    { username: 'user', password: 'user123', role: 'user' },
  ]);
  return readJSON(usersFile, []);
}

function setUsers(users) { writeJSON(usersFile, users); }

function getCards() {
  ensureFile(cardsFile, [
    { id: 'CARD-1001', user: 'user', code: 'ABCD-1234-XYZ9', amount: 100.5, status: 'processing', progress: 40 },
    { id: 'CARD-1002', user: 'user', code: 'ZXCV-9876-QWER', amount: 50.0, status: 'pending', progress: 0 },
    { id: 'CARD-1003', user: 'user', code: 'LMNO-1122-PQRS', amount: 200.0, status: 'completed', progress: 100 },
  ]);
  return readJSON(cardsFile, []);
}

function setCards(cards) { writeJSON(cardsFile, cards); }

module.exports = {
  getUsers,
  setUsers,
  getCards,
  setCards,
};