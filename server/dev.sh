#!/bin/sh
# Local testing only: the campaign site and its server together on port 3021 (test key in dev.env).
cd "$(dirname "$0")" && set -a && . ./dev.env && set +a && exec node server.js
