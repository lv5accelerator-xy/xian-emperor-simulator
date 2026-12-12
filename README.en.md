# Emperor Xian Simulator (天子蒙尘：献帝模拟器)

[简体中文](README.md) | **English**

[![Release check](https://github.com/lv5accelerator-xy/xian-emperor-simulator/actions/workflows/release-check.yml/badge.svg?branch=main)](https://github.com/lv5accelerator-xy/xian-emperor-simulator/actions/workflows/release-check.yml)

A front-end-only strategy game in which you play Liu Xie, Emperor Xian of Han, holding the Han house together through the crisis at the end of the dynasty with memorials, edicts, diplomacy and military planning. It runs locally in the browser, with nothing to install and no online services.

**[▶ Play online](https://lv5accelerator-xy.github.io/xian-emperor-simulator/)**

| Opening | Imperial court | Realm map |
| --- | --- | --- |
| ![Opening: choose a typeface, font size and historical scenario](docs/images/screenshot-start.webp) | ![Court screen: this month's memorial, six state indicators and common actions](docs/images/screenshot-court.webp) | ![Map: provinces and commanderies, cities, army routes and army corps](docs/images/screenshot-map.webp) |

## Gameplay

- **Five historical scenarios**: from Luoyang in the 6th year of Zhongping to the eve of abdication in the 1st year of Yankang, each run lasting 12 to 24 months. Each month you rule on one memorial, then handle court affairs with a limited number of actions.
- **Free-form edicts**: write edicts in your own words. Before the seal is applied, you review the people, actions, city order and army routes involved; parsing happens locally.
- **Court and characters**: manage relationships with people and factions, and choose an imperial strategy and three-month policy goals.
- **Army corps and the realm map**: on a realm map built from measured terrain, dispatch army corps to march, fight field battles and lay sieges. The map can switch to the Eastern Han thirteen-province boundaries, and rivers and coastlines are revised to the Han period.
- **Diplomacy with the warlords**: war councils, alliances and joint campaigns, peace talks and envoys sent to mend relations. Diplomatic outcomes rest on real military affairs and long-term keeping of agreements.
- **Replay goals**: five-month short runs, same-scenario challenges, weekly challenges and the "Long Scroll of the Han Mandate" (汉祚长卷) continuous grand campaign. At the end you can export the imperial annals and the final verdict of history.

## Current version

Version notes are written in Chinese only. For the current version and its notes, see [当前版本 in the Chinese README](README.md#当前版本); the full history is in the [changelog](CHANGELOG.md) and the [per-version notes](patch-notes/README.md).

## Running locally

No dependencies to install and no build step: double-click `index.html` in the repository root to play.

You can also use any static server, for example run `python -m http.server 8000` and open <http://localhost:8000/>. The game calls no AI or paid APIs; data is saved only in the current browser and is never uploaded.

## Saves

- Progress is saved automatically in the browser's localStorage. "Save backups" keep full backups of the last three months, plus one taken before starting a new game, importing or restoring.
- Before switching devices or browsers, or clearing site data, use "Export" to save a full JSON save. "Import" accepts both full saves and older single core saves.
- Preferences such as typeface, font size and map guidance are not exported with saves.
- When storage runs out or the browser blocks it, the page prompts you to export your save first.

## Repository layout

| Path | Contents |
| --- | --- |
| `index.html`, `styles.css` | Entry page and base styles; scripts load as classic `<script>` tags in a fixed order |
| `src/` | Game data, system modules, module styles and embedded character portraits |
| `assets/` | Local font subsets, scene illustrations, background music and third-party license attachments |
| `tests/` | Node regression tests; `*-regression.js` files are discovered automatically by the unified check |
| `scripts/` | Unified check, browser regressions, long-game comparison, and version and font maintenance tools |
| `docs/` | Rules, design and maintenance docs, see the [docs index](docs/README.md); `docs/archive/` holds records of past versions |
| `CHANGELOG.md`, `patch-notes/` | Full change history and per-version notes |
| `history/` | Historical release ZIPs for v1.6.0–v2.13.0 (about 613 MB); for the migration plan see [historical package migration](docs/RELEASE_MIGRATION.md) |
| `.github/` | CI workflows and issue templates |

## Development and testing

The maintenance tools need Node.js 24; it is not needed to play.

```bash
node scripts/check.cjs                     # all syntax checks and regression tests
node scripts/check-doc-links.cjs           # links inside the docs
node scripts/playthrough-equivalence.cjs origin/main   # long-game comparison: refactors should not change gameplay results
```

- The unified check discovers `src/**/*.js` and `tests/*-regression.js` automatically and writes logs to `validation/` next to the repository; set `VALIDATION_OUTPUT` to write them elsewhere.
- The long-game comparison drives the baseline and the current code with the same game script, and compares all stored data at the end of 15 complete games with fixed seeds. It takes about two minutes.
- Browser regressions live in `scripts/browser-*.cjs` and need Playwright. To use the bundled Chromium, set `BROWSER_CHANNEL=chromium COUNCIL_BROWSER_CHANNEL=chromium`; you can also point `PLAYWRIGHT_MODULE` at an existing install.

Every PR runs three kinds of checks:

| Job | What it covers |
| --- | --- |
| `validate` | Syntax, asset references and version consistency, plus all Node regressions |
| `browser` | 12 real-browser regressions at phone and desktop widths, including text contrast and keyboard use |
| `equivalence` | Long-game comparison; PRs that really need to change rules, numbers or random sequences add the `changes-gameplay` label to skip it |

For contribution conventions see [Contributing](CONTRIBUTING.md); for engineering conventions see the [engineering notes](docs/ENGINEERING_NOTES.md).

## Releases

GitHub Pages publishes straight from the root of `main`; there is no build step.

The release number is defined in `src/data.js`. Preview with `node scripts/bump-version.cjs <new version> --notes-file <notes> --dry-run`, then drop `--dry-run` once it looks right. The script syncs the page title, cache parameters, the "Current version" section of the README, the changelog and patch-notes. For the process see the [deployment notes](docs/DEPLOY_GITHUB_PAGES.md).

## Documentation

- [Docs index](docs/README.md): current rules, system descriptions, maintenance records and historical archives
- [Game design](docs/GAME_DESIGN.md) · [Current rules v2.30](docs/RULES_V230.md) · [AI integration boundaries](docs/AI_INTEGRATION.md)
- [Changelog](CHANGELOG.md) · [Per-version notes](patch-notes/README.md)

## License

- The project code is released under the [MIT License](LICENSE). Fonts, Natural Earth data, and music, illustrations and portraits whose licensing is still unconfirmed are not covered by it; see below and [CREDITS.md](CREDITS.md).
- For the source of each asset and open questions, see [CREDITS.md](CREDITS.md). Music, portraits and other assets still have licensing gaps; permission to redistribute cannot be assumed from their being publicly visible or labeled "original".
- The local fonts are distributed under SIL OFL 1.1; see the [font notes](assets/fonts/README.md).
- Map terrain, rivers and coastlines come from Natural Earth public-domain data revised for the Han period. The thirteen-province boundaries are approximations derived from commandery seats; see [map data](docs/MAP_DATA.md).
