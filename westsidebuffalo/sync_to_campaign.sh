#!/bin/sh
# Copies the corridor map into the campaign site, where it is shown inside the district section.
# Run after changing anything in westsidebuffalo/site. The review page is not copied.
cd "$(dirname "$0")" && mkdir -p ../site/corridor-map/vendor && cp site/index.html site/data.json site/housing.json ../site/corridor-map/ && cp site/vendor/leaflet.js site/vendor/leaflet.css ../site/corridor-map/vendor/ && echo "copied to site/corridor-map"
