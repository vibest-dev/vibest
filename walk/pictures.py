from PIL import Image, ImageDraw, ImageFont

font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", 14)
for name in ["start", "answered", "guard"]:
    lines = open(f"walk/screens/screen-{name}.txt").read().rstrip("\n").split("\n")
    image = Image.new("RGB", (int(font.getlength("m") * 170) + 24, 18 * len(lines) + 24), "#101014")
    draw = ImageDraw.Draw(image)
    for i, line in enumerate(lines):
        draw.text((12, 12 + 18 * i), line, font=font, fill="#dddddd")
    image.save(f"screen-{name}.png")
