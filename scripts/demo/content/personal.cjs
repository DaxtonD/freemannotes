'use strict';

// Everybody's own Personal workspace, plus the notes they share one by one. See seed.cjs for what
// each field does. The Pine Lake notes are the camping group: nobody made a workspace for it, they
// just share notes with each other, which is the other way the app gets used.

const maya = {
	personal: 'maya',
	labels: { Health: '#4dbd7f', Money: '#d59c41', Learning: '#5e9dff', Ideas: '#df80b5' },
	collections: ['Health', 'Learning', 'Money', 'Someday'],
	notes: [
		{
			key: 'maya-today', title: 'Today', created: 1.2, updated: 0.02, opened: 0.02, pinnedBy: ['maya'], colors: { maya: 'yellow' },
			items: `
				Send the [[bakery-quote]]
				Sign Ellie's trip form
				30 minutes of Spanish
				Easy 5 km before dinner
				[x] Call the dentist
				[x] Renew library card
			`,
		},
		{
			key: 'maya-run', title: 'Half marathon training', created: 41, updated: 0.9, labels: ['Health'], collection: 'Health',
			banner: 'fitness.svg', colors: { maya: 'green' },
			body: `
				Race day is **nine weeks out**. Goal: finish smiling, under 2:15.

				| Week | Long run | How it felt |
				| 1 | 8 km | Fine |
				| 2 | 10 km | Legs like wood |
				| 3 | 11 km | Great, new shoes |
				| 4 | 8 km | Rest week |
				| 5 | 13 km | Best one yet |
			`,
		},
		{
			key: 'maya-books', title: 'Books to read', created: 130, updated: 3, labels: ['Learning'], collection: 'Learning', colors: { maya: 'indigo' },
			share: { grace: { days: 1.8 }, leo: { days: 5, declined: true } },
			items: `
				The lighthouse one Grace won't stop talking about
				Anything short for the plane
				The bread book
				[x] Ellie's dragon book (it was good!)
				[x] The project management one from work
			`,
		},
		{
			key: 'maya-gifts', title: 'Gift ideas', created: 75, updated: 2.5, labels: ['Ideas'], banner: 'gifts.svg', colors: { maya: 'pink' },
			body: `
				**Sam:** the good coffee grinder, not the loud one
				**Ellie:** climbing class, art markers
				**Mom:** framed photo from the lake
				**Grace:** book club survival kit
			`,
		},
		{
			key: 'maya-balcony', title: 'Balcony garden', created: 85, updated: 13, labels: ['Ideas'], banner: 'garden.svg', colors: { maya: 'lime' },
			body: `
				- Tomatoes: the small red ones did best
				- Basil: hates wind, move it behind the chair
				- Mint: ==red:never plant it outside a pot again==
				- Next year: strawberries in the hanging basket
			`,
		},
		{
			key: 'maya-spanish', title: 'Spanish, week 6', created: 4, updated: 0.95, labels: ['Learning'], collection: 'Learning',
			body: `
				| Spanish | English |
				| la cuenta | the bill |
				| ya casi | almost there |
				| me da igual | I don't mind |
				| hace falta | it's needed |

				*Ya casi termino la lista.*
			`,
		},
		{
			key: 'maya-car', title: 'Car service log', created: 170, updated: 16, reminder: { for: 'maya', in: 11, hour: 8 }, colors: { maya: 'gray' },
			body: `
				| Km | What |
				| 61,200 | Oil and filter |
				| 64,800 | Front brake pads |
				| 68,500 | Oil, rotated tires |
				| 72,000 | ==yellow:Due: oil, cabin filter== |
			`,
		},
		{
			key: 'maya-savings', title: 'Savings goals', created: 100, updated: 10, labels: ['Money'], collection: 'Money', banner: 'finance.svg',
			body: `
				[x] Emergency fund, three months
				[ ] Vacation, 60% there
				[ ] New roof, one day
				[ ] Canoe (Sam doesn't know yet)
			`,
		},
		{
			key: 'maya-talk', title: 'Lunch and learn: reading a quote', created: 9, updated: 1.4, labels: ['Learning'], collection: 'Learning', colors: { maya: 'violet' },
			body: `
				##+ Opening
				Why two quotes for the same job can be 40% apart.

				##+ The middle
				- What's included, line by line
				- What's *not* included, which matters more
				- Allowances, and why they grow

				##+ Ending
				One page checklist people can take home.
			`,
		},
		{
			key: 'maya-sunday', title: 'Sunday', created: 5.3, updated: 5.3, banner: 'journal.svg', colors: { maya: 'lavender' },
			body: `
				Pancakes, rain, nobody looked at a clock until two.

				> Ellie: "If we never do anything on Sundays, that's doing something."
			`,
		},
		{
			key: 'maya-sourdough', title: 'Sourdough log', created: 58, updated: 6, labels: ['Ideas'], collection: 'Someday', colors: { maya: 'sand' },
			body: `
				**Loaf 1:** a brick
				**Loaf 2:** a slightly better brick
				**Loaf 3:** holes! actual holes!
				**Loaf 4:** gave half to Grace, she asked for more

				70% water, overnight in the fridge, hottest oven it'll do.
			`,
		},
		{
			key: 'maya-photo', title: 'Camera cheat sheet', created: 48, updated: 22, labels: ['Learning'], collection: 'Learning',
			add: 'a couple of your own nice photos',
			body: `
				| Want | Turn |
				| Blurry background | Aperture down to f/2 |
				| Freeze Biscuit | Shutter 1/1000 |
				| Silky water | Shutter 1 s, use the tripod |
				| Less grain | ISO down |
			`,
		},
		{
			key: 'maya-spare-room', title: 'Spare room ideas', created: 37, updated: 8, labels: ['Ideas'], collection: 'Someday',
			items: `
				Desk under the window
				Wall shelves, oak or painted
				Fold-down bed for guests
				Better light for video calls
			`,
		},
		{
			key: 'maya-move', title: 'Moving checklist', created: 205, updated: 190, archived: 185,
			items: `
				[x] Book the truck
				[x] Change the address everywhere
				[x] Feed the friends who carried the couch
			`,
		},
		{
			key: 'maya-conference', title: 'Conference notes', created: 140, updated: 138, archived: 100,
			body: `
				Best talk: the one about saying no to small jobs.
			`,
		},
		{
			key: 'maya-parking', title: 'Parked on P3, row F', created: 9, updated: 9, trashed: 4,
			body: `
				By the blue pillar.
			`,
		},
	],
};

