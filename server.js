require('dotenv').config();
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const Anthropic = require('@anthropic-ai/sdk');

const db = require('./database');
const { retrieveRelevantChunks, buildSystemPrompt } = require('./rag');

// Ensure required directories exist (important for Railway cold starts)
['data', 'uploads', 'courses/PHY1522/official', 'courses/PHY1522/community', 'courses/PHY1522/pending',
 'courses/PHY1521/official', 'courses/PHY1521/community', 'courses/PHY1521/pending'].forEach(d =>
  fs.mkdirSync(path.join(__dirname, d), { recursive: true })
);

const app = express();
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use(session({
  secret: process.env.SESSION_SECRET || 'courseai-dev-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

// Multer storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const courseCode = req.params.code;
    const dir = path.join(__dirname, 'courses', courseCode, 'pending');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, Date.now() + '-' + Math.round(Math.random() * 1e9) + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.txt', '.md'];
    if (allowed.includes(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new Error('Format non supporté. Utilisez PDF, TXT ou MD.'));
  }
});

// Auth guards
function requireAuth(req, res, next) {
  if (req.session.userId) return next();
  res.status(401).json({ error: 'Connexion requise' });
}

function requireAdmin(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Connexion requise' });
  const user = db.users.findById(req.session.userId);
  if (user?.role === 'admin') return next();
  res.status(403).json({ error: 'Accès administrateur requis' });
}

// ─── AUTH ────────────────────────────────────────────────────────

app.post('/api/login', (req, res) => {
  const email = (req.body.email || '').toLowerCase().trim();
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Adresse courriel invalide' });
  }

  let user = db.users.findOne({ email });
  if (!user) {
    user = db.users.insert({ email, role: 'student', flagged_count: 0 });
  }

  req.session.userId = user.id;
  res.json({ success: true, user: { email: user.email, role: user.role } });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/me', (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  const user = db.users.findById(req.session.userId);
  if (!user) return res.json({ user: null });
  res.json({ user: { email: user.email, role: user.role } });
});

// ─── COURSES ─────────────────────────────────────────────────────

app.get('/api/courses', (req, res) => {
  const courses = db.courses.all().sort((a, b) => {
    if (a.status === b.status) return a.code.localeCompare(b.code);
    return a.status === 'active' ? -1 : 1;
  });
  res.json({ courses });
});

app.get('/api/courses/:code', (req, res) => {
  const course = db.courses.findOne({ code: req.params.code.toUpperCase() });
  if (!course) return res.status(404).json({ error: 'Cours introuvable' });
  res.json({ course });
});

app.get('/api/courses/:code/docs', (req, res) => {
  const course = db.courses.findOne({ code: req.params.code.toUpperCase() });
  if (!course) return res.status(404).json({ error: 'Cours introuvable' });

  const docs = db.documents.find({ course_id: course.id, status: 'approved' })
    .map(d => ({
      id: d.id, original_name: d.original_name, type: d.type,
      uploader_email: d.uploader_email, status: d.status, created_at: d.created_at
    }))
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'official' ? -1 : 1;
      return new Date(b.created_at) - new Date(a.created_at);
    });

  res.json({ docs });
});

// ─── CHAT ────────────────────────────────────────────────────────

app.post('/api/chat/:code', requireAuth, async (req, res) => {
  const { message, history = [] } = req.body;
  const courseCode = req.params.code.toUpperCase();

  if (!message?.trim()) return res.status(400).json({ error: 'Message vide' });

  const course = db.courses.findOne({ code: courseCode });
  if (!course) return res.status(404).json({ error: 'Cours introuvable' });
  if (course.status !== 'active') return res.status(403).json({ error: 'Ce cours n\'est pas encore disponible' });

  try {
    const { chunks, hasDocs, lowConfidence } = await retrieveRelevantChunks(courseCode, message);
    const systemPrompt = buildSystemPrompt(courseCode, course.name, course.university, chunks, lowConfidence);

    const messages = [
      ...history.slice(-6).map(h => ({ role: h.role, content: h.content })),
      { role: 'user', content: message }
    ];

    const noDocsPrompt = `Tu es l'assistant IA du cours ${courseCode} - ${course.name} à ${course.university}. Réponds en français. Aucun document n'est encore approuvé pour ce cours. Informe l'utilisateur et invite le professeur ou les étudiants à téléverser du matériel via la page "Téléverser".`;

    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1024,
      system: hasDocs ? systemPrompt : noDocsPrompt,
      messages
    });

    const reply = response.content[0].text;
    const sources = [...new Map(chunks.map(c => [c.source, { name: c.source, type: c.type }])).values()];

    db.messages.insert({ course_id: course.id, user_id: req.session.userId, role: 'user', content: message });
    db.messages.insert({ course_id: course.id, user_id: req.session.userId, role: 'assistant', content: reply, sources: JSON.stringify(sources) });

    res.json({ reply, sources, hasDocs });
  } catch (err) {
    console.error('Erreur chat:', err.message);
    res.status(500).json({ error: 'Erreur lors de la génération de la réponse. Vérifiez votre clé API.' });
  }
});

