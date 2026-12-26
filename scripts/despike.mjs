// Price series cleanup shared by the history builders.
// Some TCGplayer products land on the same card key in the archive (two printings with the same
// number): their points interleave and the chart zigzags. A 3-point median removes those single-point
// jumps; same-day points are reduced to the last one.
export function despike(series) {
	if (!series?.length) return series
	const byDay = []
	for (const p of series) {
		if (byDay.length && byDay[byDay.length - 1][0] === p[0]) byDay[byDay.length - 1] = p
		else byDay.push(p)
	}
	if (byDay.length < 3) return byDay
	return byDay.map((p, i) => {
		if (i === 0 || i === byDay.length - 1) return p
		const a = byDay[i - 1][1], b = p[1], c = byDay[i + 1][1]
		return [p[0], Math.max(Math.min(a, b), Math.min(Math.max(a, b), c))]
	})
}
