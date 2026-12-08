import sys
import os
import json
import warnings

warnings.filterwarnings("ignore")

try:
    from PIL import Image, ImageDraw, ImageFont, ImageOps, ImageEnhance
    HAS_PIL = True
except ImportError:
    HAS_PIL = False

if not HAS_PIL:
    try:
        import pymupdf as fitz
    except ImportError:
        import fitz


def build_composite_pil(pages_info, output_path, cell_w=520, max_cell_h=740):
    """
    Ultra-fast Pillow composite builder (~10x faster than PDF-page rasterization).
    Applies autocontrast + sharpness boost so faint blue/pencil handwriting is crisp,
    while keeping 2-up composites under ~1100px wide for high-res Vision encoding.
    """
    resized = []
    for item in pages_info:
        p_num = int(item["pageNum"])
        img_path = item["imagePath"]
        with Image.open(img_path) as im:
            rgb = im.convert("RGB")
            rgb = ImageOps.autocontrast(rgb, cutoff=1)
            rgb = ImageEnhance.Contrast(rgb).enhance(1.3)
            rgb = ImageEnhance.Sharpness(rgb).enhance(1.35)
            orig_w, orig_h = rgb.size
            if len(pages_info) == 1:
                target_w = min(820, max(560, orig_w))
                scale = min(1.2, target_w / max(1, orig_w))
            else:
                scale_w = cell_w / max(1, orig_w)
                scale_h = max_cell_h / max(1, orig_h)
                scale = min(1.15, scale_w, scale_h)
            new_w = max(1, int(round(orig_w * scale)))
            new_h = max(1, int(round(orig_h * scale)))
            res_im = rgb.resize((new_w, new_h), Image.Resampling.LANCZOS)
            resized.append((p_num, res_im))

    if len(resized) == 1:
        p_num, im = resized[0]
        im.save(output_path, format="JPEG", quality=84, optimize=True)
        w, h = im.size
        im.close()
        return {
            "outputPath": output_path,
            "width": w,
            "height": h,
            "pageNums": [p_num],
        }

    header_h = 38
    gap = 14
    max_h = max(im.size[1] for _, im in resized)
    total_w = sum(im.size[0] for _, im in resized) + (len(resized) + 1) * gap
    total_h = max_h + header_h + 2 * gap

    canvas = Image.new("RGB", (total_w, total_h), (30, 35, 46))
    draw = ImageDraw.Draw(canvas)

    font = None
    for font_name in ("arialbd.ttf", "arial.ttf", "DejaVuSans-Bold.ttf"):
        try:
            font = ImageFont.truetype(font_name, 20)
            break
        except Exception:
            pass
    if font is None:
        font = ImageFont.load_default()

    cur_x = gap
    for p_num, im in resized:
        w, h = im.size
        draw.rectangle([cur_x, gap, cur_x + w, gap + header_h], fill=(10, 12, 20))
        draw.text((cur_x + 12, gap + 8), f"=== PAGE {p_num} ===", fill=(255, 255, 255), font=font)
        draw.rectangle([cur_x, gap + header_h, cur_x + w, gap + header_h + h], fill=(255, 255, 255))
        canvas.paste(im, (cur_x, gap + header_h))
        im.close()
        cur_x += w + gap

    canvas.save(output_path, format="JPEG", quality=82, optimize=True)
    canvas.close()

    return {
        "outputPath": output_path,
        "width": total_w,
        "height": total_h,
        "pageNums": [p_num for p_num, _ in resized],
    }


def build_composite_fitz(pages_info, output_path, cell_w=480):
    pixes = []
    for item in pages_info:
        p_num = int(item["pageNum"])
        img_path = item["imagePath"]
        src_doc = fitz.open(img_path)
        src_page = src_doc[0]
        rect = src_page.rect
        target_w = cell_w if len(pages_info) > 1 else min(820, max(560, int(rect.width)))
        zoom = min(target_w / max(1.0, rect.width), 1.2)
        pix = src_page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        pixes.append((p_num, pix))
        src_doc.close()

    if len(pixes) == 1:
        _, pix = pixes[0]
        pix.save(output_path, jpg_quality=84)
        return {
            "outputPath": output_path,
            "width": pix.width,
            "height": pix.height,
            "pageNums": [pixes[0][0]],
        }

    header_h = 38
    gap = 14
    max_h = max(px.height for _, px in pixes)
    total_w = sum(px.width for _, px in pixes) + (len(pixes) + 1) * gap
    total_h = max_h + header_h + 2 * gap

    out_doc = fitz.open()
    page = out_doc.new_page(width=total_w, height=total_h)
    page.draw_rect(fitz.Rect(0, 0, total_w, total_h), fill=(0.12, 0.14, 0.18), color=None)

    cur_x = gap
    for p_num, px in pixes:
        page.draw_rect(fitz.Rect(cur_x, gap, cur_x + px.width, gap + header_h), fill=(0.04, 0.05, 0.08), color=None)
        page.insert_text((cur_x + 12, gap + 26), f"=== PAGE {p_num} ===", fontsize=20, color=(1, 1, 1))
        page.draw_rect(fitz.Rect(cur_x, gap + header_h, cur_x + px.width, gap + header_h + px.height), fill=(1, 1, 1), color=None)
        page.insert_image(fitz.Rect(cur_x, gap + header_h, cur_x + px.width, gap + header_h + px.height), pixmap=px)
        cur_x += px.width + gap

    final_pix = page.get_pixmap(alpha=False)
    final_pix.save(output_path, jpg_quality=82)
    out_doc.close()

    return {
        "outputPath": output_path,
        "width": final_pix.width,
        "height": final_pix.height,
        "pageNums": [p_num for p_num, _ in pixes],
    }


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: build_ocr_composites.py <manifest_json_path>"}))
        sys.exit(1)

    manifest_path = sys.argv[1]
    try:
        with open(manifest_path, "r", encoding="utf-8") as f:
            manifest = json.load(f)

        cell_w = int(manifest.get("cellWidth", 480))
        batches = manifest.get("batches", [])
        results = []

        for batch in batches:
            if HAS_PIL:
                res = build_composite_pil(batch["pages"], batch["outputPath"], cell_w=cell_w)
            else:
                res = build_composite_fitz(batch["pages"], batch["outputPath"], cell_w=cell_w)
            res["batchId"] = batch.get("batchId")
            results.append(res)

        sys.stdout.write(json.dumps({"success": True, "batches": results}) + "\n")
        sys.stdout.flush()
    except Exception as e:
        sys.stdout.write(json.dumps({"success": False, "error": str(e)}) + "\n")
        sys.stdout.flush()
        sys.exit(1)


if __name__ == "__main__":
    main()
