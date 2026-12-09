/**
 * Guesses which of the shipped banner categories a note is "about", from its title (and, for a
 * note with no useful title, the start of its text).
 *
 * It started out giving search results with no picture something topical instead of a generic
 * glyph. Now it also picks the banner every card shows by default (noteBannerDefaults.ts), which
 * is a much bigger stage, so it got smarter. The obvious alternative, looking an image up on the
 * web from the note's title, is still not on the table, and not for fussy reasons: it would send
 * note titles ("biopsy results", "severance terms") to a third party from an app whose entire
 * premise is self-hosting, and it would need the network in a product where offline-first is the
 * one non-negotiable. This is local, instant and free, and it draws from the banner sets the app
 * already ships, so a guessed banner looks like it belongs next to a deliberately chosen one.
 *
 * It is decorative and it is allowed to be wrong. A miss costs a mildly odd picture, never a wrong
 * fact, so the matching leans towards answering rather than abstaining. But a title with no
 * recognisable keyword returns null rather than picking something arbitrary; the caller falls
 * back to the note's type.
 *
 * What "smarter" means here, all of it tested in tests/note-banner-category-guess.test.js:
 *
 * - Whole words, in any of their usual forms: "bake" catches "baking", "baked" and "baker"; "shop"
 *   catches "shopping". Short words only take a plain plural, so "cat" never matches "cater" and
 *   "pet" never matches "peter".
 * - Accents, apostrophes and hyphens don't matter: "Café", "Mom's bday", "Wi-Fi", "to-do".
 * - Words run together still count: "roadtrip", "todolist", "gamenight".
 * - The usual abbreviations: bday, xmas, appt, hw, mtg, pw, rx, diy, reno.
 * - Emoji are a clue (a weak one): 🛒, 🎁, ✈️, 🐶 and the like.
 * - Places people go on holiday are travel: "Vegas", "Banff", "Disney".
 * - Vague words are weak: "appointment", "list", "notes", "shopping" only win when nothing more
 *   specific is there. That's how "Dentist appointment" stays health, "Car appointment" doesn't
 *   become health, and "Gift shopping" is gifts rather than groceries.
 *
 * Scoring: a keyword scores its own length (a longer phrase is usually the stronger signal, so
 * "field trip" beats "trip" and "panel schedule" beats "schedule"); a weak keyword scores 2 and an
 * emoji 3, whatever their length. Highest score wins; a tie goes to the category listed first.
 * If a word genuinely belongs to two categories it is evidence for neither, and stays out.
 */

/** The categories in `public/CardBanners/{Dark,Light}/`. Keep in sync if art is ever added. */
export type NoteBannerCategory =
	| 'art' | 'calendar' | 'checklist' | 'coding' | 'contacts' | 'drawing' | 'finance' | 'fitness'
	| 'gaming' | 'garden' | 'gifts' | 'goals' | 'grocery' | 'health' | 'household' | 'ideas'
	| 'important' | 'industrial' | 'journal' | 'maintenance' | 'media' | 'music' | 'notes' | 'pets'
	| 'reading' | 'recipes' | 'reminder' | 'school' | 'security' | 'travel' | 'work';

