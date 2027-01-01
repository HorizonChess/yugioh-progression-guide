#!/bin/bash
# Deck lab: one round of learning. bash scripts/deck-lab/round.sh <round> <seconds> [pilot: net, plain, easy...] [noise] [workers]   (from api/)
R=$1; S=$2; P=${3:-plain}; N=${4:-0.35}; K=${5:-9}; D=scripts/deck-lab/data
rm -f $D/r$R-*.jsonl
for i in $(seq 1 $K); do if [ $P = net ]; then npx tsx scripts/deck-lab/play-net.ts $D/r$R-$i.jsonl $((R * 1000 + i)) $S $N 48; else npx tsx scripts/deck-lab/play.ts $D/r$R-$i.jsonl $((R * 1000 + i)) $S $P $N; fi > $D/r$R-$i.log 2>&1 & done
last=0
while [ -n "$(jobs -r)" ]; do
  sleep 60; now=$(cat $D/r$R-*.jsonl 2>/dev/null | wc -l); echo "collections played: $now"
  [ "$now" = "$last" ] && [ -n "$(jobs -r)" ] && echo "NO PROGRESS in a minute"; last=$now
done
wait; cat $D/r$R-*.log | awk '{g+=$1; e+=$3} END {print g " games, " e " errors"}'
