#!/bin/bash
# Deck lab: what a collection of four different eras is built into.   bash scripts/deck-lab/look.sh [seed]   (from api/)
for h in "0 0" "0 2" "0 18" "50 58"; do npx tsx scripts/deck-lab/show-deck.ts $h ${1:-1} & done; wait
