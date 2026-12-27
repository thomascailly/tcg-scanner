# Cartes de synthèse pour tester le scan (texte imprimé aux mêmes endroits qu'une vraie carte)
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import random, sys
B = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
R = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
def card(name, hp, bottom, path, w=630, h=880, seed=1):
    random.seed(seed)
    im = Image.new('RGB', (w, h), (238, 196, 60))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([18, 18, w-18, h-18], radius=18, fill=(244, 230, 200))
    d.text((40, 34), name, font=ImageFont.truetype(B, 34), fill=(20, 20, 20))
    d.text((w-170, 38), hp, font=ImageFont.truetype(B, 28), fill=(20, 20, 20))
    # illustration : formes colorées
    d.rectangle([44, 90, w-44, 470], fill=(200, 80, 50))
    for _ in range(30):
        x, y = random.randint(50, w-90), random.randint(95, 430)
        d.ellipse([x, y, x+random.randint(20, 80), y+random.randint(20, 60)], fill=tuple(random.randint(60, 255) for _ in range(3)))
    for i, t in enumerate(['Brave Wing 60+', 'Explosive Vortex 330']):
        d.text((50, 520 + i*90), t, font=ImageFont.truetype(B, 26), fill=(30, 30, 30))
    d.text((44, h-46), bottom, font=ImageFont.truetype(B, 17), fill=(25, 25, 25))
    d.text((w-200, h-46), 'Illus. PLANETA', font=ImageFont.truetype(R, 14), fill=(60, 60, 60))
    im = im.filter(ImageFilter.GaussianBlur(0.6))
    im.save(path, quality=88)
    return im
c1 = card('Dracaufeu-ex', 'PV 330', 'G  MEW FR  006/165', 'card_fr.jpg')
card('Charizard', '120 HP', '4/102', 'card_old.jpg', seed=2)
card('Pikachu', '60', 'SV2a  025/165', 'card_ja.jpg', seed=3)
# Image caméra 720x960 (3:4) : la carte remplit le cadre du scanner tel qu'il s'affiche sur un
# téléphone de 390 x 844 (68 % de la largeur, centrée un peu au-dessus du milieu), sur fond de table
frame = Image.new('RGB', (720, 960), (70, 55, 40))
cw = int(720 * 0.68); ch = int(cw * 88 / 63)
frame.paste(c1.resize((cw, ch)), ((720 - cw)//2, int(960 * 0.46) - ch//2))
frame.save('camera_frame.png')
# Fausse caméra pour Chrome (tests/e2e.py)
import subprocess
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-loop', '1', '-i', 'camera_frame.png', '-frames:v', '20', '-pix_fmt', 'yuv420p', 'camera.y4m'], check=True)
print('ok', cw, ch)

# Magic : bordure noire, ligne de collection en blanc en bas à gauche
def mtg_card(path):
    w, h = 630, 880
    im = Image.new('RGB', (w, h), (12, 12, 12))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([26, 26, w-26, h-60], radius=10, fill=(60, 58, 70))
    d.rectangle([40, 40, w-40, 92], fill=(200, 196, 186))
    d.text((52, 52), "Sheoldred, l'Apocalypse", font=ImageFont.truetype(B, 26), fill=(15, 15, 15))
    d.rectangle([44, 100, w-44, 470], fill=(90, 40, 60))
    d.rectangle([40, 480, w-40, 520], fill=(200, 196, 186))
    d.text((52, 488), 'Créature légendaire : phyrexian et praetor', font=ImageFont.truetype(R, 18), fill=(15, 15, 15))
    d.rectangle([40, 530, w-40, 790], fill=(215, 210, 200))
    d.text((52, 560), 'Contact mortel', font=ImageFont.truetype(R, 20), fill=(15, 15, 15))
    d.text((44, 806), '0107 M', font=ImageFont.truetype(B, 16), fill=(235, 235, 235))
    d.text((44, 830), 'DMU • FR  CHRIS RAHN', font=ImageFont.truetype(B, 16), fill=(235, 235, 235))
    im.filter(ImageFilter.GaussianBlur(0.5)).save(path, quality=88)

# Yu-Gi-Oh! : code d'impression sous l'illustration à droite, passcode en bas à gauche
def ygo_card(path):
    w, h = 630, 880
    im = Image.new('RGB', (w, h), (20, 120, 100))
    d = ImageDraw.Draw(im)
    d.rectangle([30, 28, w-30, 96], fill=(235, 235, 225))
    d.text((44, 42), 'Pot de Cupidité', font=ImageFont.truetype(B, 32), fill=(15, 15, 15))
    d.rectangle([80, 150, w-80, 600], fill=(170, 60, 160))
    d.text((440, 628), 'LOB-FR119', font=ImageFont.truetype(B, 20), fill=(10, 10, 10))
    d.rectangle([40, 668, w-40, 820], fill=(230, 220, 190))
    d.text((52, 690), 'Piochez 2 cartes.', font=ImageFont.truetype(R, 20), fill=(15, 15, 15))
    d.text((40, 838), '55144522', font=ImageFont.truetype(B, 16), fill=(10, 10, 10))
    im.filter(ImageFilter.GaussianBlur(0.5)).save(path, quality=88)

mtg_card('card_mtg.jpg')
ygo_card('card_ygo.jpg')
print('mtg/ygo ok')