// A leading "~" marks a weak keyword (see the scoring note above). Listed in tie-break order:
// specific subjects first, the catch-alls (reminder, calendar, checklist, notes) last.
const CATEGORY_KEYWORDS: Record<NoteBannerCategory, readonly string[]> = {
	travel: [
		'travel', 'trip', 'flight', 'hotel', 'booking', 'itinerary', 'passport', 'vacation', 'vacay', '~holiday', 'packing list',
		'airport', 'road trip', 'getaway', 'cruise', 'camping', 'campsite', 'beach', 'resort', 'airbnb', 'layover', 'carry on',
		'luggage', 'suitcase', 'visa', 'honeymoon', 'sightseeing', 'ski trip', 'backpacking', 'hostel',
		'vegas', 'las vegas', 'hawaii', 'maui', 'cancun', 'disney', 'disneyland', 'disney world', 'paris', 'london', 'rome',
		'tokyo', 'new york', 'nyc', 'mexico', 'europe', 'italy', 'spain', 'japan', 'bali', 'banff', 'jasper', 'whistler',
		'niagara', 'orlando', 'florida', 'caribbean', 'iceland', 'ireland', 'greece', 'portugal', 'thailand', 'costa rica',
		'puerto vallarta', 'tofino', 'kelowna',
	],
	grocery: [
		'grocery', 'groceries', 'groc', 'shopping list', 'supermarket', 'pantry', 'produce', 'costco', 'walmart', 'safeway',
		'loblaws', 'no frills', 'superstore', 'sobeys', 'save on foods', 'trader joes', 'whole foods', 'aldi', 'kroger',
		'farmers market', '~shopping', 'food list', 'milk', 'eggs', 'bread',
	],
	recipes: [
		'recipe', 'bake', 'cook', 'dinner', 'lunch', 'breakfast', 'brunch', 'meal prep', 'meal plan', 'meal', 'ingredients',
		'soup', 'cookie', 'cake', 'bbq', 'barbecue', 'grill', 'crockpot', 'slow cooker', 'instant pot', 'air fryer', 'marinade',
		'sauce', 'pizza', 'pasta', 'lasagna', 'chili', 'casserole', 'dessert', 'smoothie',
	],
	finance: [
		'budget', 'bank', 'banking', 'tax', 'cra', 'irs', 'expense', 'invoice', 'paycheck', 'payday', 'payroll', 'salary',
		'mortgage', 'loan', 'debt', 'credit card', 'rrsp', 'tfsa', 'resp', '401k', 'investment', 'invest', 'stock', 'crypto',
		'bitcoin', 'net worth', 'bills', 'rent', 'receipt', 'insurance', 'savings', 'money', 'spending', 'retirement',
		'pension', 'promo code', 'discount code', 'coupon',
	],
	health: [
		'doctor', 'dr appt', 'dentist', 'dental', 'orthodontist', 'optometrist', 'eye exam', 'eye doctor', 'physio',
		'physiotherapy', 'chiro', 'chiropractor', 'massage', 'prescription', 'rx', 'meds', 'medication', 'pharmacy', 'clinic',
		'hospital', 'surgery', 'blood work', 'bloodwork', 'lab results', 'vaccine', 'vaccination', 'flu shot', 'allergy',
		'symptom', 'therapy', 'therapist', 'counselling', 'counseling', 'mental health', 'medical', 'checkup', 'check up',
		'vitamin', 'supplement', 'diagnosis', 'sick', 'covid', 'band aid',
	],
	fitness: [
		'workout', 'fitness', 'gym', 'exercise', 'training plan', 'marathon', 'half marathon', '5k', '10k', 'cardio', 'yoga',
		'lifting', 'weightlifting', 'personal best', 'hike', 'cycling', 'bike ride', 'swim', 'crossfit', 'pilates',
		'stretching', 'diet', 'calorie', 'macros', 'protein', 'steps', 'jogging', 'running', 'run club', 'triathlon', 'squat',
		'push ups', 'bench press', 'spin class',
	],
	pets: [
		'pet', 'dog', 'doggo', 'pup', 'puppy', 'cat', 'kitty', 'kitten', 'vet', 'vet appointment', 'vet visit', 'grooming',
		'groomer', 'dog food', 'cat food', 'litter', 'kibble', 'aquarium', 'fish tank', 'hamster', 'bunny', 'rabbit', 'horse',
		'dog walker', 'pet sitter', 'flea', 'heartworm', 'leash',
	],
	garden: [
		'garden', 'plant', 'seed', 'yard', 'yard work', 'lawn', 'mowing', 'compost', 'watering', 'flower', 'tomato',
		'tomatoes', 'veggies', 'vegetable garden', 'greenhouse', 'houseplant', 'tree', 'mulch', 'weed', 'landscaping',
		'raised bed', 'seedling', 'harvest', 'herbs', 'fertilizer', 'pruning', 'watering schedule',
	],
	gaming: [
		'game', 'steam', 'xbox', 'playstation', 'ps5', 'ps4', 'nintendo', 'minecraft', 'fortnite', 'zelda', 'pokemon', 'dnd',
		'dungeons', 'board game', 'game night', 'campaign', 'mods', 'speedrun', 'esports', 'video game',
	],
	music: [
		'music', 'song', 'lyrics', 'playlist', 'album', 'band', 'concert', 'chords', 'setlist', 'guitar', 'piano', 'spotify',
		'karaoke', 'gig', 'music festival', 'ukulele', 'violin', 'drums', 'choir', 'mixtape', 'dj', 'vinyl',
	],
	media: [
		'movie', 'film', 'series', 'watchlist', 'watch list', 'to watch', 'tv show', 'tv', 'documentary', 'netflix',
		'disney plus', 'hbo', 'crave', 'prime video', 'youtube', 'anime', 'episode',
	],
	reading: [
		'book', 'reading', 'reading list', 'to read', 'novel', 'kindle', 'audiobook', 'audible', 'article', 'chapter',
		'library', 'podcast', 'book club', 'goodreads', 'poem', 'poetry',
	],
	school: [
		'lecture', 'homework', 'hw', 'exam', 'midterm', 'final exam', 'quiz', 'assignment', 'semester', 'term paper',
		'coursework', 'course', 'syllabus', 'thesis', 'study guide', 'study', 'essay', 'lab report', 'tutor', 'school',
		'college', 'university', 'kindergarten', 'teacher', 'lesson plan', 'field trip', 'report card', '~class',
	],
	work: [
		'meeting', 'mtg', 'standup', 'stand up', 'one on one', '1 on 1', 'client', 'deadline', 'performance review',
		'onboarding', 'interview', 'retro', 'retrospective', 'roadmap', 'sprint', 'presentation', 'slides', 'slide deck',
		'pitch deck', 'timesheet',
		'office', 'coworker', 'boss', 'job', 'job search', 'job application', 'resume', 'cover letter', 'quarterly', 'kpi',
	],
	coding: [
		'code', 'bug report', 'bugfix', 'bug', 'api', 'repo', 'git', 'github', 'gitlab', 'pull request', 'deploy', 'refactor',
		'changelog', 'release notes', 'database', 'regex', 'stack trace', 'frontend', 'backend', 'typescript', 'javascript',
		'python', 'sql', 'migration', 'feature request', 'docker', 'kubernetes', 'server', 'linux', 'script', 'npm', 'react',
		'css', 'html', 'json', 'yaml', 'terminal', 'shell script', 'bash', 'homelab', 'home lab', 'self hosted', 'selfhosted',
		'nginx', 'cloudflare', 'dns', 'ssh', 'vps', 'raspberry pi', 'arduino', 'unraid', 'vs code', 'vscode',
	],
	industrial: [
		'equipment', 'warehouse', 'inventory', 'shipment', 'machinery', 'jobsite', 'job site', 'conduit', 'wiring', 'breaker',
		'electrical panel', 'panel schedule', 'work order', 'purchase order', 'site visit', 'forklift', 'scaffold',
		'scaffolding', 'lockout', 'material list', 'materials', 'takeoff', 'load calc', 'load calculation', 'switchgear',
		'transformer',
	],
	maintenance: [
		'repair', 'maintenance', 'oil change', 'tire', 'winter tires', 'brakes', 'mechanic', '~car', 'car service',
		'renovation', 'reno', 'diy', 'plumbing', 'plumber', 'hvac', 'furnace', 'roof', 'gutters', 'leak', 'deck', 'fence',
		'drywall', 'flooring', 'home depot', 'lowes', 'canadian tire', 'handyman', 'contractor', 'tune up', 'garage', '~fix',
	],
	household: [
		'chore', 'cleaning', '~clean', 'laundry', 'dishes', 'vacuum', 'declutter', 'organize', 'organizing', 'furniture',
		'decor', 'decorating', 'moving house', 'moving', '~move', '~house', '~home', 'apartment', 'condo', 'ikea',
		'spring cleaning', 'deep clean', 'housekeeping',
	],
	security: [
		'password', 'pw', 'pwd', 'passcode', 'login', 'credential', 'recovery code', 'backup code', '2fa', 'mfa', 'wifi',
		'wi fi', 'wifi password', 'wi fi password', 'security', 'alarm code', 'gate code', 'door code', 'garage code',
		'lock combo', 'combination lock', 'pin code', 'api key', 'ssh key', 'vault', 'encryption',
	],
	contacts: [
		'contact', 'phone number', 'address', 'address book', 'emails', 'email list', 'emergency contacts', 'family tree',
		'neighbours', 'neighbors', 'directory', 'rolodex',
	],
	gifts: [
		'gift', 'gift ideas', 'wishlist', 'wish list', 'christmas list', 'xmas list', 'xmas', 'christmas', 'hanukkah',
		'present', 'secret santa', 'stocking stuffers', 'gift shopping', 'christmas shopping', 'birthday gift',
		'birthday present', 'birthday ideas', 'santa', 'registry', 'valentines', 'mothers day', 'fathers day',
	],
	goals: [
		'goal', 'resolution', 'habit', 'okr', 'milestone', 'bucket list', 'new year', 'new years resolution', 'vision board',
		'habit tracker', 'streak', 'game plan', 'achievement', 'ambition',
	],
	art: [
		'art', 'painting', 'illustration', 'artwork', 'mood board', 'moodboard', 'watercolor', 'watercolour', 'sketchbook',
		'craft', 'crafting', 'knitting', 'crochet', 'sewing', 'pottery', 'calligraphy', 'photography', 'canvas',
	],
	drawing: [
		'drawing', 'sketch', 'doodle', 'diagram', 'flowchart', 'flow chart', 'wireframe', 'mockup', 'floor plan', 'floorplan',
		'blueprint', 'schematic', 'whiteboard', 'mind map', 'mindmap',
	],
	journal: [
		'journal', 'journaling', 'diary', 'daily log', 'dear diary', 'gratitude', 'reflection', 'today i', 'morning pages',
		'dream journal', 'dreams', 'mood tracker', 'daily notes',
	],
	ideas: [
		'idea', 'brainstorm', 'brain dump', 'braindump', 'concept', 'thought', 'random thoughts', 'inspiration',
		'shower thoughts', 'musing', 'what if', 'someday',
	],
	important: [
		'important', 'urgent', 'asap', 'critical', 'emergency', 'warranty', 'contract', 'legal', 'lawyer', 'do not lose',
		'serial number', 'policy number', 'sin number', 'ssn', 'account number',
	],
	reminder: [
		'reminder', 'remember', 'remember to', 'dont forget', 'do not forget', 'follow up', 'pick up', 'pickup', 'errand',
		'to remember', 'call back', 'renew', 'renewal',
	],
	calendar: [
		// "Schedule" is weak: "planting schedule" is about planting, "work schedule" about work.
		'~schedule', 'calendar', 'agenda', 'birthday', 'bday', 'b day', 'anniversary', 'wedding', 'party', 'christmas party',
		'~event', 'events', 'rsvp', 'reunion', 'weekend plans', '~plans', '~appointment', '~appt', 'thanksgiving', 'easter',
		'halloween', 'new years eve', 'canada day', 'long weekend',
	],
	checklist: [
		'checklist', 'check list', 'todo', 'to do', 'to do list', 'todo list', 'punch list', 'task', 'task list', '~list',
	],
	notes: ['~note', 'memo', 'jot', 'jottings', 'scratch pad', 'scratchpad', 'misc', 'miscellaneous', 'random', 'quick note'],
};

