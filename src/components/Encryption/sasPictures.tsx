// The 64 pictures two devices compare when they check each other (encrypted-workspaces-plan.md,
// decision 50). The check itself only ever deals in numbers 0-63 (src/core/crypto/sas.ts picks seven);
// this file says what each number looks like. Approved on the design canvas on 2026-12-27 and
// generated from it, so the order IS the code: never reorder, insert or remove one, or two devices
// on different versions would show different pictures for the same check. Replace one in place
// only with both versions in mind.
//
// Names are copy, in the locale files under sasPicture.<key> (en, es and FALLBACK_MESSAGES), so
// they can be reworded or translated without touching this file. Two rules for whoever does:
// no two names in one language may sound alike when said on a phone call, and colour is never
// part of a name (the drawings are told apart by shape). tests/sas-pictures.test.js checks the
// names exist and differ.

import React from 'react';

export const SAS_PICTURE_KEYS = [
	'sun', 'moon', 'star', 'cloud', 'lightning', 'raindrop', 'snowflake', 'flame',
	'mountain', 'wave', 'tree', 'leaf', 'flower', 'cactus', 'mushroom', 'shell',
	'fish', 'bird', 'crab', 'turtle', 'butterfly', 'bee', 'whale', 'owl',
	'rabbit', 'apple', 'pear', 'banana', 'cherry', 'carrot', 'pizza', 'cake',
	'iceCream', 'cup', 'bone', 'lambda', 'basket', 'anchor', 'house', 'sailboat',
	'truck', 'bicycle', 'rocket', 'plane', 'umbrella', 'crown', 'glasses', 'book',
	'pencil', 'scissors', 'lightBulb', 'clock', 'hourglass', 'gift', 'balloon', 'kite',
	'ball', 'guitar', 'drum', 'trumpet', 'heart', 'magnet', 'ladder', 'shoe',
] as const;

export type SasPictureKey = (typeof SAS_PICTURE_KEYS)[number];

/** The locale key of picture `index`'s name. */
export function sasPictureNameKey(index: number): string {
	return `sasPicture.${SAS_PICTURE_KEYS[index]}`;
}

