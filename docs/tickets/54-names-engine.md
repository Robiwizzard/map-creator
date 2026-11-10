# 54: Culture-based name generator engine

Status: done
Depends on: 53

## Goal
A seeded name generator produces culture-flavoured names for regions, settlements, rivers and taverns/shops from per-culture base lists.

## Acceptance criteria
- [x] `src/generators/names/` provides a Markov-chain generator (order 2–3) trained on a base list, with a syllable-based fallback, plus `nameFor(kind, culture, rng)` for kinds `region, settlement, river, tavern, shop, person` (tavern/shop use patterns like "The <Adjective> <Noun>").
- [ ] Shipped base lists (`content/names/<culture>.json`) for at least 5 cultures, built from public-domain sources (sources recorded in each file and in `docs/licenses/names.md`).
  - Not ticked: lists are hand-compiled, not from named public-domain works; recorded as an exception for human approval (docs/decisions.md, ticket 54).
- [x] Azgaar name lists are **not** included unless the human has confirmed their license (§8). If confirmed, adding them is a follow-up.
- [x] Generated names are filtered: length bounds, no duplicates within a project, and no exact copies of the training list (configurable).
- [x] Vitest: same seed → same names; output length within bounds; two different cultures produce measurably different letter-bigram distributions.

## Notes
- Spec: Phase 8 "Culture-based name generators (Markov or syllable-based) for regions, settlements, rivers, taverns/shops", "Check the license of Azgaar's name lists before reusing them; otherwise build lists from public-domain sources".
- Cultural architecture variants are out of scope. This is naming only.
