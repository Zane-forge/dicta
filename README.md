# Dicta

Listening dictation, exam paper practice, wrong-word notebook, and AI dialogue practice web application (React + Vite + Node.js + SQLite).

## Quick Start

```bash
# Install dependencies (Node.js >= 22.16.0)
npm install

# Copy local environment template
cp .env.example .env

# Start frontend dev server (Vite)
npm run dev

# Start backend API server (in another terminal)
npm run dev:server
```

## Verification

```bash
npm test
npm run test:server
npm run typecheck:server
npm run build:server
# Full frontend build (when local audio files under public/content/ are present):
npm run build
# Frontend typecheck & bundle without audio asset verification:
npx tsc -b && npx vite build
```
