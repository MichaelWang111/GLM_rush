"""
GLM captcha solver using PaddleOCR.
Called by Node.js when captcha is detected.

Usage: python captcha_solver.py <solver_input.json>

Input JSON format:
{
  "imagePath": "path/to/image.png",
  "chars": ["字1", "字2", "字3"],
  "x1": 1022, "y1": 467, "x2": 1517, "y2": 821,
  "hoverDelay": 120
}

Output: writes solver_result.json next to the input file.
"""
import sys
import json
import time
import os
import numpy as np
from PIL import Image


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: python captcha_solver.py <solver_input.json>"}, ensure_ascii=False))
        sys.exit(1)

    # Read input from JSON file (avoids Chinese encoding issues in args)
    input_path = sys.argv[1]
    with open(input_path, "r", encoding="utf-8") as f:
        cfg = json.load(f)

    image_path = cfg["imagePath"]
    target_chars = cfg["chars"]
    x1 = int(cfg["x1"])
    y1 = int(cfg["y1"])
    x2 = int(cfg["x2"])
    y2 = int(cfg["y2"])
    hover_delay_ms = int(cfg.get("hoverDelay", 100))

    # Screen bbox (physical pixels)
    left = min(x1, x2)
    top = min(y1, y2)
    right = max(x1, x2)
    bottom = max(y1, y2)
    bbox_w = right - left
    bbox_h = bottom - top

    # Load image
    if image_path == "__screenshot__":
        from PIL import ImageGrab
        image = ImageGrab.grab(bbox=(left, top, right, bottom))
        scale_x = 1.0
        scale_y = 1.0
    else:
        image = Image.open(image_path).convert("RGB")
        img_w, img_h = image.size
        scale_x = bbox_w / img_w
        scale_y = bbox_h / img_h

    img_w, img_h = image.size
    log_lines = [f"Image size: {img_w}x{img_h}, Screen bbox: ({left},{top})-({right},{bottom}), Scale: {scale_x:.4f}x{scale_y:.4f}"]

    # PaddleOCR
    from paddleocr import PaddleOCR
    ocr = PaddleOCR(
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
    )
    result = ocr.predict(input=np.array(image))

    texts = result[0].json["res"]["rec_texts"]
    scores = result[0].json["res"]["rec_scores"]
    boxes = result[0].json["res"]["rec_boxes"]

    log_lines.append(f"OCR texts: {texts}")
    log_lines.append(f"OCR scores: {[round(s, 2) for s in scores]}")

    # Build a list of all detected chars with their positions (relative to image)
    all_detected = []
    for text, score, box in zip(texts, scores, boxes):
        # Each detected text may contain multiple chars
        # box is [x1, y1, x2, y2] relative to image
        char_w = (box[2] - box[0]) / max(len(text), 1)
        for i, ch in enumerate(text):
            cx = box[0] + char_w * (i + 0.5)
            cy = (box[1] + box[3]) / 2.0
            all_detected.append({"char": ch, "cx": cx, "cy": cy, "score": score, "from_text": text})

    # Find each target char - pick the closest match with highest confidence
    positions = []
    used = set()
    for target in target_chars:
        best = None
        best_score = 0.5
        for det in all_detected:
            if id(det) in used:
                continue
            if det["char"] == target and det["score"] > best_score:
                best = det
                best_score = det["score"]
        if best:
            used.add(id(best))
            screen_x = int(left + best["cx"] * scale_x)
            screen_y = int(top + best["cy"] * scale_y)
            positions.append({
                "char": target,
                "x": screen_x,
                "y": screen_y,
                "score": round(best["score"], 3),
                "matched_text": best["from_text"],
            })
        else:
            positions.append({"char": target, "x": 0, "y": 0, "score": 0, "error": "not_found"})

    # Hover mouse at each position
    import pyautogui
    pyautogui.FAILSAFE = False

    hovered = []
    for pos in positions:
        if "error" in pos:
            hovered.append({"char": pos["char"], "status": "skipped", "reason": "not_found"})
            continue
        pyautogui.moveTo(pos["x"], pos["y"], duration=0.15)
        pyautogui.click()
        time.sleep(hover_delay_ms / 1000.0)
        hovered.append({"char": pos["char"], "status": "hovered", "x": pos["x"], "y": pos["y"]})

    output = {
        "status": "ok",
        "image_size": [img_w, img_h],
        "screen_bbox": [x1, y1, x2, y2],
        "scale": [round(scale_x, 4), round(scale_y, 4)],
        "target_chars": target_chars,
        "hovered": hovered,
        "all_texts": texts,
        "all_scores": [round(s, 2) for s in scores],
        "log": log_lines,
    }

    # Write result to file (avoids stdout encoding issues with Chinese)
    result_dir = os.path.dirname(input_path)
    result_path = os.path.join(result_dir, "solver_result.json")
    with open(result_path, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    # Also print a short summary to stdout for logging
    print(f"OK: {len(hovered)} hovered, result written to {result_path}")


if __name__ == "__main__":
    main()
