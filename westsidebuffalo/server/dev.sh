#!/bin/sh
# Local testing only: serves the map site and the reports service together on port 3012.
cd "$(dirname "$0")" && set -a && . ./dev.env && set +a && exec node server.js