// Each drawing on a 48 x 48 grid, by number.
const DRAWINGS: readonly React.ReactNode[] = [
	// 0 Sun
	<><circle cx="24" cy="24" r="9" fill="#F59E0B"/><path d="M24 4v6M24 38v6M4 24h6M38 24h6M9.9 9.9l4.2 4.2M33.9 33.9l4.2 4.2M9.9 38.1l4.2-4.2M33.9 14.1l4.2-4.2" stroke="#F59E0B" strokeWidth="3.5" strokeLinecap="round"/></>,
	// 1 Moon
	<><path d="M30 4A20 20 0 1 0 44 34A16 16 0 0 1 30 4Z" fill="#EAB308"/></>,
	// 2 Star
	<><path d="M24 4l5.9 12.1 13.3 1.9-9.6 9.4 2.3 13.2L24 34.4l-11.9 6.2 2.3-13.2-9.6-9.4 13.3-1.9z" fill="#F59E0B"/></>,
	// 3 Cloud
	<><path d="M14 37a8 8 0 0 1-1.5-15.9A11 11 0 0 1 34 18a8.5 8.5 0 0 1 1 19z" fill="#94A3B8"/></>,
	// 4 Lightning
	<><path d="M28 3L10 27h11l-4 18 21-26H27l5-16z" fill="#FBBF24" stroke="#B45309" strokeWidth="1.5" strokeLinejoin="round"/></>,
	// 5 Raindrop
	<><path d="M24 4C24 4 10 20 10 30a14 14 0 0 0 28 0C38 20 24 4 24 4z" fill="#3B82F6"/><path d="M17 31a7 7 0 0 0 5 6" stroke="#BFDBFE" strokeWidth="2.5" fill="none" strokeLinecap="round"/></>,
	// 6 Snowflake
	<><g stroke="#0EA5E9" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none"><path d="M24 4v40M6.7 14l34.6 20M6.7 34l34.6-20"/><path d="M19 7l5 5 5-5M19 41l5-5 5 5M6 20.5l6.8-1.8-1.8-6.8M42 27.5l-6.8 1.8 1.8 6.8M11 36.1l1.8-6.8-6.8-1.8M37 11.9l-1.8 6.8 6.8 1.8"/></g></>,
	// 7 Flame
	<><path d="M24 3c2 9 13 13 13 25a13 13 0 0 1-26 0c0-6 3-10 6-13 1 4 3 7 5 7-2-6 0-13 2-19z" fill="#F97316"/><path d="M24 26c3 3 6 6 6 10a6 6 0 0 1-12 0c0-4 3-6 6-10z" fill="#FDE047"/></>,
	// 8 Mountain
	<><path d="M2 42L18 13l9 14 6-8 13 23z" fill="#64748B"/><path d="M18 13l-5.5 10 3-1.5 2.5 3 2.5-3 3.2 1.6z" fill="#fff"/></>,
	// 9 Wave
	<><path d="M3 20c5-7 10-7 14 0s9 7 14 0 9-7 14 0" stroke="#0EA5E9" strokeWidth="4.5" fill="none" strokeLinecap="round"/><path d="M3 32c5-7 10-7 14 0s9 7 14 0 9-7 14 0" stroke="#7DD3FC" strokeWidth="4.5" fill="none" strokeLinecap="round"/></>,
	// 10 Tree
	<><rect x="21" y="28" width="6" height="16" rx="1.5" fill="#92400E"/><circle cx="24" cy="19" r="15" fill="#15803D"/></>,
	// 11 Leaf
	<><path d="M8 40C8 18 22 6 42 6c0 20-12 34-34 34z" fill="#65A30D"/><path d="M6 42L31 17" stroke="#365314" strokeWidth="2.5" strokeLinecap="round"/></>,
	// 12 Flower
	<><g fill="#EC4899"><circle cx="24" cy="12" r="7.5"/><circle cx="35.4" cy="20.3" r="7.5"/><circle cx="31" cy="33.7" r="7.5"/><circle cx="17" cy="33.7" r="7.5"/><circle cx="12.6" cy="20.3" r="7.5"/></g><circle cx="24" cy="24" r="6" fill="#FACC15"/></>,
	// 13 Cactus
	<><rect x="19" y="5" width="10" height="39" rx="5" fill="#0F766E"/><path d="M19 27h-5a3 3 0 0 1-3-3v-7M29 23h5a3 3 0 0 0 3-3v-6" stroke="#0F766E" strokeWidth="5" fill="none" strokeLinecap="round"/></>,
	// 14 Mushroom
	<><path d="M5 25a19 17 0 0 1 38 0z" fill="#DC2626"/><rect x="18" y="25" width="12" height="17" rx="4" fill="#F5F5F4" stroke="#D6D3D1" strokeWidth="1.5"/><circle cx="16" cy="17" r="2.8" fill="#fff"/><circle cx="28" cy="13" r="2.4" fill="#fff"/><circle cx="35" cy="20" r="2.2" fill="#fff"/></>,
	// 15 Shell
	<><path d="M24 43L5 20A19 16 0 0 1 43 20Z" fill="#FB923C"/><path d="M24 43L12 9M24 43V6M24 43L36 9M24 43L5 20M24 43l19-23" stroke="#C2410C" strokeWidth="1.8" strokeLinecap="round"/></>,
	// 16 Fish
	<><path d="M5 24c7-11 21-12 30 0-9 12-23 11-30 0z" fill="#F97316"/><path d="M33 24l11-9v18z" fill="#F97316"/><circle cx="14" cy="22" r="2.2" fill="#111827"/><path d="M22 18c2 4 2 8 0 12" stroke="#C2410C" strokeWidth="2" fill="none" strokeLinecap="round"/></>,
	// 17 Bird
	<><path d="M6 42h36" stroke="#92400E" strokeWidth="3" strokeLinecap="round"/><path d="M20 34v8M25 34v8" stroke="#78350F" strokeWidth="2" strokeLinecap="round"/><path d="M12 29L2 34l3-9z" fill="#6B4F3A"/><ellipse cx="21" cy="27" rx="13" ry="9.5" fill="#8B5E3C" transform="rotate(-20 21 27)"/><ellipse cx="26" cy="27" rx="6.5" ry="7.5" fill="#F97316" transform="rotate(-20 26 27)"/><path d="M10 25c6-5 14-4 17 1-5 3-12 3-17-1z" fill="#6B4F3A"/><circle cx="31" cy="16" r="7.5" fill="#8B5E3C"/><path d="M37.5 14l6.5 2.5-6.5 2.2z" fill="#F59E0B"/><circle cx="33.5" cy="14.5" r="1.8" fill="#111827"/></>,
	// 18 Crab
	<><path d="M15 24L10 17M33 24l5-7M12 31l-6 4M12 35l-5 6M36 31l6 4M36 35l5 6" stroke="#DC2626" strokeWidth="2.8" strokeLinecap="round"/><circle cx="9" cy="13" r="5.5" fill="#DC2626"/><circle cx="39" cy="13" r="5.5" fill="#DC2626"/><ellipse cx="24" cy="30" rx="14" ry="9" fill="#DC2626"/><circle cx="20" cy="27" r="2" fill="#111827"/><circle cx="28" cy="27" r="2" fill="#111827"/></>,
	// 19 Turtle
	<><circle cx="41" cy="29" r="4.5" fill="#4D7C0F"/><rect x="11" y="30" width="6" height="8" rx="2" fill="#4D7C0F"/><rect x="29" y="30" width="6" height="8" rx="2" fill="#4D7C0F"/><path d="M7 33a16 15 0 0 1 32 0z" fill="#16A34A"/><path d="M17 21l6 6 6-6M23 27v6M12 29l5-4M34 29l-5-4" stroke="#14532D" strokeWidth="2" fill="none" strokeLinecap="round"/></>,
	// 20 Butterfly
	<><path d="M24 24C18 8 4 6 6 18c1 6 8 8 18 6z" fill="#9333EA"/><path d="M24 24c6-16 20-18 18-6-1 6-8 8-18 6z" fill="#9333EA"/><path d="M24 24c-8 2-14 8-12 14 2 5 8 2 12-14z" fill="#C084FC"/><path d="M24 24c8 2 14 8 12 14-2 5-8 2-12-14z" fill="#C084FC"/><rect x="22.5" y="13" width="3" height="23" rx="1.5" fill="#3B0764"/><path d="M23 13l-4-6M25 13l4-6" stroke="#3B0764" strokeWidth="1.8" strokeLinecap="round"/></>,
	// 21 Bee
	<><ellipse cx="19" cy="15" rx="5" ry="8" fill="#BAE6FD" transform="rotate(-20 19 15)"/><ellipse cx="29" cy="15" rx="5" ry="8" fill="#BAE6FD" transform="rotate(20 29 15)"/><ellipse cx="25" cy="29" rx="13" ry="9.5" fill="#FACC15"/><rect x="20" y="20.5" width="4" height="17" fill="#111827"/><rect x="28" y="20.5" width="4" height="17" fill="#111827"/><circle cx="11" cy="28" r="5.5" fill="#111827"/><path d="M38 29h6" stroke="#111827" strokeWidth="2.5" strokeLinecap="round"/></>,
	// 22 Whale
	<><path d="M17 13c0-4-3-6-6-6M17 13c0-4 3-6 6-6" stroke="#38BDF8" strokeWidth="2.5" fill="none" strokeLinecap="round"/><path d="M4 28c0-8 10-12 22-10 8 1 13 6 13 6l7-6v15l-7-4c-4 8-14 11-24 10C8 37 4 33 4 28z" fill="#1E3A8A"/><circle cx="12" cy="26" r="2" fill="#fff"/><path d="M8 32c6 3 14 3 22 0" stroke="#3B82F6" strokeWidth="2" fill="none" strokeLinecap="round"/></>,
	// 23 Owl
	<><path d="M10 18L8 5l9 7M38 18l2-13-9 7" fill="#92400E"/><path d="M10 18a14 14 0 0 1 28 0v14a14 12 0 0 1-28 0z" fill="#92400E"/><ellipse cx="24" cy="35" rx="8" ry="6" fill="#B45309"/><circle cx="18" cy="20" r="6" fill="#FEF3C7"/><circle cx="30" cy="20" r="6" fill="#FEF3C7"/><circle cx="18" cy="20" r="2.6" fill="#111827"/><circle cx="30" cy="20" r="2.6" fill="#111827"/><path d="M22 26l2 4 2-4z" fill="#F59E0B"/></>,
	// 24 Rabbit
	<><ellipse cx="18" cy="12" rx="4.5" ry="10" fill="#9CA3AF"/><ellipse cx="30" cy="12" rx="4.5" ry="10" fill="#9CA3AF"/><ellipse cx="18" cy="12" rx="2" ry="6.5" fill="#F9A8D4"/><ellipse cx="30" cy="12" rx="2" ry="6.5" fill="#F9A8D4"/><circle cx="24" cy="31" r="12" fill="#9CA3AF"/><circle cx="19.5" cy="29" r="1.9" fill="#111827"/><circle cx="28.5" cy="29" r="1.9" fill="#111827"/><circle cx="24" cy="34" r="2" fill="#F472B6"/></>,
	// 25 Apple
	<><path d="M24 15c-4-3-14-3-16 6-2 10 4 22 10 22 3 0 4-1 6-1s3 1 6 1c6 0 12-12 10-22-2-9-12-9-16-6z" fill="#DC2626"/><path d="M24 15c0-4 1-7 3-9" stroke="#78350F" strokeWidth="2.5" strokeLinecap="round" fill="none"/><path d="M26 10c3-4 8-4 10-3-2 4-6 5-10 3z" fill="#16A34A"/></>,
	// 26 Pear
	<><path d="M24 10c-4 0-6 4-6 9 0 4-8 7-8 15a14 10 0 0 0 28 0c0-8-8-11-8-15 0-5-2-9-6-9z" fill="#84CC16"/><path d="M24 10V4" stroke="#78350F" strokeWidth="2.5" strokeLinecap="round"/><path d="M25 8c3-3 7-3 9-2-2 3-6 4-9 2z" fill="#15803D"/></>,
	// 27 Banana
	<><path d="M8 12c2 16 10 26 30 26 3 0 4-2 2-3-16-2-22-10-26-24-1-3-6-3-6 1z" fill="#FACC15" stroke="#CA8A04" strokeWidth="1.5" strokeLinejoin="round"/><path d="M9.5 10L8 5" stroke="#78350F" strokeWidth="3" strokeLinecap="round"/></>,
	// 28 Cherry
	<><path d="M15 27C17 17 22 11 30 6M33 29C32 19 31 12 30 6" stroke="#15803D" strokeWidth="2.5" fill="none" strokeLinecap="round"/><path d="M30 6c4-2 9-1 11 1-3 3-8 3-11-1z" fill="#16A34A"/><circle cx="15" cy="34" r="8" fill="#9F1239"/><circle cx="33" cy="36" r="8" fill="#9F1239"/><circle cx="12" cy="31" r="2" fill="#FDA4AF"/><circle cx="30" cy="33" r="2" fill="#FDA4AF"/></>,
	// 29 Carrot
	<><path d="M33 13c0-5 2-8 5-10M35 15c4-2 7-2 10-1M34 14c3-3 6-4 9-4" stroke="#16A34A" strokeWidth="3" strokeLinecap="round" fill="none"/><path d="M30 12L7 40c-1 2 0 3 2 2l29-22c3-3 0-11-8-8z" fill="#EA580C"/><path d="M17 31l4 2M23 24l4 2M28 18l3 1.5" stroke="#C2410C" strokeWidth="1.8" strokeLinecap="round"/></>,
	// 30 Pizza
	<><path d="M6 11c12-6 24-6 36 0L24 44z" fill="#FBBF24"/><path d="M6 11c12-6 24-6 36 0" stroke="#B45309" strokeWidth="4.5" fill="none" strokeLinecap="round"/><circle cx="19" cy="18" r="3.2" fill="#DC2626"/><circle cx="29" cy="20" r="3.2" fill="#DC2626"/><circle cx="24" cy="30" r="2.8" fill="#DC2626"/></>,
	// 31 Cake
	<><rect x="22" y="10" width="4" height="12" rx="1" fill="#60A5FA"/><path d="M24 3c2.5 2.5 2.5 5 0 6.5-2.5-1.5-2.5-4 0-6.5z" fill="#F97316"/><rect x="7" y="22" width="34" height="19" rx="3" fill="#F472B6"/><path d="M7 28c4 3 8 3 12 0s8-3 12 0 6 3 10 0" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round"/><rect x="4" y="41" width="40" height="3" rx="1.5" fill="#9CA3AF"/></>,
	// 32 Ice cream
	<><path d="M14 24h20l-10 21z" fill="#D97706"/><path d="M17 28l11 8M31 28l-12 9" stroke="#92400E" strokeWidth="1.5"/><path d="M13 25A11 11 0 0 1 35 25Z" fill="#F9A8D4"/><circle cx="24" cy="10" r="2.6" fill="#DC2626"/></>,
	// 33 Cup
	<><path d="M17 11c-2-2 0-4 0-6M25 11c-2-2 0-4 0-6" stroke="#9CA3AF" strokeWidth="2" fill="none" strokeLinecap="round"/><path d="M32 18h3a5 5 0 0 1 0 10h-3" stroke="#0D9488" strokeWidth="3.5" fill="none"/><path d="M9 14h23v18a8 8 0 0 1-8 8h-7a8 8 0 0 1-8-8z" fill="#0D9488"/></>,
	// 34 Bone
	<><g fill="#D9C9A3"><rect x="11" y="20" width="26" height="8"/><circle cx="11" cy="18.5" r="5.5"/><circle cx="11" cy="29.5" r="5.5"/><circle cx="37" cy="18.5" r="5.5"/><circle cx="37" cy="29.5" r="5.5"/></g></>,
	// 35 Lambda
	<><g fill="none" stroke="#F2711C" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 6c5 0 7.5 2.5 10 7.5L38 42"/><path d="M24.5 20.5L10 42"/></g></>,
	// 36 Basket
	<><path d="M13 22a11 11 0 0 1 22 0" stroke="#92400E" strokeWidth="3" fill="none"/><path d="M7 22h34l-4 19H11z" fill="#B45309"/><path d="M9 28h30M10.5 35h27M18 22l1.5 19M24 22v19M30 22l-1.5 19" stroke="#78350F" strokeWidth="1.6"/></>,
	// 37 Anchor
	<><circle cx="24" cy="8.5" r="4" fill="none" stroke="#1E40AF" strokeWidth="3.5"/><path d="M24 13v29M16 20h16" stroke="#1E40AF" strokeWidth="3.5" strokeLinecap="round"/><path d="M8 31c2 7 8 11 16 11s14-4 16-11" stroke="#1E40AF" strokeWidth="3.5" fill="none" strokeLinecap="round"/><path d="M3 33l5-7 5 5zM45 33l-5-7-5 5z" fill="#1E40AF"/></>,
	// 38 House
	<><rect x="10" y="22" width="28" height="21" fill="#FDE68A"/><path d="M4 24L24 6l20 18z" fill="#B91C1C"/><rect x="20" y="31" width="8" height="12" fill="#92400E"/><rect x="13" y="27" width="5" height="5" fill="#60A5FA"/><rect x="30" y="27" width="5" height="5" fill="#60A5FA"/></>,
	// 39 Sailboat
	<><path d="M24 5v28" stroke="#78350F" strokeWidth="2"/><path d="M26 7l13 24H26z" fill="#F3F4F6" stroke="#9CA3AF" strokeWidth="1.5" strokeLinejoin="round"/><path d="M22 12L11 31h11z" fill="#F3F4F6" stroke="#9CA3AF" strokeWidth="1.5" strokeLinejoin="round"/><path d="M5 34h38l-6 9H11z" fill="#2563EB"/></>,
	// 40 Truck
	<><rect x="3" y="12" width="26" height="21" rx="2" fill="#DC2626"/><path d="M29 18h8l7 7v8H29z" fill="#DC2626"/><path d="M32 20.5h4l4 4.5h-8z" fill="#BAE6FD"/><circle cx="12" cy="35" r="5" fill="#111827"/><circle cx="36" cy="35" r="5" fill="#111827"/><circle cx="12" cy="35" r="2" fill="#E5E7EB"/><circle cx="36" cy="35" r="2" fill="#E5E7EB"/></>,
	// 41 Bicycle
	<><g fill="none" stroke="#111827" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="31" r="8"/><circle cx="37" cy="31" r="8"/><path d="M11 31l8-13h13l5 13M19 18l7 13H11M26 31l6-13M16 14h6M30 13l2 5"/></g></>,
	// 42 Rocket
	<><path d="M19 32h10l-5 13z" fill="#F97316"/><path d="M16 26l-7 10h8zM32 26l7 10h-8z" fill="#DC2626"/><path d="M24 3c8 6 10 17 8 29H16c-2-12 0-23 8-29z" fill="#E5E7EB" stroke="#9CA3AF" strokeWidth="1.5"/><circle cx="24" cy="17" r="4.5" fill="#3B82F6" stroke="#1E40AF" strokeWidth="1.5"/></>,
	// 43 Plane
	<><path d="M24 3c2 0 3 3 3 6v11l15 8v4l-15-4v9l5 4v3l-8-2-8 2v-3l5-4v-9L6 32v-4l15-8V9c0-3 1-6 3-6z" fill="#64748B"/></>,
	// 44 Umbrella
	<><path d="M24 7V3" stroke="#374151" strokeWidth="2.5" strokeLinecap="round"/><path d="M24 24v14a4 4 0 0 1-8 0" stroke="#374151" strokeWidth="3" fill="none" strokeLinecap="round"/><path d="M4 24a20 18 0 0 1 40 0c-3-3-7-3-10 0-3-3-7-3-10 0-3-3-7-3-10 0-3-3-7-3-10 0z" fill="#7C3AED"/></>,
	// 45 Crown
	<><path d="M6 16l9 9 9-15 9 15 9-9-4 24H10z" fill="#EAB308"/><circle cx="6" cy="15" r="3" fill="#EAB308"/><circle cx="24" cy="9" r="3" fill="#EAB308"/><circle cx="42" cy="15" r="3" fill="#EAB308"/><rect x="10" y="35" width="28" height="5" fill="#CA8A04"/><circle cx="24" cy="28" r="2.5" fill="#DC2626"/></>,
	// 46 Glasses
	<><circle cx="13" cy="26" r="8" fill="#BFDBFE"/><circle cx="35" cy="26" r="8" fill="#BFDBFE"/><g fill="none" stroke="#111827" strokeWidth="3" strokeLinecap="round"><circle cx="13" cy="26" r="8"/><circle cx="35" cy="26" r="8"/><path d="M21 25c2-2 4-2 6 0M5 24L2 17M43 24l3-7"/></g></>,
	// 47 Book
	<><path d="M5 10c7-2 13-2 19 2v29c-6-4-12-4-19-2z" fill="#1D4ED8"/><path d="M43 10c-7-2-13-2-19 2v29c6-4 12-4 19-2z" fill="#3B82F6"/><path d="M9 17c4-1 8-1 11 1M9 23c4-1 8-1 11 1M28 18c3-2 7-2 11-1M28 24c3-2 7-2 11-1" stroke="#DBEAFE" strokeWidth="1.6" fill="none" strokeLinecap="round"/></>,
	// 48 Pencil
	<><path d="M34 6l8 8-24 24-8-8z" fill="#FACC15"/><path d="M10 30l8 8-11 3z" fill="#FDE68A"/><path d="M7 41l2.5-6 3.5 3.5z" fill="#111827"/><path d="M34 6l8 8 2.5-2.5a3 3 0 0 0 0-4.2l-3.8-3.8a3 3 0 0 0-4.2 0z" fill="#F472B6"/></>,
	// 49 Scissors
	<><path d="M15 31L34 4M33 31L14 4" stroke="#6B7280" strokeWidth="4" strokeLinecap="round"/><circle cx="12" cy="36" r="6" fill="none" stroke="#DC2626" strokeWidth="3.5"/><circle cx="36" cy="36" r="6" fill="none" stroke="#DC2626" strokeWidth="3.5"/><circle cx="24" cy="17.6" r="2" fill="#374151"/></>,
	// 50 Light bulb
	<><path d="M24 4a13 13 0 0 0-8 23c2 2 3 4 3 7h10c0-3 1-5 3-7a13 13 0 0 0-8-23z" fill="#FDE047" stroke="#CA8A04" strokeWidth="1.5"/><rect x="19" y="35" width="10" height="7" rx="2" fill="#9CA3AF"/><path d="M21 44.5h6" stroke="#6B7280" strokeWidth="2.5" strokeLinecap="round"/></>,
	// 51 Clock
	<><circle cx="24" cy="24" r="19" fill="#fff" stroke="#111827" strokeWidth="3.5"/><path d="M24 9v3M24 36v3M9 24h3M36 24h3" stroke="#111827" strokeWidth="2.5" strokeLinecap="round"/><path d="M24 15v9l7 5" stroke="#111827" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round"/></>,
	// 52 Hourglass
	<><path d="M13 7h22c0 9-8 12-8 17s8 8 8 17H13c0-9 8-12 8-17s-8-8-8-17z" fill="#E0F2FE" stroke="#7DD3FC" strokeWidth="1.5"/><path d="M17 13h14c-1 4-5 6-7 8-2-2-6-4-7-8zM24 30c3 2 8 5 9 10H15c1-5 6-8 9-10z" fill="#D97706"/><path d="M10 5h28M10 43h28" stroke="#78350F" strokeWidth="3.5" strokeLinecap="round"/></>,
	// 53 Gift
	<><rect x="8" y="22" width="32" height="20" rx="2" fill="#2563EB"/><rect x="5" y="14" width="38" height="8" rx="2" fill="#1D4ED8"/><rect x="21" y="14" width="6" height="28" fill="#FACC15"/><path d="M24 14c-4-8-12-8-11-3 1 4 7 4 11 3zM24 14c4-8 12-8 11-3-1 4-7 4-11 3z" fill="#FACC15"/></>,
	// 54 Balloon
	<><path d="M24 40c-3 3 3 4 0 7" stroke="#6B7280" strokeWidth="1.5" fill="none"/><path d="M24 3c-9 0-14 7-14 14 0 10 9 17 14 19 5-2 14-9 14-19 0-7-5-14-14-14z" fill="#DC2626"/><path d="M21.5 36h5L24 40z" fill="#B91C1C"/><path d="M16 14a8 8 0 0 1 5-5" stroke="#FCA5A5" strokeWidth="2.5" fill="none" strokeLinecap="round"/></>,
	// 55 Kite
	<><path d="M24 37c-4 2 4 4 0 6s4 3 0 4" stroke="#F59E0B" strokeWidth="2" fill="none" strokeLinecap="round"/><path d="M24 3l14 15-14 19-14-19z" fill="#EC4899"/><path d="M24 3v34M10 18h28" stroke="#FDF2F8" strokeWidth="1.6"/></>,
	// 56 Ball
	<><circle cx="24" cy="24" r="19" fill="#F97316"/><g fill="none" stroke="#7C2D12" strokeWidth="2.2" strokeLinecap="round"><path d="M24 5v38M5 24h38"/><path d="M11 10c5 4 7.5 9 7.5 14s-2.5 10-7.5 14M37 10c-5 4-7.5 9-7.5 14s2.5 10 7.5 14"/></g></>,
	// 57 Guitar
	<><path d="M26 23L40 9" stroke="#78350F" strokeWidth="4" strokeLinecap="round"/><rect x="38" y="3" width="7" height="9" rx="1.5" fill="#451A03" transform="rotate(45 41.5 7.5)"/><circle cx="17" cy="33" r="10.5" fill="#B45309"/><circle cx="26" cy="24" r="7.5" fill="#B45309"/><circle cx="20" cy="30" r="3.2" fill="#451A03"/></>,
	// 58 Drum
	<><path d="M30 3l-7 10M40 5l-10 9" stroke="#78350F" strokeWidth="2.5" strokeLinecap="round"/><path d="M8 18v18c0 3 7 7 16 7s16-4 16-7V18c0 3-7 6-16 6S8 21 8 18z" fill="#C2410C"/><path d="M8 24l5 12 5-12 6 12 6-12 5 12 5-12" stroke="#FDE68A" strokeWidth="1.6" fill="none" strokeLinejoin="round"/><ellipse cx="24" cy="18" rx="16" ry="6" fill="#FDE68A" stroke="#92400E" strokeWidth="1.5"/></>,
	// 59 Trumpet
	<><rect x="10" y="12" width="3" height="9" rx="1" fill="#B45309"/><rect x="16" y="12" width="3" height="9" rx="1" fill="#B45309"/><rect x="22" y="12" width="3" height="9" rx="1" fill="#B45309"/><path d="M5 21h23l15-9v26l-15-9H5z" fill="#D97706"/><rect x="2" y="22" width="4" height="6" rx="1" fill="#92400E"/></>,
	// 60 Heart
	<><path d="M24 42S6 30 6 17a9 9 0 0 1 18-3 9 9 0 0 1 18 3c0 13-18 25-18 25z" fill="#E11D48"/></>,
	// 61 Magnet
	<><path d="M10 6v16a14 14 0 0 0 28 0V6h-9v16a5 5 0 0 1-10 0V6z" fill="#DC2626"/><rect x="10" y="6" width="9" height="7" fill="#D1D5DB"/><rect x="29" y="6" width="9" height="7" fill="#D1D5DB"/></>,
	// 62 Ladder
	<><path d="M14 4v40M34 4v40" stroke="#A16207" strokeWidth="4" strokeLinecap="round"/><path d="M14 11h20M14 20h20M14 29h20M14 38h20" stroke="#A16207" strokeWidth="3"/></>,
	// 63 Shoe
	<><path d="M4 34c0-6 2-14 4-18l8 2c2 4 6 6 10 6 6 0 14 2 16 8v4H4z" fill="#0EA5E9"/><path d="M3 36h40v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#F3F4F6" stroke="#9CA3AF" strokeWidth="1"/><path d="M14 22l4 3M18 20l4 3" stroke="#fff" strokeWidth="2" strokeLinecap="round"/></>,
];

type SasPictureProps = {
	/** 0-63, as src/core/crypto/sas.ts hands it out. */
	index: number;
	/** Its name, as the screen shows it; read out by screen readers. */
	label: string;
	size?: number;
	className?: string;
};

export function SasPicture(props: SasPictureProps): React.JSX.Element | null {
	const drawing = DRAWINGS[props.index];
	if (!Number.isInteger(props.index) || drawing === undefined) return null;
	const size = props.size ?? 72;
	return (
		<svg viewBox="0 0 48 48" width={size} height={size} role="img" aria-label={props.label} className={props.className}>
			{drawing}
		</svg>
	);
}
