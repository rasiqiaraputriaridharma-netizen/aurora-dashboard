#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ -e .git ]; then
  printf '%s
' 'Repo lokal sudah ada.'
  exit 0
fi
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  printf '%s
' 'Folder ini berada di dalam repo lain. Ekstrak ke folder terpisah.' >&2
  exit 1
fi
git init -b main
printf '%s
' 'Repo lokal siap. Periksa git status sebelum commit.'
