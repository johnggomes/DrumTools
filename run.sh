#!/usr/bin/env bash
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; CYAN='\033[0;36m'; NC='\033[0m'
info() { echo -e "${CYAN}[info]${NC}  $*"; }
ok()   { echo -e "${GREEN}[ok]${NC}    $*"; }
die()  { echo -e "${RED}[error]${NC} $*" >&2; exit 1; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# ── Prerequisites ──────────────────────────────────────────────────────────────
info "Checking prerequisites..."
command -v ffmpeg >/dev/null 2>&1 || die "ffmpeg not found. Install: brew install ffmpeg"
command -v python3 >/dev/null 2>&1 || die "python3 not found"
command -v node   >/dev/null 2>&1 || die "node not found"
command -v npm    >/dev/null 2>&1 || die "npm not found"

PYTHON=$(command -v python3.13 2>/dev/null || command -v python3)
PY_OK=$("$PYTHON" -c 'import sys; print(sys.version_info >= (3,11))' 2>/dev/null || echo False)
[[ "$PY_OK" != "True" ]] && die "Python 3.11+ required. Found: $($PYTHON --version)"
ok "Prerequisites OK ($($PYTHON --version))"

# ── Python venv ────────────────────────────────────────────────────────────────
VENV="$ROOT/.venv"
if [[ ! -d "$VENV" ]]; then
  info "Creating Python virtual environment..."
  "$PYTHON" -m venv "$VENV"
fi
# shellcheck disable=SC1091
source "$VENV/bin/activate"

info "Installing Python dependencies..."
pip install -q -r "$ROOT/requirements.txt"

# torch + demucs: no +cpu suffix on macOS arm64 — uses MPS (Apple Silicon GPU)
if ! python -c "import torch" 2>/dev/null; then
  info "Installing torch + torchaudio + demucs (first run, may take a few minutes)..."
  pip install -q torch torchaudio demucs
  ok "torch + demucs installed"
fi

# ── Node / frontend ────────────────────────────────────────────────────────────
if [[ ! -d "$ROOT/frontend/node_modules" ]]; then
  info "Installing frontend dependencies..."
  npm --prefix "$ROOT/frontend" install
  ok "Frontend dependencies installed"
fi

# ── SSL certificates (fixes model downloads on macOS) ─────────────────────────
export SSL_CERT_FILE="$(python -c 'import certifi; print(certifi.where())')"
export REQUESTS_CA_BUNDLE="$SSL_CERT_FILE"

# ── Start services ─────────────────────────────────────────────────────────────
cleanup() {
  info "Shutting down..."
  kill "$API_PID" "$FRONTEND_PID" 2>/dev/null || true
  wait "$API_PID" "$FRONTEND_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo ""
info "Starting FastAPI backend  → http://localhost:8000"
info "Starting Vite frontend    → http://localhost:5173"
echo ""
echo "Press Ctrl+C to stop."
echo ""

cd "$ROOT"
uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload \
  2>&1 | sed 's/^/[api] /' &
API_PID=$!

npm --prefix "$ROOT/frontend" run dev \
  2>&1 | sed 's/^/[web] /' &
FRONTEND_PID=$!

wait "$API_PID" "$FRONTEND_PID"