// Emoji, by category. A weak clue: it only decides a title with no real word in it.
const CATEGORY_EMOJI: Partial<Record<NoteBannerCategory, readonly string[]>> = {
	travel: ['✈', '🧳', '🏖', '🏝', '🗺', '🌴', '⛺', '🏨', '🛫', '🛬'],
	grocery: ['🛒', '🥦', '🥕', '🍎'],
	recipes: ['🍳', '🍰', '🍪', '🥘', '🍲', '🍝', '🍕', '🧁', '🥧'],
	finance: ['💰', '💵', '💳', '🏦', '💸'],
	health: ['🏥', '💊', '🩺', '🦷'],
	fitness: ['💪', '🏋', '🏃', '🚴', '🧘'],
	pets: ['🐶', '🐕', '🐱', '🐈', '🐾', '🐟', '🐰'],
	garden: ['🌱', '🌻', '🌷', '🌿', '🪴', '🍅'],
	gaming: ['🎮', '🕹', '🎲'],
	music: ['🎵', '🎶', '🎸', '🎹', '🎤', '🎧'],
	media: ['🎬', '🍿', '📺'],
	reading: ['📚', '📖'],
	school: ['🎓', '🏫'],
	work: ['💼', '📊'],
	coding: ['💻', '🖥', '⌨', '🐛'],
	maintenance: ['🔧', '🛠', '🔨', '🪛'],
	household: ['🏠', '🧹', '🧺', '🛋'],
	security: ['🔒', '🔑', '🔐'],
	contacts: ['📞', '📇', '☎'],
	gifts: ['🎁', '🎄', '🎅'],
	goals: ['🎯', '🏆'],
	art: ['🎨', '🖌', '🖍'],
	drawing: ['📐'],
	journal: ['📓', '📔'],
	ideas: ['💡', '🧠'],
	important: ['⚠', '❗', '‼', '🚨'],
	reminder: ['⏰', '🔔'],
	calendar: ['📅', '📆', '🎂', '🎉', '🥳'],
	checklist: ['✅', '☑'],
	notes: ['📝', '🗒'],
};

