#!/bin/sh
# every test in a row (one Chrome at a time); the summary at the end. From the repo root: sh tools/all.sh
cd "$(dirname "$0")/.." || exit 1
mkdir -p tools/.out
for t in endless chaos pickups juice destruct wanted camera world features bank traffic events police vehicles race air nature wrap polish split sounds; do
  printf '%-10s ' "$t"; nice -n 5 node tools/$t.test.js > tools/.out/all-$t.log 2>&1; tail -1 tools/.out/all-$t.log
done
printf '%-10s ' online; nice -n 5 node tools/online-test.js > tools/.out/all-online.log 2>&1; tail -1 tools/.out/all-online.log
printf '%-10s ' mission; nice -n 5 node tools/mission.test.js > tools/.out/all-mission.log 2>&1; grep -E "MISSION COMPLETE|FAILED" tools/.out/all-mission.log | tail -1
