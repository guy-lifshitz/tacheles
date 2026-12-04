# Changelog

## 0.3.0 (unreleased)

### Added

Five English rhythm tells for the compression habits a terse Claude draft falls into. Until now they passed every EN profile clean.

| Tell | Catches | essay-en | consulting-en-formal | technical-en |
|---|---|---|---|---|
| `en-semicolon-antithesis` | `Your backups still run; they have to be tested.` | HIGH | MEDIUM | MEDIUM |
| `en-semicolon-density` | more than 4 clause-joining semicolons per 1,000 prose words | MEDIUM | MEDIUM | MEDIUM |
| `en-loss-aphorism` | `Without logs, the alert is blind.` | HIGH | HIGH | HIGH |
| `en-telegraphic-fragment` | `Keyed on the user ID; never on the IP header.` | MEDIUM | MEDIUM | MEDIUM |
| `en-closing-nugget-single` | a short generic "X does Y" line closing a long paragraph | LOW | LOW | LOW |

- New detector module `src/detectors/enProse.ts`: prose-only sentence segmentation (headings, list items, tables and code are skipped) plus the four regex/count detectors. `en-loss-aphorism` is data on the existing `regexList` detector.
- Rewrite guidance for the new tells in `docs/reference/king-rewrite-procedure.md` (Pass 6 and Pass 7).
- Tuned on about 136,000 words of human security and AI writing (7 writers). Across that corpus `en-semicolon-antithesis` fires about once per 17,000 words and `en-loss-aphorism` never; the worst single writer trips a HIGH tell about once per 4,000 words.

### Changed

- The README example runs pick up the new tells: the humanizer essay now shows 19 HIGH, 11 MEDIUM, 1 LOW on `essay-en`.
