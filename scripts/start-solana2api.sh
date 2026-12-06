#!/bin/bash
# Linux/macOS launcher. Set SOLANA2API_VENV to the venv directory if it is not /root/.solana2api-venv.
VENV="${SOLANA2API_VENV:-/root/.solana2api-venv}"
PY="${SOLANA2API_PYTHON:-$VENV/bin/python}"
SCRIPT="$(cd "$(dirname "$0")" && pwd)/solana2api.py"
exec xvfb-run -a "$PY" "$SCRIPT"
