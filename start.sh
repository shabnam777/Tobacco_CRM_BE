#!/bin/bash
echo ""
echo "🚀 TobaccoCRM v3 — Node.js + PostgreSQL (pg)"
echo "============================================="

cd "$(dirname "$0")"

# Check Node.js
if ! command -v node &>/dev/null; then
  echo "❌ Node.js not found. Install from https://nodejs.org (v18+)"
  exit 1
fi

# Install dependencies
if [ ! -d "node_modules" ]; then
  echo "📦 Installing packages..."
  npm install
fi

# Create .env if missing
if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "⚠️  .env created from template — please edit with your credentials"
  echo "   Then run this script again."
  exit 1
fi

# Initialize DB tables (safe to run multiple times)
echo "🗄️  Initializing database tables..."
node src/db/init.js

echo ""
echo "✅ Starting server..."
npm run dev
