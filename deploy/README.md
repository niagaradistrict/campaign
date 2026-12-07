# Deploying westside2027.com

Everything runs on the VPS, apart from every Diversely system: its own folder, databases, database users and services.

| What | Where |
|---|---|
| Code (this repo) | `/var/www/westside2027` (pulled with a read-only deploy key) |
| Settings (never in git) | `/etc/westside2027/campaign.env`, `/etc/westside2027/map.env` (root only) |
| Campaign service | pm2 `westside2027-campaign`, 127.0.0.1:3011, database `westside2027` |
| Map reports service | pm2 `westsidebuffalo-map`, 127.0.0.1:3012, database `westsidebuffalo` |
| News photos | `/var/www/westside2027-media` |
| nginx | `deploy/nginx-westside2027.conf` → `/etc/nginx/sites-available/westside2027` |

## Update

    cd /var/www/westside2027 && git pull --ff-only
    sudo -u postgres psql -d westside2027 -f server/schema.sql            # safe to re-run
    sudo -u postgres psql -d westsidebuffalo -f westsidebuffalo/server/schema.sql
    pm2 restart westside2027-campaign westsidebuffalo-map

## Office logins

There is no sign-up page. On the server:

    /var/www/westside2027/server/add-user.sh someone@example.com "Their Name"

It asks for the password twice and shows nothing as you type. Run it again to set a new password.
`add-user.sh someone@example.com --disable` turns a login off.
