'use strict';

// The banner guesser (src/core/noteBannerCategoryGuess.ts): which banner a note gets by default,
// from its title, or the start of its text when the title says nothing. It's allowed to be wrong,
// but these are the cases it was built to get right, and the traps it was built to stay out of.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { guessNoteBannerCategory: guess } = require('../src/core/noteBannerCategoryGuess.ts');

const expectations = (cases) => {
	for (const [title, expected] of cases) {
		it(`${JSON.stringify(title)} -> ${expected}`, () => assert.equal(guess(title), expected));
	}
};

describe('banner guess: the plain cases', () => {
	expectations([
		['Vegas trip', 'travel'],
		['Groceries', 'grocery'],
		['Workout plan', 'fitness'],
		['Vet appointment for Max', 'pets'],
		['Taxes 2026', 'finance'],
		['Meeting notes', 'work'],
		['Panel schedule for unit 4', 'industrial'],
		['Floor plan sketch', 'drawing'],
		['Notes', 'notes'],
		['To-do', 'checklist'],
	]);
});

describe('banner guess: word forms, spelling and punctuation', () => {
	expectations([
		['Baking day', 'recipes'],
		['Baked goods for the sale', 'recipes'],
		['Planting schedule', 'garden'],
		['roadtrip!!', 'travel'],
		['todolist', 'checklist'],
		['Wi-Fi password', 'security'],
		["Mom's bday", 'calendar'],
		['Café ideas', 'ideas'],
		['Swimming lessons', 'fitness'],
	]);
});

describe('banner guess: abbreviations, emoji and places', () => {
	expectations([
		['Xmas list', 'gifts'],
		['Dr appt', 'health'],
		['hw due friday', 'school'],
		['🛒', 'grocery'],
		['🎁 for Dad', 'gifts'],
		['✈️', 'travel'],
		['Banff', 'travel'],
		['Disney', 'travel'],
		['Disney Plus to watch', 'media'],
	]);
});

describe('banner guess: vague words lose to specific ones', () => {
	expectations([
		['Dentist appointment', 'health'],
		['Hair appointment', 'calendar'],
		['Car appointment', 'maintenance'],
		['Gift shopping', 'gifts'],
		['Shopping', 'grocery'],
		['Movie list', 'media'],
		['List', 'checklist'],
		['Yoga class', 'fitness'],
		['Class notes', 'school'],
		['Clean code', 'coding'],
	]);
});

describe('banner guess: longer phrases win', () => {
	expectations([
		['Field trip permission form', 'school'],
		['Birthday gift ideas', 'gifts'],
		['Christmas party', 'calendar'],
		['Hotel booking', 'travel'],
		['Game plan', 'goals'],
		['Door code', 'security'],
		['Promo codes', 'finance'],
		['Spin class', 'fitness'],
		['Slide deck', 'work'],
	]);
});

describe('banner guess: the traps', () => {
	it('short words take a plural, not -er: "cater" is not a cat', () => assert.notEqual(guess('Catering order'), 'pets'));
	it('a word inside another word is not that word: Cat5 cable', () => assert.notEqual(guess('Cat5 cable run'), 'pets'));
	it('"presentation" is not a present', () => assert.equal(guess('Presentation'), 'work'));
	it('nothing it knows: null, so the note type decides', () => assert.equal(guess('Xyzzy plugh'), null));
	it('empty: null', () => assert.equal(guess(''), null));
});

describe('banner guess: the text, when the title says nothing', () => {
	it('an untitled note is read from its first line', () => assert.equal(guess('', 'eggs, milk, bread, coffee'), 'grocery'));
	it('a title that says nothing falls back to the text', () => assert.equal(guess('Stuff', 'Flight to Vegas on the 12th'), 'travel'));
	it('the title wins when it says something', () => assert.equal(guess('Workout', 'Flight to Vegas'), 'fitness'));
	it('vague words in the text count for nothing', () => assert.equal(guess('', 'a list of notes'), null));
	it('only the start of the text is read', () => assert.equal(guess('', `${'blah '.repeat(60)} vegas`), null));
});