const sam = {
	personal: 'sam',
	labels: { Garage: '#728197' },
	notes: [
		{
			key: 'sam-canoe', title: 'Canoe repair', created: 26, updated: 3, labels: ['Garage'], colors: { sam: 'teal' },
			items: `
				Sand the old patch
				Two coats of epoxy, a day apart
				New seat webbing
				[x] Find the leak
			`,
		},
		{ key: 'sam-coffee', title: 'Coffee that worked', created: 55, updated: 11, body: `18 g in, 36 g out, 28 seconds. ==green:Don't touch the grinder.==` },
		{ key: 'sam-surprise', title: "Maya's birthday", created: 13, updated: 1, colors: { sam: 'magenta' }, items: `
				Book the table for eight
				Ask @grace to bring the cake
				Keep @ellie from telling her
			` },
	],
};

const ellie = {
	personal: 'ellie',
	labels: { Art: '#df80b5' },
	notes: [
		{ key: 'ellie-dragons', title: 'Dragon names', created: 31, updated: 2, labels: ['Art'], colors: { ellie: 'mint' }, body: `
				- Emberlyn
				- Sir Toasty
				- Moss
				- Kevin
			` },
		{ key: 'ellie-songs', title: 'Songs to learn on guitar', created: 44, updated: 6, banner: 'music.svg', items: `
				The easy one with three chords
				The campfire one
				[x] Happy birthday (for Mom!!)
			` },
		{ key: 'ellie-science', title: 'Volcano vs battery', created: 5, updated: 0.8, colors: { ellie: 'cyan' }, body: `
				| | Volcano | Battery |
				| Mess | Huge | None |
				| Done before | Every year | Not by me |
				| Cool factor | 8 | 9 |
			` },
	],
};

const marcus = {
	personal: 'marcus',
	labels: { Family: '#f0c74d' },
	notes: [
		{ key: 'marcus-chili', title: 'Chili, competition version', created: 90, updated: 14, labels: ['Family'], banner: 'recipes.svg', body: `
				- Three kinds of chili, toasted
				- Dark beer, one for the pot
				- Four hours, lid off for the last one
			` },
		{ key: 'marcus-hockey', title: 'Coaching: Saturday drills', created: 19, updated: 2, colors: { marcus: 'blue' }, items: `
				Skating, no pucks, 10 minutes
				Passing in threes
				Small game, both nets on one side
				[x] Bring the extra water bottles
			` },
		{ key: 'marcus-shop', title: 'Shop improvements', created: 47, updated: 9, body: `
				1. Pipe rack by the door
				2. Better lights over the bench
				3. A coffee maker that works
			` },
	],
};

