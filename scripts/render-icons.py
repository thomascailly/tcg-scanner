#!/usr/bin/env python3
"""Renders every icon from app/icons/logo.svg: web app icons and Android launcher icons.

    pip install cairosvg && python3 scripts/render-icons.py
"""
import re
from pathlib import Path

import cairosvg

ROOT = Path(__file__).resolve().parent.parent
BG = '#16181f'
logo = (ROOT / 'app/icons/logo.svg').read_text()
inner = re.sub(r'^\s*<svg[^>]*>|</svg>\s*$', '', logo.strip())


def render_splash(path, w, h):
	"""Launch screen: the logo in the middle of the dark background."""
	size = min(w, h) * 0.34
	k = size / 64
	svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><rect width="{w}" height="{h}" fill="{BG}"/><g transform="translate({(w - size) / 2} {(h - size) / 2}) scale({k})">{inner}</g></svg>'
	path.parent.mkdir(parents=True, exist_ok=True)
	cairosvg.svg2png(bytestring=svg.encode(), write_to=str(path), output_width=w, output_height=h)


def render(path, size, shape, scale):
	"""shape: 'square' (rounded), 'circle', 'full' (maskable, edge to edge) or None (transparent).
	scale: share of the canvas taken by the 64-unit logo."""
	k = size * scale / 64
	off = (size - 64 * k) / 2
	bg = {
		'square': f'<rect width="{size}" height="{size}" rx="{size * 0.22}" fill="{BG}"/>',
		'circle': f'<circle cx="{size / 2}" cy="{size / 2}" r="{size / 2}" fill="{BG}"/>',
		'full': f'<rect width="{size}" height="{size}" fill="{BG}"/>',
		None: '',
	}[shape]
	svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">{bg}<g transform="translate({off} {off}) scale({k})">{inner}</g></svg>'
	path.parent.mkdir(parents=True, exist_ok=True)
	cairosvg.svg2png(bytestring=svg.encode(), write_to=str(path), output_width=size, output_height=size)


icons = ROOT / 'app/icons'
render(icons / 'icon-96.png', 96, 'square', 0.86)
render(icons / 'icon-192.png', 192, 'square', 0.86)
render(icons / 'icon-512.png', 512, 'full', 0.72)        # maskable: the logo stays in the safe circle

res = ROOT / 'resources/android/res'
for name, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
	d = res / f'mipmap-{name}'
	render(d / 'ic_launcher.png', px, 'square', 0.86)
	render(d / 'ic_launcher_round.png', px, 'circle', 0.76)
	render(d / 'ic_launcher_foreground.png', round(px * 108 / 48), None, 0.58)   # adaptive icon: 108dp canvas, 66dp safe zone
SPLASH = {'drawable': (480, 320), 'drawable-port-mdpi': (320, 480), 'drawable-port-hdpi': (480, 800), 'drawable-port-xhdpi': (720, 1280),
	'drawable-port-xxhdpi': (960, 1600), 'drawable-port-xxxhdpi': (1280, 1920), 'drawable-land-mdpi': (480, 320), 'drawable-land-hdpi': (800, 480),
	'drawable-land-xhdpi': (1280, 720), 'drawable-land-xxhdpi': (1600, 960), 'drawable-land-xxxhdpi': (1920, 1280)}
for folder, (w, h) in SPLASH.items():
	render_splash(res / folder / 'splash.png', w, h)
print('icons and launch screens written')