const WEAK_SCORE = 2;
const EMOJI_SCORE = 3;
/** How much of a note's text is read when its title says nothing (its first line or two). */
const BODY_SAMPLE_CHARS = 160;

/** Lower case, no accents, apostrophes gone ("mom's" -> "moms"), everything else a word break. */
function tokenize(text: string): string[] {
	return text
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/['’]/g, '')
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
}

const VOWEL = /[aeiou]/;

/** The forms of a word that count as the word: plurals, -ing, -ed, -er and friends. */
function wordForms(word: string): Set<string> {
	const forms = new Set([word, `${word}s`, `${word}es`]);
	// Short words only take a plain plural: "cat" must never match "cater", nor "pet" "peter".
	if (word.length < 4) return forms;
	for (const ending of ['ed', 'ing', 'er', 'ers']) forms.add(word + ending);
	const last = word[word.length - 1];
	if (last === 'e') {
		const stem = word.slice(0, -1);
		for (const ending of ['ing', 'ed', 'er', 'ers']) forms.add(stem + ending);
	}
	if (last === 'y' && !VOWEL.test(word[word.length - 2])) {
		const stem = word.slice(0, -1);
		forms.add(`${stem}ies`);
		forms.add(`${stem}ied`);
	}
	// Consonant-vowel-consonant doubles before an ending: shop -> shopping, plan -> planning.
	if (!VOWEL.test(last) && !'wxy'.includes(last) && VOWEL.test(word[word.length - 2]) && !VOWEL.test(word[word.length - 3])) {
		for (const ending of ['ing', 'ed', 'er']) forms.add(word + last + ending);
	}
	return forms;
}

type Keyword = { category: NoteBannerCategory; words: string[]; forms: Set<string>[]; joined: Set<string>; score: number; weak: boolean };

const KEYWORDS: Keyword[] = (Object.entries(CATEGORY_KEYWORDS) as [NoteBannerCategory, readonly string[]][]).flatMap(
	([category, entries]) => entries.map((entry): Keyword => {
		const weak = entry.startsWith('~');
		const words = tokenize(weak ? entry.slice(1) : entry);
		return {
			category,
			words,
			forms: words.map(wordForms),
			// "road trip" written as "roadtrip", "to do list" as "todolist".
			joined: words.length > 1 ? wordForms(words.join('')) : new Set(),
			score: weak ? WEAK_SCORE : words.join(' ').length,
			weak,
		};
	}),
);
const CATEGORY_ORDER = new Map((Object.keys(CATEGORY_KEYWORDS) as NoteBannerCategory[]).map((category, index) => [category, index]));

function matches(tokens: readonly string[], keyword: Keyword): boolean {
	const { words, forms, joined } = keyword;
	for (let start = 0; start + words.length <= tokens.length; start += 1) {
		if (words.every((_word, offset) => forms[offset].has(tokens[start + offset]))) return true;
	}
	return joined.size > 0 && tokens.some((token) => joined.has(token));
}

function bestCategory(text: string, includeWeak: boolean): NoteBannerCategory | null {
	const tokens = tokenize(text);
	let best: NoteBannerCategory | null = null;
	let bestScore = 0;
	const consider = (category: NoteBannerCategory, score: number): void => {
		if (score > bestScore || (score === bestScore && best && (CATEGORY_ORDER.get(category) ?? 0) < (CATEGORY_ORDER.get(best) ?? 0))) {
			best = category;
			bestScore = score;
		}
	};
	for (const keyword of KEYWORDS) {
		if (keyword.weak && !includeWeak) continue;
		if (keyword.score < bestScore) continue;
		if (matches(tokens, keyword)) consider(keyword.category, keyword.score);
	}
	if (includeWeak && bestScore < EMOJI_SCORE) {
		for (const [category, emoji] of Object.entries(CATEGORY_EMOJI) as [NoteBannerCategory, readonly string[]][]) {
			if (emoji.some((mark) => text.includes(mark))) consider(category, EMOJI_SCORE);
		}
		// A currency sign in a title is about money.
		if (/[$€£¥]/.test(text)) consider('finance', EMOJI_SCORE);
	}
	return best;
}

/**
 * The best category for a note, or null when nothing matches confidently.
 *
 * `body` is only read when the title says nothing, and only its start: a note's first line or two
 * is usually what it's about, and the rest is noise that would match everything eventually. Weak
 * words and emoji don't count there either, for the same reason.
 */
export function guessNoteBannerCategory(title: string, body?: string | null): NoteBannerCategory | null {
	const heading = String(title ?? '').trim();
	const fromTitle = heading.length > 0 ? bestCategory(heading, true) : null;
	if (fromTitle) return fromTitle;
	const sample = String(body ?? '').slice(0, BODY_SAMPLE_CHARS).trim();
	return sample ? bestCategory(sample, false) : null;
}
