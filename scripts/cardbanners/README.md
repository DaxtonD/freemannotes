# Card banner generator

Generates every note-card banner in `public/CardBanners/{Dark,Light}/`:
for each category, `<name>.svg` (grid card) and `<name>W.svg` (list row).

```
node scripts/cardbanners/build.mjs            # all categories
node scripts/cardbanners/build.mjs recipes    # just one (or several)
```

The previous hand-made set is archived in `svg/CardBanners-legacy/` (not
served). To revert, copy those files back over `public/CardBanners/`.

## How the art works

Each banner is modelled on the matching tile of the design mockup (moody,
textured, single-hue still life), lightened, and tinted in the category's
colour. Every scene is drawn in **greys**, then a single duotone filter
(`tint` in `lib.mjs`) maps grey → the category ramp. Light and dark differ
only in the grey levels and the ramp, so both themes always match.

No text, numbers or category tag is baked into the art (the app is
translated; labels belong in the UI).

## Hard constraints (learned the hard way)

- **Card canvas is 800×230.** The card shows the banner at `aspect-ratio:
  16 / 4.6` with `object-fit: cover` (`NoteCard.module.css`), so 800×230 is
  shown uncropped. The banner picker uses 16:4: keep ~15px clear top/bottom.
- **The card's background colour is sampled from the banner**
  (`noteBannerReadability.ts`: 24×24 downsample, bottom 38% of rows,
  alpha-weighted mean). The banner's ground colour therefore *is* the card
  colour; keep big bright/dark objects out of the bottom band unless that
  shift is intended.
- **List canvas stays 1000×240 with the icon centred on (880,120).** List
  rows paint the W banner as `background-size: cover` behind the text, rows
  are 44–64px tall, and this exact anchor is what clears the row's ⋮ menu.
  The icon fits a ~100×84 box (same size as the old icons), **main object
  only**: no stripes, crumbs, spice dots or other extras in the W banners.
- Filenames are lowercase stem + `W` for list art and must not change
  (stored notes reference `<name>.svg`).
- Adding a category also needs its label in `src/locales/{en,es}.json`
  (`noteBanners.images.<name>`) and keywords in
  `src/core/noteBannerCategoryGuess.ts`.

## Category colours (agreed)

| Category | Colour | Category | Colour |
|---|---|---|---|
| recipes | paprika / terracotta | grocery | leafy green |
| health | medical teal | finance | money gold-olive |
| important | red | reminder | amber |
| ideas | lightbulb yellow | gaming | Half-Life orange (keep the λ) |
| travel | sky blue | work | slate blue |
| coding | terminal green | school | chalkboard green-blue |
| calendar | warm orange-red | checklist | cool gray-blue |
| household | soft sage | journal | leather tan |
| reading | library navy | maintenance | safety yellow on steel |
| industrial | neutral steel gray | media | cinema purple |
| music | violet | fitness | energetic lime |
| gifts | rose pink | pets | warm caramel |
| garden | terracotta clay | goals | gold |
| art | fuchsia | contacts | aqua |
| security | wine | notes | indigo |
| drawing | blueprint cyan | | |

## Status

All 31 categories are generated (`categories/*.mjs`). "industrial" is the
intentionally blank steel plate from the mockup, so its list art is texture
only.

`notes` and `drawing` (added 2026-12-08) are the **type defaults**: the banner a
plain text note or a drawing shows when nobody picked one and its title gives
no better guess (`src/core/noteBannerDefaults.ts`). Checklist notes use
`checklist`. They're ordinary categories too, so they can be picked. With
them the picker has 32 tiles, no longer an even fill at 5 and 3 columns.

## After regenerating art

- Bump `PERSISTENT_COLOR_CACHE_KEY` in `src/core/noteBannerReadability.ts`
  so devices re-sample card colours instead of waiting out the 14-day TTL.
- The service worker precache picks up new files via their content hashes;
  clients see the new art after the SW update (one reload).