// ─── UPLOAD ──────────────────────────────────────────────────────

app.post('/api/upload/:code', requireAuth, upload.single('document'), (req, res) => {
  const courseCode = req.params.code.toUpperCase();
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });

  const course = db.courses.findOne({ code: courseCode });
  if (!course) return res.status(404).json({ error: 'Cours introuvable' });

  const user = db.users.findById(req.session.userId);
  const isPrivileged = user.role === 'professor' || user.role === 'admin';
  const docType = isPrivileged && req.body.uploadType === 'official' ? 'official' : 'community';
  const status = user.role === 'admin' ? 'approved' : 'pending';

  const doc = db.documents.insert({
    course_id: course.id,
    filename: req.file.filename,
    original_name: req.file.originalname,
    filepath: req.file.path,
    type: docType,
    uploaded_by: user.id,
    uploader_email: user.email,
    status,
    flagged: 0
  });

  if (status === 'approved') {
    const destDir = path.join(__dirname, 'courses', courseCode, docType);
    fs.mkdirSync(destDir, { recursive: true });
    const destPath = path.join(destDir, req.file.filename);
    fs.renameSync(req.file.path, destPath);
    db.documents.updateById(doc.id, { filepath: destPath });
  }

  res.json({
    success: true,
    status,
    message: status === 'approved'
      ? 'Document téléversé et approuvé automatiquement.'
      : 'Document téléversé! Il sera disponible après validation par l\'administrateur.'
  });
});

// ─── ADMIN ───────────────────────────────────────────────────────

app.get('/api/admin/pending', requireAdmin, (req, res) => {
  const docs = db.documents.find({ status: 'pending' }).map(d => {
    const course = db.courses.findById(d.course_id);
    return { ...d, course_code: course?.code, course_name: course?.name };
  }).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  res.json({ docs });
});

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  res.json({
    totalUsers: db.users.count(),
    totalDocs: db.documents.count({ status: 'approved' }),
    pendingDocs: db.documents.count({ status: 'pending' }),
    totalMessages: db.messages.count({ role: 'user' })
  });
});

app.post('/api/admin/approve/:docId', requireAdmin, (req, res) => {
  const docId = parseInt(req.params.docId);
  const doc = db.documents.findById(docId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });

  const course = db.courses.findById(doc.course_id);
  const srcPath = path.join(__dirname, 'courses', course.code, 'pending', doc.filename);
  const destDir = path.join(__dirname, 'courses', course.code, doc.type);
  const destPath = path.join(destDir, doc.filename);

  fs.mkdirSync(destDir, { recursive: true });
  if (fs.existsSync(srcPath)) fs.renameSync(srcPath, destPath);

  db.documents.updateById(docId, { status: 'approved', filepath: destPath });
  res.json({ success: true });
});

app.post('/api/admin/reject/:docId', requireAdmin, (req, res) => {
  const docId = parseInt(req.params.docId);
  const doc = db.documents.findById(docId);
  if (!doc) return res.status(404).json({ error: 'Document introuvable' });

  const course = db.courses.findById(doc.course_id);
  const filePath = path.join(__dirname, 'courses', course.code, 'pending', doc.filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  if (doc.uploaded_by) {
    const u = db.users.findById(doc.uploaded_by);
    if (u) db.users.updateById(doc.uploaded_by, { flagged_count: (u.flagged_count || 0) + 1 });
  }
  db.documents.updateById(docId, { status: 'rejected', flagged: 1 });
  res.json({ success: true });
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
  const users = db.users.all().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  res.json({ users: users.map(u => ({ id: u.id, email: u.email, role: u.role, flagged_count: u.flagged_count, created_at: u.created_at })) });
});

app.post('/api/admin/users/:userId/role', requireAdmin, (req, res) => {
  const { role } = req.body;
  if (!['student', 'professor', 'admin'].includes(role)) {
    return res.status(400).json({ error: 'Rôle invalide' });
  }
  db.users.updateById(parseInt(req.params.userId), { role });
  res.json({ success: true });
});

// ─── PAGES ───────────────────────────────────────────────────────

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/cours/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'course.html')));
app.get('/televerser', (req, res) => res.sendFile(path.join(__dirname, 'public', 'upload.html')));
app.get('/connexion', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

// ─── START ───────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🎓 CourseAI démarré → http://localhost:${PORT}`);
  console.log(`   Admin: admin@courseai.ca`);
  console.log(`   API Anthropic: ${process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY !== 'your_api_key_here' ? '✓ configurée' : '⚠  manquante dans .env'}\n`);
});
