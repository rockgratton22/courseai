// Run once to register demo docs in the database
const db = require('./database');
const path = require('path');

const course = db.prepare('SELECT id FROM courses WHERE code = ?').get('PHY1522');
if (!course) { console.log('Cours PHY1522 introuvable'); process.exit(1); }

const admin = db.prepare('SELECT id FROM users WHERE email = ?').get('admin@courseai.ca');

const docs = [
  {
    filename: 'intro_mecanique_quantique.txt',
    original_name: 'intro_mecanique_quantique.txt',
    filepath: path.join(__dirname, 'courses/PHY1522/official/intro_mecanique_quantique.txt'),
    type: 'official',
    status: 'approved',
    uploader_email: 'admin@courseai.ca'
  },
  {
    filename: 'notes_etudiant_resume.txt',
    original_name: 'notes_etudiant_resume.txt',
    filepath: path.join(__dirname, 'courses/PHY1522/community/notes_etudiant_resume.txt'),
    type: 'community',
    status: 'approved',
    uploader_email: 'ali.hassan@uottawa.ca'
  }
];

for (const doc of docs) {
  const existing = db.prepare('SELECT id FROM documents WHERE filename = ? AND course_id = ?').get(doc.filename, course.id);
  if (!existing) {
    db.prepare(`
      INSERT INTO documents (course_id, filename, original_name, filepath, type, uploaded_by, uploader_email, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(course.id, doc.filename, doc.original_name, doc.filepath, doc.type, admin?.id, doc.uploader_email, doc.status);
    console.log(`✓ Ajouté: ${doc.filename} (${doc.type})`);
  } else {
    console.log(`→ Déjà présent: ${doc.filename}`);
  }
}

console.log('\nBase de données prête!');
