#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

PYTHON_BIN="${PYTHON_BIN:-python3}"
VENV_DIR="${OCR_VENV_DIR:-services/ocr/.venv}"
PYTHON="$VENV_DIR/bin/python"
TORCH_INDEX_URL="${TORCH_INDEX_URL:-https://download.pytorch.org/whl/cpu}"

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "Python 3 was not found. Install Python 3 and retry." >&2
  exit 1
fi

if [[ ! -x "$PYTHON" ]]; then
  echo "Creating local OCR virtual environment at $VENV_DIR"
  "$PYTHON_BIN" -m venv "$VENV_DIR"
fi

"$PYTHON" -m pip install --upgrade pip

if [[ "${FORCE_REINSTALL_TORCH:-0}" == "1" ]] || ! "$PYTHON" -c 'import torch, torchvision' >/dev/null 2>&1; then
  echo "Installing PyTorch from $TORCH_INDEX_URL"
  "$PYTHON" -m pip install torch torchvision --index-url "$TORCH_INDEX_URL"
fi

echo "Installing local OCR service dependencies"
"$PYTHON" -m pip install -r services/ocr/requirements.txt

echo
echo "Starting local OCR at http://127.0.0.1:8765"
echo "The first launch downloads the pinned model (about 7.5 GB)."
echo "Keep this terminal open. Press Ctrl+C to stop the service."
exec "$PYTHON" -m uvicorn services.ocr.app:app --host 127.0.0.1 --port 8765
