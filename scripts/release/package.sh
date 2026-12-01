#!/usr/bin/env bash
# Crea il tarball riproducibile dell'applicazione (solo Linux/GNU tar, usato nei workflow).
set -euo pipefail
out="${1:?uso: package.sh <out.tgz>}"
tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner \
  --exclude='./.git' --exclude='./.github' --exclude='./tests' --exclude='./scripts' --exclude='./release' --exclude='./docs' \
  -cf - . | gzip -n > "$out"
sha256sum "$out"
