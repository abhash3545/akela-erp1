#!/usr/bin/env bash
# Pushes this project to a PRIVATE GitHub repository you have already created (empty, no README).
# Usage:  bash scripts/publish-to-github.sh https://github.com/YOURNAME/akela-erp.git
# Run it again later, with no argument, to push new changes.
set -euo pipefail
cd "$(dirname "$0")/.."

command -v git >/dev/null || { echo "Git is not installed. On a Mac, run: xcode-select --install"; exit 1; }

if [ ! -d .git ]; then
  [ $# -ge 1 ] || { echo "First time: give the repository address, e.g. bash scripts/publish-to-github.sh https://github.com/YOURNAME/akela-erp.git"; exit 1; }
  git init -q
  git symbolic-ref HEAD refs/heads/main
  git remote add origin "$1"
elif [ $# -ge 1 ]; then
  git remote get-url origin >/dev/null 2>&1 && git remote set-url origin "$1" || git remote add origin "$1"
fi

# Safety checks before anything is uploaded.
if ! git check-ignore -q .env 2>/dev/null && [ -f .env ]; then
  echo "STOP: .env is not ignored by git, so your database password would be uploaded. Fix .gitignore first."; exit 1
fi
git add -A
if git ls-files --error-unmatch .env >/dev/null 2>&1; then
  echo "STOP: .env is about to be committed. Run: git rm --cached .env  and try again."; exit 1
fi
if git diff --cached --name-only | grep -E '(^|/)(node_modules|\.next|dist)/' >/dev/null; then
  echo "STOP: build folders are staged. Check .gitignore."; exit 1
fi

echo "Files that will be uploaded: $(git diff --cached --name-only | wc -l | tr -d ' ')"
git diff --cached --quiet && echo "Nothing new to commit." || git commit -q -m "${COMMIT_MESSAGE:-Update}"
git push -u origin main
echo "Done. Open your repository on github.com to check."
