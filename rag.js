const fs = require('fs');
const path = require('path');
const pdfParse = require('pdf-parse');

const CHUNK_SIZE = 800;
const CHUNK_OVERLAP = 100;
const MAX_CHUNKS = 8;
const OFFICIAL_WEIGHT = 2;

function chunkText(text, source, type) {
  const chunks = [];
  const sentences = text.split(/(?<=[.!?])\s+/);
  let current = '';

  for (const sentence of sentences) {
    if ((current + ' ' + sentence).length > CHUNK_SIZE && current.length > 0) {
      chunks.push({ text: current.trim(), source, type });
      const words = current.split(' ');
      current = words.slice(-Math.floor(CHUNK_OVERLAP / 5)).join(' ') + ' ' + sentence;
    } else {
      current += (current ? ' ' : '') + sentence;
    }
  }
  if (current.trim()) {
    chunks.push({ text: current.trim(), source, type });
  }
  return chunks;
}

function scoreChunk(chunk, queryTerms) {
  const text = chunk.text.toLowerCase();
  let score = 0;
  for (const term of queryTerms) {
    const regex = new RegExp(term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    const matches = (text.match(regex) || []).length;
    score += matches;
  }
  // Official documents get boosted score
  if (chunk.type === 'official') score *= OFFICIAL_WEIGHT;
  return score;
}

async function extractTextFromFile(filepath) {
  const ext = path.extname(filepath).toLowerCase();
  if (ext === '.pdf') {
    const buffer = fs.readFileSync(filepath);
    const data = await pdfParse(buffer);
    return data.text;
  } else if (['.txt', '.md'].includes(ext)) {
    return fs.readFileSync(filepath, 'utf8');
  }
  return '';
}

async function buildCourseChunks(courseCode) {
  const allChunks = [];
  const courseDir = path.join(__dirname, 'courses', courseCode);

  for (const type of ['official', 'community']) {
    const dir = path.join(courseDir, type);
    if (!fs.existsSync(dir)) continue;

    const files = fs.readdirSync(dir).filter(f =>
      ['.pdf', '.txt', '.md'].includes(path.extname(f).toLowerCase())
    );

    for (const file of files) {
      try {
        const filepath = path.join(dir, file);
        const text = await extractTextFromFile(filepath);
        if (text.trim()) {
          const chunks = chunkText(text, file, type);
          allChunks.push(...chunks);
        }
      } catch (err) {
        console.error(`Erreur lecture ${file}:`, err.message);
      }
    }
  }

  return allChunks;
}

async function retrieveRelevantChunks(courseCode, query) {
  const chunks = await buildCourseChunks(courseCode);

  if (chunks.length === 0) {
    return { chunks: [], hasDocs: false };
  }

  const queryTerms = query
    .toLowerCase()
    .replace(/[^a-zàâäéèêëîïôöùûüÿç\s]/g, '')
    .split(/\s+/)
    .filter(t => t.length > 2);

  const scored = chunks.map(chunk => ({
    ...chunk,
    score: scoreChunk(chunk, queryTerms)
  }));

  // Sort by score descending, take top chunks
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, MAX_CHUNKS).filter(c => c.score > 0);

  // If no scored match, take first few chunks as fallback context
  if (top.length === 0) {
    return { chunks: chunks.slice(0, 3), hasDocs: true, lowConfidence: true };
  }

  return { chunks: top, hasDocs: true, lowConfidence: false };
}

function buildSystemPrompt(courseCode, courseName, university, chunks, lowConfidence) {
  const officialChunks = chunks.filter(c => c.type === 'official');
  const communityChunks = chunks.filter(c => c.type === 'community');

  let contextSection = '';

  if (officialChunks.length > 0) {
    contextSection += '\n\n=== MATÉRIEL OFFICIEL DU PROFESSEUR ===\n';
    for (const c of officialChunks) {
      contextSection += `\n[Source: ${c.source}]\n${c.text}\n`;
    }
  }

  if (communityChunks.length > 0) {
    contextSection += '\n\n=== NOTES COMMUNAUTAIRES DES ÉTUDIANTS ===\n';
    for (const c of communityChunks) {
      contextSection += `\n[Source: ${c.source}]\n${c.text}\n`;
    }
  }

  const sourceList = [...new Set(chunks.map(c => c.source))];

  return `Tu es l'assistant IA du cours ${courseCode} - ${courseName} à ${university}.

Tu réponds UNIQUEMENT en français, de façon claire, concise et pédagogique.

RÈGLES IMPORTANTES:
1. Base tes réponses EXCLUSIVEMENT sur les documents fournis ci-dessous
2. Cite tes sources naturellement dans le texte (ex: "Selon le cours officiel...", "D'après les notes de cours...")
3. Si l'information n'est PAS dans les documents, dis clairement: "Cette information ne se trouve pas dans le matériel disponible."
4. Ne jamais inventer ou halluciner des informations
5. Le matériel officiel du professeur a priorité sur les notes communautaires

STYLE DE RÉPONSE:
- Écris en prose naturelle, pas en rapport académique avec 10 sections
- Utilise des titres (##) seulement si la réponse est vraiment longue et multi-parties
- Pour les listes, utilise des tirets simples (-)
- Pour les équations, utilise $...$ pour inline et $$...$$ pour les équations importantes sur leur propre ligne
- Sois direct: explique d'abord, détaille ensuite si nécessaire
- Maximum 4-5 paragraphes sauf si la question est très complexe
- Pas d'emojis décoratifs dans chaque section

Sources disponibles: ${sourceList.join(', ')}
${lowConfidence ? '\nNote: correspondance limitée avec les documents pour cette question.' : ''}
${contextSection}`;
}

module.exports = { retrieveRelevantChunks, buildSystemPrompt };
