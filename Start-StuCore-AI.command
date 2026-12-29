#!/bin/bash
set -eu
cd "$(dirname "$0")"
exec /bin/bash ./Start-StuCore.command --ai
