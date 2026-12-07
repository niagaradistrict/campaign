#!/bin/sh
# Create an office login or set a new password:  add-user.sh someone@example.com "Their Name"
# Turn one off:                                   add-user.sh someone@example.com --disable
cd "$(dirname "$0")" && set -a && . /etc/westside2027/campaign.env && set +a && exec node add-user.js "$@"
