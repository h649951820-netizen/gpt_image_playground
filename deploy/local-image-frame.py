import io
import sys

from PIL import Image, ImageOps


def fit_frame(source, ratio_width, ratio_height, mode):
    width, height = source.size
    if mode == "crop":
        unit = min(width // ratio_width, height // ratio_height)
        if not unit:
            raise ValueError("原图尺寸太小，无法裁出指定画幅")
        out_width, out_height = unit * ratio_width, unit * ratio_height
        x, y = (width - out_width) // 2, (height - out_height) // 2
        return source.crop((x, y, x + out_width, y + out_height))

    unit = max((width + ratio_width - 1) // ratio_width, (height + ratio_height - 1) // ratio_height)
    out_width, out_height = unit * ratio_width, unit * ratio_height
    if out_width * out_height > 32_000_000:
        raise ValueError("指定画幅的像素过多，请先缩小原图")
    left, top = (out_width - width) // 2, (out_height - height) // 2
    right, bottom = out_width - width - left, out_height - height - top
    canvas = Image.new(source.mode, (out_width, out_height))
    canvas.paste(source, (left, top))
    if left:
        canvas.paste(source.crop((0, 0, 1, height)).resize((left, height), Image.Resampling.NEAREST), (0, top))
    if right:
        canvas.paste(source.crop((width - 1, 0, width, height)).resize((right, height), Image.Resampling.NEAREST), (left + width, top))
    if top:
        canvas.paste(canvas.crop((0, top, out_width, top + 1)).resize((out_width, top), Image.Resampling.NEAREST), (0, 0))
    if bottom:
        y = top + height
        canvas.paste(canvas.crop((0, y - 1, out_width, y)).resize((out_width, bottom), Image.Resampling.NEAREST), (0, y))
    return canvas


if __name__ == "__main__":
    try:
        ratio_width, ratio_height = map(int, sys.argv[1:3])
        with Image.open(io.BytesIO(sys.stdin.buffer.read())) as raw:
            if raw.width * raw.height > 32_000_000:
                raise ValueError("原图像素过多，请先缩小原图")
            image = ImageOps.exif_transpose(raw)
            mode = "RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB"
            out = fit_frame(image.convert(mode), ratio_width, ratio_height, sys.argv[3])
            out.save(sys.stdout.buffer, format="PNG", icc_profile=image.info.get("icc_profile"))
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
