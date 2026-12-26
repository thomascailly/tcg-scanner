// Price chart in SVG, drawn at the container's real width.
import { fmtDay } from './data.js'

export function drawChart(svg, series, { fmt = (x) => x.toFixed(2), empty = '' } = {}) {
	const W = svg.clientWidth || 320, H = svg.clientHeight || 220
	svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
	if (!series.length) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle"></text>`; svg.querySelector('text').textContent = empty; return }
	const x0 = series[0][0], x1 = series[series.length - 1][0] || x0 + 1
	let lo = Math.min(...series.map((p) => p[1])), hi = Math.max(...series.map((p) => p[1]))
	if (hi === lo) { hi *= 1.05; lo *= 0.95 }
	const m = (hi - lo) * 0.08; lo = Math.max(0, lo - m); hi += m
	// Room on the right for the longest price label ("1 234,56 $US")
	const longest = Math.max(fmt(lo).length, fmt(hi).length)
	const pad = { l: 8, r: Math.max(44, Math.round(longest * 6.6) + 12), t: 12, b: 24 }
	const X = (d) => pad.l + ((d - x0) / Math.max(1, x1 - x0)) * (W - pad.l - pad.r)
	const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b)
	// Step line: a price holds until the next data point
	let d = `M${X(series[0][0]).toFixed(1)},${Y(series[0][1]).toFixed(1)}`
	for (let i = 1; i < series.length; i++) d += `H${X(series[i][0]).toFixed(1)}V${Y(series[i][1]).toFixed(1)}`
	const area = d + `V${H - pad.b}H${X(series[0][0]).toFixed(1)}Z`
	const ticks = [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1]
	const up = series[series.length - 1][1] >= series[0][1]
	const color = up ? 'var(--up)' : 'var(--down)'
	svg.innerHTML = `
		${ticks.map((v) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/>
			<text x="${W - pad.r + 6}" y="${Y(v) + 4}">${fmt(v)}</text>`).join('')}
		<path d="${area}" fill="${color}" opacity="0.12"/>
		<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/>
		<circle cx="${X(series[series.length - 1][0])}" cy="${Y(series[series.length - 1][1])}" r="4" fill="${color}"/>
		<text x="${pad.l}" y="${H - 6}">${fmtDay(x0)}</text>
		<text x="${W - pad.r}" y="${H - 6}" text-anchor="end">${fmtDay(x1)}</text>
`
}
