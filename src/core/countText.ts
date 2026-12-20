/** "{count} note" or "{count} notes": picks the key ending in Singular or Plural and fills in the number. */
export function countText(t: (key: string) => string, key: string, count: number): string {
	return t(`${key}${count === 1 ? 'Singular' : 'Plural'}`).replace('{count}', count.toLocaleString());
}
