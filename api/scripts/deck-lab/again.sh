#!/bin/bash
# Deck lab: everything after new tournament decks or a change in what the builder measures: lore, the old games measured anew, weights.
#   bash scripts/deck-lab/again.sh      (from api/)
D=scripts/deck-lab/data
npx tsx scripts/deck-lab/lore.ts && npx tsx scripts/deck-lab/measure.ts $D/measured.jsonl $D/old-r2.jsonl $D/r3-*.jsonl && npx tsx scripts/deck-lab/learn.ts $D/measured.jsonl | cut -c1-900
