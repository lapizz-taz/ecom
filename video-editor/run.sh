#!/usr/bin/env bash
cd "$(dirname "$0")"
exec .venv/bin/uvicorn server:app --host "${HOST:-127.0.0.1}" --port "${PORT:-8765}"
