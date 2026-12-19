'use strict';

// The Bennetts' shared Home workspace. See seed.cjs for what each field does.

module.exports = {
	workspace: 'home',
	labels: {
		Food: '#4dbd7f',
		Chores: '#ef7a43',
		School: '#9a76de',
		Bills: '#d95c67',
		'Fun stuff': '#f0c74d',
	},
	collections: ['Kitchen', 'Kitchen/Recipes', 'House', 'House/Projects', 'Family'],
	notes: [
		{
			key: 'groceries', by: 'sam', title: 'Groceries', created: 46, updated: 0.05, opened: 0.05,
			labels: ['Food'], collection: 'Kitchen', banner: 'grocery.svg',
			pinnedBy: ['maya', 'sam'], colors: { maya: 'green', sam: 'green' },
			items: `
				Produce
				  Bananas
				  Spinach, the big bag
				  Lemons x4
				Dairy
				  Milk
				  Feta
				Pantry
				  Orzo
				  Dog treats for Biscuit
				Coffee, the dark roast
				[x] Eggs
				[x] Bread
				[x] Dish soap
			`,
		},
		{
			key: 'meal-plan', by: 'maya', title: 'Meal plan', created: 40, updated: 0.4,
			labels: ['Food'], collection: 'Kitchen', pinnedBy: ['maya'], colors: { maya: 'cream' },
			body: `
				| Day | Dinner | Cook |
				| Monday | [[recipe-orzo]] | Sam |
				| Tuesday | Tacos, leftover chicken | Maya |
				| Wednesday | Soup and grilled cheese | Ellie |
				| Thursday | Book club, everyone fends for themselves | |
				| Friday | Homemade pizza | All of us |

				Ellie has practice Wednesday, so eat by **5:30**.
			`,
		},
		{
			key: 'recipe-orzo', by: 'sam', title: 'Lemon chicken with orzo', created: 95, updated: 6,
			labels: ['Food'], collection: 'Kitchen/Recipes', banner: 'recipes.svg', colors: { maya: 'yellow', ellie: 'yellow' },
			body: `
				*Serves 4, about 40 minutes, one pan.*

				## Ingredients
				- 8 chicken thighs, skin on
				- 1 1/2 cups orzo
				- 3 cups chicken stock
				- 2 lemons, one sliced and one juiced
				- 4 cloves garlic
				- A big handful of spinach
				- Feta, for the top

				## Method
				1. Brown the chicken skin side down, 8 minutes. Set it aside.
				2. Soften the garlic, then toast the orzo for a minute.
				3. Add stock and lemon juice, and put the chicken back on top.
				4. Bake at **400°F** for 20 minutes.
				5. Stir in the spinach and finish with feta.

				> Ellie's note: double the lemon.
			`,
		},
		{
			key: 'recipe-banana-bread', by: 'ellie', title: 'Banana bread (the good one)', created: 70, updated: 12, banner: 'recipes.svg',
			labels: ['Food'], collection: 'Kitchen/Recipes',
			body: `
				- 3 *very* brown bananas
				- 1/3 cup melted butter
				- 1/2 cup sugar
				- 1 egg
				- 1 tsp baking soda
				- 1 1/2 cups flour
				- Chocolate chips, ==yellow:not optional==

				Mash, mix, pour. 350°F for 55 minutes. Don't open the oven early!!
			`,
		},
		{
			key: 'chores', by: 'maya', title: 'Weekend chores', created: 20, updated: 0.9,
			labels: ['Chores'], collection: 'House', colors: { maya: 'orange', sam: 'orange' },
			items: `
				Clean out the garage with @sam
				Laundry and bedding
				Walk Biscuit, long loop @ellie
				Return library books
				[x] Vacuum upstairs
				[x] Water the plants
			`,
		},
		{
			key: 'vacation', by: 'maya', title: 'Summer vacation ideas', created: 33, updated: 2.2,
			labels: ['Fun stuff'], collection: 'Family', banner: 'travel.svg', colors: { maya: 'sky', ellie: 'pink' },
			body: `
				## Cabin on the lake
				Quiet, dog friendly, 4 hours away. Bring the canoe. ==green:Top pick so far==

				## City long weekend
				Museums, food, the aquarium. Needs a dog sitter.

				## Road trip
				Two weeks, no plan, ~~no phones~~ some phones.

				**Vote by Sunday.** @ellie no, you can't vote three times.
			`,
		},
		{
			key: 'biscuit', by: 'sam', title: 'Biscuit: food, vet and walks', created: 160, updated: 9,
			collection: 'Family', banner: 'pets.svg', colors: { maya: 'sand' },
			body: `
				##+ Food
				- 1 1/2 cups, morning and evening
				- No chicken treats, they upset his stomach

				##+ Vet
				- Yearly checkup in the spring
				- Weight last visit: 28 kg, right where they want him

				##+ Walks
				- Short loop on weekdays
				- Long loop or off-leash park on weekends
			`,
		},
		{
			key: 'house-info', by: 'maya', title: 'House info', created: 190, updated: 30,
			collection: 'House', labels: ['Chores'],
			body: `
				| What | Details |
				| Furnace filter | 16 x 25 x 1, every 3 months |
				| Living room paint | Harbour Mist, eggshell |
				| Kitchen paint | Warm Linen, satin |
				| Water shutoff | Basement, behind the shelf |
				| Smoke alarm batteries | 9 V, two in the junk drawer |
			`,
		},
		{
			key: 'furnace-filter', by: 'sam', title: 'Change the furnace filter', created: 62, updated: 5,
			labels: ['Chores'], collection: 'House', reminder: { for: 'maya', in: 3, hour: 9 },
			items: `
				Buy a 3-pack, size is in [[house-info]]
				Swap the filter
				Write the date on the frame
			`,
		},
		{
			key: 'kitchen-repaint', by: 'sam', title: 'Kitchen repaint', created: 28, updated: 1.5,
			labels: ['Chores'], collection: 'House/Projects', colors: { maya: 'peach' },
			body: `
				Colour is **Warm Linen**, satin. Two gallons should cover it twice.

				[x] Wash the walls
				[x] Fill the nail holes
				[ ] Tape the trim @maya
				[ ] First coat
				[ ] Second coat
				[ ] Put the clock back up straight this time
			`,
		},
		{
			key: 'bills', by: 'maya', title: 'Monthly bills', created: 120, updated: 4,
			labels: ['Bills'], collection: 'House', colors: { maya: 'rose', sam: 'slate' },
			body: `
				| Bill | Due | Who |
				| Mortgage | 1st | Auto |
				| Power | 12th | Sam |
				| Internet | 15th | Auto |
				| Phones | 20th | Maya |
				| Swim club | 28th | Maya |
			`,
		},
		{
			key: 'ellie-week', by: 'ellie', title: 'My week', created: 14, updated: 0.7,
			labels: ['School'], collection: 'Family', banner: 'school.svg', colors: { ellie: 'lavender', maya: 'lavender' },
			items: `
				Science project: volcano or battery?
				Math, page 64 to 66
				Trip form needs signing @maya
				Practice Wednesday at 6
				[x] Book report
				[x] Find my other shoe
			`,
		},
		{
			key: 'game-night', by: 'ellie', title: 'Game night scores', created: 52, updated: 7,
			labels: ['Fun stuff'], collection: 'Family', colors: { ellie: 'purple' },
			body: `
				| Night | Winner | Score |
				| Week 1 | Ellie | 84 |
				| Week 2 | Ellie | 91 |
				| Week 3 | Dad (he cheated) | 77 |
				| Week 4 | Mom | 88 |
				| Week 5 | Ellie | 102 |
			`,
		},
		{
			key: 'dinner-party', by: 'maya', title: 'Dinner on Saturday, 6 of us', created: 5, updated: 0.6,
			labels: ['Food'], collection: 'Family',
			items: `
				Ask about allergies
				Borrow two chairs
				Make [[recipe-orzo]], double batch
				Playlist @ellie
				[x] Order the cake
			`,
		},
	],
};
