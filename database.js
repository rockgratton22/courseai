const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

function matches(row, query) {
  return Object.entries(query).every(([k, v]) => row[k] === v);
}

class Table {
  constructor(name) {
    this.file = path.join(DATA_DIR, `${name}.json`);
    this._rows = fs.existsSync(this.file)
      ? JSON.parse(fs.readFileSync(this.file, 'utf8'))
      : [];
    this._nextId = this._rows.length > 0
      ? Math.max(...this._rows.map(r => r.id)) + 1
      : 1;
  }

  _save() {
    fs.writeFileSync(this.file, JSON.stringify(this._rows, null, 2));
  }

  insert(record) {
    const row = { id: this._nextId++, created_at: new Date().toISOString(), ...record };
    this._rows.push(row);
    this._save();
    return row;
  }

  find(query = {}) {
    return this._rows.filter(r => matches(r, query));
  }

  findOne(query = {}) {
    return this._rows.find(r => matches(r, query)) || null;
  }

  findById(id) {
    return this._rows.find(r => r.id === id) || null;
  }

  update(query, updates) {
    this._rows = this._rows.map(r => matches(r, query) ? { ...r, ...updates } : r);
    this._save();
  }

  updateById(id, updates) {
    this._rows = this._rows.map(r => r.id === id ? { ...r, ...updates } : r);
    this._save();
  }

  delete(query) {
    this._rows = this._rows.filter(r => !matches(r, query));
    this._save();
  }

  deleteById(id) {
    this._rows = this._rows.filter(r => r.id !== id);
    this._save();
  }

  count(query = {}) {
    return this._rows.filter(r => matches(r, query)).length;
  }

  all() {
    return [...this._rows];
  }
}

const db = {
  users:     new Table('users'),
  courses:   new Table('courses'),
  documents: new Table('documents'),
  messages:  new Table('messages'),
};

// ─── SEED ────────────────────────────────────────────────────────

if (db.courses.count() === 0) {
  db.courses.insert({ code: 'PHY1521', name: 'Physique générale I', description: 'Mécanique newtonienne, cinématique, dynamique, travail et énergie, quantité de mouvement, rotation des corps rigides.', university: 'Université d\'Ottawa', professor: null, status: 'active' });
  db.courses.insert({ code: 'PHY1522', name: 'Mécanique quantique I', description: 'Introduction à la mécanique quantique: équation de Schrödinger, puits de potentiel, oscillateur harmonique, moment angulaire.', university: 'Université d\'Ottawa', professor: 'Dr. Marie Tremblay', status: 'active' });
  db.courses.insert({ code: 'PHY2323', name: 'Électromagnétisme II', description: 'Équations de Maxwell, ondes électromagnétiques, optique physique.', university: 'Université d\'Ottawa', professor: 'Dr. Jean Leblanc', status: 'coming_soon' });
  db.courses.insert({ code: 'MAT2125', name: 'Analyse réelle', description: 'Suites et séries, continuité, dérivabilité, intégration de Riemann.', university: 'Université d\'Ottawa', professor: null, status: 'coming_soon' });
  db.courses.insert({ code: 'CHM1311', name: 'Chimie générale I', description: 'Structure atomique, liaisons chimiques, thermodynamique de base.', university: 'Université d\'Ottawa', professor: null, status: 'coming_soon' });
}

if (!db.users.findOne({ email: 'admin@courseai.ca' })) {
  db.users.insert({ email: 'admin@courseai.ca', role: 'admin', flagged_count: 0 });
}

// Seed demo documents — runs only once (when documents table is empty)
if (db.documents.count() === 0) {
  const admin = db.users.findOne({ email: 'admin@courseai.ca' });
  const phy1522 = db.courses.findOne({ code: 'PHY1522' });
  const phy1521 = db.courses.findOne({ code: 'PHY1521' });

  if (phy1522) {
    db.documents.insert({
      course_id: phy1522.id,
      filename: 'intro_mecanique_quantique.txt',
      original_name: 'intro_mecanique_quantique.txt',
      filepath: path.join(__dirname, 'courses/PHY1522/official/intro_mecanique_quantique.txt'),
      type: 'official', uploaded_by: admin?.id, uploader_email: 'admin@courseai.ca',
      status: 'approved', flagged: 0
    });
    db.documents.insert({
      course_id: phy1522.id,
      filename: 'notes_etudiant_resume.txt',
      original_name: 'notes_etudiant_resume.txt',
      filepath: path.join(__dirname, 'courses/PHY1522/community/notes_etudiant_resume.txt'),
      type: 'community', uploaded_by: null, uploader_email: 'ali.hassan@uottawa.ca',
      status: 'approved', flagged: 0
    });
  }

  if (phy1521) {
    const phy1521pdf = '1781894441463-473002144.pdf';
    const phy1521path = path.join(__dirname, 'courses/PHY1521/official', phy1521pdf);
    if (fs.existsSync(phy1521path)) {
      db.documents.insert({
        course_id: phy1521.id,
        filename: phy1521pdf,
        original_name: 'PHY1521_Cours_2_POST.pdf',
        filepath: phy1521path,
        type: 'official', uploaded_by: admin?.id, uploader_email: 'admin@courseai.ca',
        status: 'approved', flagged: 0
      });
    }
  }
}

module.exports = db;