const priya = {
	personal: 'priya',
	labels: { Exam: '#9a76de' },
	notes: [
		{ key: 'priya-exam', title: "Master's exam study plan", created: 60, updated: 1, labels: ['Exam'], pinnedBy: ['priya'], colors: { priya: 'purple' }, items: `
				Load calculations
				Grounding and bonding
				Motor circuits
				[x] Conductor sizing
				[x] Box fill
			` },
		{ key: 'priya-climb', title: 'Climbing log', created: 72, updated: 4, banner: 'fitness.svg', body: `
				Finally got the ==pink:pink one by the window==. Took eleven tries and most of my skin.
			` },
		{ key: 'priya-trip', title: 'Visit home', created: 29, updated: 7, body: `
				Flights are cheapest mid-month. Bring Amma the good maple syrup.
			` },
	],
};

const tom = {
	personal: 'tom',
	notes: [
		{ key: 'tom-truck', title: 'Truck fund', created: 81, updated: 5, colors: { tom: 'copper' }, body: `
				**$6,400** of $9,000. No more takeout on weekdays.
			` },
		{ key: 'tom-bend', title: 'Bending cheat sheet', created: 77, updated: 20, body: `
				| Angle | Multiplier |
				| 10° | 5.76 |
				| 22.5° | 2.61 |
				| 30° | 2.0 |
				| 45° | 1.41 |
				| 60° | 1.15 |

				Offset height x multiplier = distance between bends.
			` },
	],
};

const jonah = {
	personal: 'jonah',
	labels: { 'Pine Lake': '#97c94c' },
	collections: ['Trips', 'Trips/Pine Lake'],
	notes: [
		{
			key: 'pine-packing', title: 'Pine Lake packing list', created: 18, updated: 0.2, labels: ['Pine Lake'], collection: 'Trips/Pine Lake',
			banner: 'travel.svg', pinnedBy: ['jonah'], colors: { jonah: 'olive', maya: 'olive' },
			share: { maya: { folder: 'Pine Lake', days: 17 }, grace: { days: 17 }, leo: { days: 16 } },
			items: `
				Shelter
				  [x] Big tent @jonah
				  Small tent @leo
				  Tarp and rope
				Kitchen
				  [x] Stove
				  Fuel, two canisters
				  Cooler @maya
				Water
				  Filter
				  Two big jugs
				First aid kit @grace
				Headlamps, one each
				[x] Cards
			`,
		},
		{
			key: 'pine-route', title: 'Pine Lake route and timing', created: 17, updated: 2, labels: ['Pine Lake'], collection: 'Trips/Pine Lake', colors: { jonah: 'teal' },
			share: { maya: { folder: 'Pine Lake', days: 16 }, grace: { days: 16 }, leo: { days: 16, role: 'VIEWER' } },
			body: `
				Leave Friday at **3:00** from Maya's place. Two cars.

				1. Last gas and ice in town
				2. Turn at the old fire tower, *not* the first gravel road
				3. Gate closes at 9:00

				==orange:No signal after the tower.== Open this note before you leave, it works offline.
			`,
		},
		{
			key: 'pine-campsite', title: 'Campsite 14 layout', created: 15, updated: 4, labels: ['Pine Lake'], collection: 'Trips/Pine Lake',
			share: { maya: { folder: 'Pine Lake', days: 14 }, grace: { days: 14 } },
			add: 'a quick hand sketch: tents, fire pit, path to the lake',
			body: `
				Tents on the high side, kitchen under the big pine, fire pit by the water. Same as last year but ==green:further from the road==.
			`,
		},
		{ key: 'jonah-records', title: 'Records to look for', created: 110, updated: 12, banner: 'music.svg', items: `
				The live one with the train on the cover
				Anything on the blue label
				[x] The one Leo scratched
			` },
		{ key: 'jonah-standup', title: 'Monday standup', created: 2, updated: 1, colors: { jonah: 'slate' }, body: `
				- Finished the import screen
				- Today: the failing test nobody wants
				- Blocked on: coffee
			` },
	],
};

