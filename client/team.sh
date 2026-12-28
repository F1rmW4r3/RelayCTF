#!/bin/sh
set -eu
cd "$(dirname "$0")"
PYTHON_BIN="${PYTHON:-python3}"
"$PYTHON_BIN" -c 'import sys;sys.exit(sys.version_info < (3,10))' || {
  echo "RelayCTF requires Python 3.10 or newer." >&2
  exit 1
}
exec "$PYTHON_BIN" -X utf8 -B relay.py --team "$@"
