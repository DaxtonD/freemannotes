'use strict';

// Northline Electric, a small electrical contractor. See seed.cjs for what each field does.
//
// Notes with `add` are waiting for a photo, a PDF or a drawing. They read fine without one, and
// the guide lists them.

module.exports = {
	workspace: 'northline',
	labels: {
		Urgent: '#d95c67',
		'Harbour Street': '#5e9dff',
		'Miller Bakery': '#d59c41',
		Safety: '#ef7a43',
		Shop: '#728197',
	},
	collections: ['Harbour Street', 'Harbour Street/Level 2', 'Miller Bakery', 'Shop', 'Training'],
	notes: [
		{
			key: 'punch-204', by: 'priya', title: 'Unit 204 punch list', created: 8, updated: 0.1, opened: 0.1,
			labels: ['Urgent', 'Harbour Street'], collection: 'Harbour Street/Level 2',
			pinnedBy: ['maya', 'priya', 'marcus'], colors: { maya: 'red', priya: 'red' },
			items: `
				Kitchen
				  GFCI by the sink trips on test but won't reset @tom
				  Under-cabinet light, left side dead
				Bathroom
				  Fan switch is upside down
				Living room
				  Missing cover plate behind the TV
				  [x] Re-aim pot light by the window
				Label the panel
				[x] Doorbell transformer
				[x] Smoke alarm interconnect tested
			`,
		},
		{
			key: 'panel-b', by: 'priya', title: 'Panel B schedule', created: 34, updated: 1.1,
			labels: ['Harbour Street'], collection: 'Harbour Street/Level 2', banner: 'industrial.svg',
			pinnedBy: ['maya'], colors: { maya: 'sky' },
			body: `
				120/208 V, 3 phase, 42 circuit, fed from the main at 100 A.

				| Cct | Phase | Load | Breaker |
				| 1 | A | Kitchen counter, left | 20 A |
				| 2 | A | Lighting, north | 15 A |
				| 3 | B | Kitchen counter, right | 20 A |
				| 4 | B | Lighting, south | 15 A |
				| 5 | C | Fridge | 15 A |
				| 6 | C | Hallway receptacles | 15 A |
				| 8, 10 | A, B | Water heater | 30 A, 2 pole |
				| 12 | C | ==yellow:Spare== | |
			`,
		},
		{
			key: 'motor-starter', by: 'marcus', title: 'Conveyor 2 motor starter', created: 21, updated: 0.8,
			labels: ['Miller Bakery'], collection: 'Miller Bakery', colors: { maya: 'graphite', marcus: 'graphite' },
			add: 'a drawing of the starter: power circuit and control ladder',
			body: `
				Full voltage, non-reversing. 3 phase 600 V motor, 120 V control from its own transformer.

				## How it works
				1. Press **Start**: coil M pulls in.
				2. An M auxiliary contact closes around the Start button and holds the circuit.
				3. **Stop** or the overload opens the circuit and M drops out.

				## Before we energize
				[x] Control transformer fused both sides
				[x] Overload set to the motor nameplate
				[ ] Bump the motor for rotation @tom
				[ ] Emergency stop tested with the guard open
			`,
		},
		{
			key: 'rough-in', by: 'tom', title: 'Level 2 rough-in', created: 17, updated: 0.3,
			labels: ['Harbour Street'], collection: 'Harbour Street/Level 2', colors: { maya: 'amber', tom: 'amber' },
			items: `
				Corridor
				  [x] Boxes up
				  [x] Pipe run to the panel
				  Pull wire
				Unit 203
				  [x] Boxes up
				  Home runs
				Unit 205
				  Boxes up
				  Home runs
				Call for inspection @maya
			`,
		},
		{
			key: 'floor-plan', by: 'priya', title: 'Level 2 floor plan', created: 30, updated: 2.4,
			labels: ['Harbour Street'], collection: 'Harbour Street/Level 2', colors: { priya: 'violet' },
			add: 'a PDF floor plan with your markups on it',
			body: `
				The plan is attached. Mark changes on the PDF, not on paper.

				- Red: receptacles that moved
				- Blue: new circuits
				- Green: done and tested

				Architect's answer on the corridor ceiling: ==green:pipe above the bulkhead is fine==.
			`,
		},
		{
			key: 'photos-204', by: 'tom', title: 'Unit 204 before drywall', created: 12, updated: 3,
			labels: ['Harbour Street'], collection: 'Harbour Street/Level 2', colors: { maya: 'slate' },
			add: 'three or four job-site photos of open walls',
			body: `
				Photos of every wall before it gets covered. North wall first, then clockwise.
			`,
		},
		{
			key: 'site-meeting', by: 'maya', title: 'Harbour Street site meeting', created: 3, updated: 1.2,
			labels: ['Harbour Street'], collection: 'Harbour Street', colors: { maya: 'teal' },
			body: `
				**There:** Marcus, Priya, Maya, the site super, plumbing

				## Decisions
				- Drywall starts on Level 2 in two weeks
				- Plumbing gets the riser first, we follow the next morning

				## To do
				[ ] Finish [[rough-in]] before drywall @tom
				[ ] Price the extra corridor lights @priya
				[ ] Book the inspection @maya
				[x] Send the revised [[panel-b]]
			`,
		},
		{
			key: 'material-order', by: 'tom', title: 'Material order', created: 6, updated: 0.5,
			labels: ['Harbour Street', 'Shop'], collection: 'Shop',
			items: `
				20 - 1/2 in EMT, 10 ft
				40 - 1/2 in EMT couplings
				30 - 4 in square boxes, deep
				30 - Mud rings, single gang
				2 - 14/2 armoured cable, 75 m
				1 - Red wire connectors, bucket
				[x] Tape, all the colours
			`,
		},
		{
			key: 'lockout', by: 'marcus', title: 'Lockout steps', created: 150, updated: 45,
			labels: ['Safety'], collection: 'Training', banner: 'security.svg', colors: { maya: 'coral', tom: 'coral', priya: 'coral' },
			body: `
				1. Tell everyone who uses the equipment.
				2. Shut it down the normal way.
				3. Open the disconnect.
				4. Put on ==yellow:your own lock and your own tag==.
				5. Test your meter on something live.
				6. Test the equipment for voltage, every phase.
				7. Test your meter again.

				> If it isn't locked out and tested, it's live.
			`,
		},
		{
			key: 'on-call', by: 'marcus', title: 'On-call rota', created: 66, updated: 8,
			labels: ['Shop'], collection: 'Shop', banner: 'calendar.svg',
			body: `
				| Week | First call | Backup |
				| 1 | Priya | Marcus |
				| 2 | Tom | Priya |
				| 3 | Marcus | Tom |
				| 4 | Maya (phones only) | Marcus |
			`,
		},
		{
			key: 'bakery-quote', by: 'maya', title: 'Miller Bakery quote', created: 11, updated: 1.9,
			labels: ['Miller Bakery', 'Urgent'], collection: 'Miller Bakery', colors: { maya: 'yellow' },
			reminder: { for: 'maya', in: -0.02 },
			body: `
				Second oven, conveyor 2 and more receptacles at the packing tables.

				##+ Included
				- New feeder and disconnect for the oven
				- [[motor-starter]]
				- Six receptacles at the packing tables

				##+ Not included
				- Patching and paint
				- Night work, unless they ask for it

				##+ Waiting on
				- Oven nameplate photo from the owner
				- @marcus to confirm the service has room
			`,
		},
		{
			key: 'van-stock', by: 'tom', title: 'Van 1 restock', created: 25, updated: 2,
			labels: ['Shop'], collection: 'Shop', colors: { tom: 'lime' },
			items: `
				Wire connectors, tan and red
				Device screws
				Fish tape (the bent one is done)
				Knockout set goes back to the shop
				[x] Ladder strap
				[x] Headlamp batteries
			`,
		},
		{
			key: 'apprentice-log', by: 'tom', title: 'My hours', created: 88, updated: 1,
			labels: ['Shop'], collection: 'Training', colors: { tom: 'blue' },
			body: `
				| Week | Hours | Mostly |
				| 1 | 40 | Pipe bending |
				| 2 | 44 | Rough-in, Level 1 |
				| 3 | 38 | Panel terminations with Priya |
				| 4 | 40 | Rough-in, Level 2 |

				**162** hours this month. Ask @marcus to sign.
			`,
		},
		{
			key: 'lessons', by: 'priya', title: 'Things we learned on Level 1', created: 39, updated: 18,
			labels: ['Harbour Street'], collection: 'Harbour Street',
			body: `
				- Take photos *before* the drywall, not after
				- Label both ends of every home run
				- Order plates two weeks early
				- The freight elevator is booked until 10, every single day
			`,
		},
	],
};