const grace = {
	personal: 'grace',
	labels: { 'Pine Lake': '#97c94c', Clinic: '#4abec8' },
	notes: [
		{
			key: 'pine-costs', title: 'Pine Lake shared costs', created: 14, updated: 0.4, labels: ['Pine Lake'], banner: 'finance.svg', colors: { grace: 'amber', maya: 'amber' },
			share: { maya: { folder: 'Pine Lake', days: 13 }, jonah: { days: 13 }, leo: { days: 12 } },
			body: `
				| What | Who paid | Cost |
				| Campsite, 2 nights | Jonah | $76 |
				| Firewood | Leo | $24 |
				| Food | Grace | $142 |
				| Ice and gas | Maya | $58 |
				| **Total** | | **$300** |

				That's **$75 each**. Leo owes me $51, as usual.
			`,
		},
		{
			// An empty folder name puts it at the top of Shared With Me instead of inside a folder.
			key: 'pine-photos', title: 'Last summer at the lake', created: 20, updated: 1.7, labels: ['Pine Lake'], banner: 'travel.svg', colors: { grace: 'sky', maya: 'sky' },
			share: { maya: { folder: '', days: 19 }, jonah: { days: 19 }, leo: { days: 18 } },
			add: 'a handful of lake, campfire or canoe photos (this one looks best with lots)',
			body: `
				Everybody add your best ones! Yes, even the one where Leo falls off the dock.
			`,
		},
		{ key: 'grace-cake', title: 'Cake for Maya', created: 10, updated: 1, colors: { grace: 'rose' }, body: `
				Lemon, two layers, raspberry in the middle. Don't put it in a note she can see. Oh.
			` },
		{ key: 'grace-shifts', title: 'Shift swaps', created: 22, updated: 3, labels: ['Clinic'], items: `
				Take Dee's Tuesday
				Ask for the long weekend off
				[x] Swap with Omar
			` },
		{
			// Maya has no access yet, so mentioning her makes the app invent an invitation.
			key: 'grace-potluck', title: 'Potluck at my place', created: 1.5, updated: 0.3, colors: { grace: 'coral' },
			body: `
				Sunday at 5, kids and dogs welcome.

				- Leo: something grilled
				- Jonah: chairs and a playlist
				- Dessert: @maya, please, that banana bread
			`,
		},
	],
};

const leo = {
	personal: 'leo',
	labels: { 'Pine Lake': '#97c94c' },
	notes: [
		{
			key: 'pine-menu', title: 'Camp menu', created: 13, updated: 1.3, labels: ['Pine Lake'], banner: 'recipes.svg', colors: { leo: 'orange', maya: 'orange' },
			share: { maya: { folder: 'Pine Lake', days: 12 }, jonah: { days: 12 }, grace: { days: 11 } },
			body: `
				**Friday:** sausages on sticks, no dishes
				**Saturday breakfast:** pancakes, real maple syrup
				**Saturday dinner:** foil packets, potatoes and peppers
				**Sunday:** whatever survived

				Marshmallows are ==pink:a food group==.
			`,
		},
		{
			key: 'pine-forgot', title: 'What we forgot last time', created: 12, updated: 5, labels: ['Pine Lake'], colors: { leo: 'brown' },
			share: { maya: { folder: 'Pine Lake', days: 10 }, jonah: { days: 10 } },
			items: `
				Can opener
				Second lighter
				Dry socks, Leo
				A tent pole (the important one)
			`,
		},
		{
			key: 'leo-paddle', title: 'Paddle routes', created: 6, updated: 0.5, banner: 'travel.svg', colors: { leo: 'sky' },
			share: { maya: { pending: true }, jonah: { days: 4 } },
			body: `
				- **Short:** around the island, 1 hour
				- **Medium:** to the falls and back, 3 hours
				- **Long:** the whole north arm, pack a lunch
			`,
		},
		{ key: 'leo-bike', title: 'Bike parts', created: 36, updated: 9, items: `
				Chain, 11 speed
				Bar tape, not white
				[x] Brake pads
			` },
	],
};

const bookclub = {
	workspace: 'bookclub',
	labels: { 'Next up': '#9a76de' },
	notes: [
		{ key: 'club-rules', by: 'grace', title: 'Book club rules', created: 24, updated: 20, banner: 'reading.svg', body: `
				1. You don't have to finish the book.
				2. You do have to bring snacks.
				3. We talk about the book for at least ten minutes.
			` },
		{ key: 'club-next', by: 'leo', title: 'What to read next', created: 12, updated: 2, labels: ['Next up'], items: `
				The lighthouse one
				Something funny, please
				A mystery under 300 pages
			` },
	],
};

module.exports = [maya, sam, ellie, marcus, priya, tom, jonah, grace, leo, bookclub];
