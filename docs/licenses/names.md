# Name lists

Base lists for the name generator (ticket 54) live in `content/names/<culture>.json`: `nordic`, `latin`, `celtic`, `slavic`, `arabic`, `japanese`. Each has `person`, `place` and `river` arrays and a `method` field repeating the text below.

## How they were made

- **Hand-compiled by the implementing agent** from its general knowledge of historical and traditional personal names, place names and river names of the language families (Old Norse and Scandinavian; Latin and Italian with some Occitan, Catalan and Iberian names; Welsh, Irish, Scottish Gaelic, Cornish and Breton; Polish, Czech, Russian, Ukrainian, South Slavic; Arabic in plain transliteration; Japanese in plain romanization).
- Written from memory, not copied from any compiled list. Nothing was downloaded. **No single named public-domain work was used as a source.** The ticket's wording "built from public-domain sources" is therefore only partly met; this is recorded as an exception awaiting human approval (docs/decisions.md, ticket 54; docs/tickets/README.md).
- Individual names, and the fact that a place or river bears a name, are facts and are not copyrightable. The selection and arrangement is the agent's own; license of the lists: CC0-1.0.
- **Azgaar's name lists and name bases are not included** and were not consulted (their license is unchecked, spec section 8).
- Names are ASCII-transliterated without diacritics so the generator's letter model stays simple.
