import sys

from PIL import Image, ImageDraw, ImageFont

font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", 15)
for path in sys.argv[1:]:
    lines = [line.rstrip()[:200] for line in open(path, encoding="utf-8") if "\U0010eeee" not in line and line.strip()][-40:]
    image = Image.new("RGB", (int(font.getlength("M") * 200) + 24, 19 * len(lines) + 24), "#14161a")
    draw = ImageDraw.Draw(image)
    for row, line in enumerate(lines):
        draw.text((12, 12 + row * 19), line, font=font, fill="#d8dade")
    image.save(path[:-4] + ".png")
