import sys
import os
import json
import warnings

warnings.filterwarnings("ignore")

try:
    import pymupdf as fitz
except ImportError:
    import fitz


def extract_or_render_page(doc, p_num, output_dir, target_dpi):
    page = doc[p_num - 1]
    rotation = page.rotation or 0

    # Ultra-fast path: Zero-decode direct embedded image extraction for scanned/photo/slide PDFs
    # Selecting the dominant full-page image also skips small overlay watermarks automatically
    if rotation == 0:
        imgs = page.get_images(full=True)
        if imgs and len(imgs) <= 4:
            best = max(imgs, key=lambda im: (im[2] or 0) * (im[3] or 0))
            xref = best[0]
            img_w = best[2] or 0
            img_h = best[3] or 0

            if img_w >= 450 and img_h >= 450 and len(page.get_text("text").strip()) < 60:
                try:
                    base = doc.extract_image(xref)
                    ext = (base.get("ext") or "").lower()
                    img_bytes = base.get("image")
                    if img_bytes and ext in ("jpeg", "jpg", "png"):
                        save_ext = "jpg" if ext in ("jpeg", "jpg") else "png"
                        out_path = os.path.join(output_dir, f"page_{p_num}.{save_ext}")
                        with open(out_path, "wb") as f:
                            f.write(img_bytes)
                        return {
                            "pageNum": p_num,
                            "imagePath": out_path,
                            "width": base.get("width", img_w),
                            "height": base.get("height", img_h),
                            "mode": "direct",
                        }
                except Exception:
                    pass

    # General path: Rasterize vector diagrams, charts, mixed layouts, or rotated pages
    width_pt = page.rect.width
    if width_pt > 0:
        zoom = min(2.0, max(0.3, 1200.0 / width_pt))
        mat = fitz.Matrix(zoom, zoom)
        pix = page.get_pixmap(matrix=mat, alpha=False)
    else:
        pix = page.get_pixmap(dpi=target_dpi, alpha=False)

    out_path = os.path.join(output_dir, f"page_{p_num}.jpg")
    pix.save(out_path, jpg_quality=85)
    return {
        "pageNum": p_num,
        "imagePath": out_path,
        "width": pix.width,
        "height": pix.height,
        "mode": "rendered",
    }


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: render_pdf_pages.py <pdf_path> <output_dir> [page_numbers_or_max] [dpi]"}))
        sys.exit(1)

    pdf_path = sys.argv[1]
    output_dir = sys.argv[2]
    pages_param = sys.argv[3] if len(sys.argv) > 3 else "20"
    target_dpi = int(sys.argv[4]) if len(sys.argv) > 4 else 95

    if not os.path.exists(output_dir):
        os.makedirs(output_dir, exist_ok=True)

    try:
        doc = fitz.open(pdf_path)
        total_pages = len(doc)

        if "," in pages_param:
            target_pages = [int(p.strip()) for p in pages_param.split(",") if p.strip().isdigit()]
        else:
            max_p = int(pages_param) if pages_param.isdigit() else 20
            target_pages = list(range(1, min(total_pages, max_p) + 1))

        valid_pages = [p for p in target_pages if 1 <= p <= total_pages]
        results = [extract_or_render_page(doc, p_num, output_dir, target_dpi) for p_num in valid_pages]
        doc.close()

        results.sort(key=lambda r: r["pageNum"])

        output_json = json.dumps({
            "success": True,
            "totalPages": total_pages,
            "renderedCount": len(results),
            "pages": results,
        })
        sys.stdout.write(output_json + "\n")
        sys.stdout.flush()
    except Exception as e:
        err_json = json.dumps({"error": str(e)})
        sys.stdout.write(err_json + "\n")
        sys.stdout.flush()
        sys.exit(1)


if __name__ == "__main__":
    main()
