#!/bin/sh
# Production start (pm2): loads the settings kept outside git, then runs the campaign service.
cd "$(dirname "$0")" && set -a && . /etc/westside2027/campaign.env && set +a && exec node server.js
