import { createLocalToggle } from './localToggle';

// Does a note card take its colours from its banner? Off unless turned on (Appearance, this
// device): the banner is a picture on a card that otherwise looks like every other card, in the
// theme's colours or the note's own. On, the card body, title row and border are painted from a
// sample of the banner, which is how every banner card looked before this was a choice (his ask,
// 2026-12-18: with a banner on every note, the whole grid was recoloured).
//
// A note's own colour always wins over the banner, on or off.

const toggle = createLocalToggle('freemannotes.bannerColorsCard.v1', false);

export const doesBannerColorCard = toggle.get;
export const setBannerColorsCard = toggle.set;
export const useBannerColorsCard = toggle.use;
