import os

from PIL import Image, ImageDraw, ImageFont

font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", 14)
out = os.environ["OUT"]
for name in ["start", "refused", "resume"]:
    lines = open(f"{out}/screen-{name}.txt").read().rstrip("\n").split("\n")
    image = Image.new("RGB", (int(font.getlength("m") * 170) + 24, 18 * len(lines) + 24), "#101014")
    draw = ImageDraw.Draw(image)
    for i, line in enumerate(lines):
        draw.text((12, 12 + 18 * i), line, font=font, fill="#dddddd")
    image.save(f"{out}/screen-{name}.png")
