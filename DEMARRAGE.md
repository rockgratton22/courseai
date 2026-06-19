# CourseAI — Démarrage rapide

## 1. Configurer la clé API

Ouvrir `.env` et remplacer `your_api_key_here` par ta vraie clé Anthropic:
```
ANTHROPIC_API_KEY=sk-ant-...
```

## 2. Démarrer le serveur

```bash
cd Desktop/CourseAI
npm start
```

Ouvrir → http://localhost:3000

## 3. Comptes de test

| Email | Rôle |
|-------|------|
| admin@courseai.ca | Admin (accès /admin) |
| prof@uottawa.ca | Peut uploader matériel officiel |
| etudiant@uottawa.ca | Étudiant standard |

(N'importe quel email crée un compte automatiquement)

## 4. Pages disponibles

| URL | Description |
|-----|-------------|
| / | Liste des cours |
| /cours/PHY1522 | Chat avec l'assistant IA |
| /televerser | Upload de documents |
| /connexion | Page de connexion |
| /admin | Panneau d'administration |

## 5. Ajouter du matériel de cours

**Méthode 1 - Via l'interface:**
- Aller sur /televerser
- Choisir le cours et téléverser un PDF/TXT
- L'admin approuve via /admin

**Méthode 2 - Directement dans les dossiers:**
- `courses/PHY1522/official/` → matériel du professeur (poids x2)
- `courses/PHY1522/community/` → notes des étudiants

## Structure des fichiers

```
CourseAI/
├── server.js          → API Express
├── database.js        → Store JSON (pas de SQL!)
├── rag.js             → Système RAG (recherche docs)
├── courses/           → Documents par cours
│   └── PHY1522/
│       ├── official/  → Notes prof (haute priorité)
│       ├── community/ → Notes étudiants
│       └── pending/   → En attente d'approbation
├── data/              → Base de données JSON
│   ├── users.json
│   ├── courses.json
│   ├── documents.json
│   └── messages.json
└── public/            → Frontend HTML/CSS
```
