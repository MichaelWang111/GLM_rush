"""
PaddleOCR HTTP server. Stays running so model loads only once.

POST /ocr
  Body (JSON): {"image_path": "...", "chars": ["字1","字2"], "x1":0,"y1":0,"x2":0,"y2":0,"hover_delay":1200}
  Response (JSON): {"status":"ok", "hovered":[...], ...}

GET /health
  Response: {"status":"ok"}
"""
import json
import time
import numpy as np
from PIL import Image
from http.server import HTTPServer, BaseHTTPRequestHandler

# Load model once at startup
print("[OCR] Loading PaddleOCR model...")
from paddleocr import PaddleOCR
ocr = PaddleOCR(
    use_doc_orientation_classify=False,
    use_doc_unwarping=False,
    use_textline_orientation=False,
)
print("[OCR] Model loaded. Server ready on port 9900.")


class OCRHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            self.send_json({"status": "ok"})
        else:
            self.send_json({"error": "unknown path"}, 404)

    def do_POST(self):
        if self.path != "/ocr":
            self.send_json({"error": "unknown path"}, 404)
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            result = self.solve(body)
            self.send_json(result)
        except Exception as e:
            self.send_json({"error": str(e)}, 500)

    def send_json(self, data, code=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def solve(self, cfg):
        image_path = cfg["image_path"]
        target_chars = cfg["chars"]
        x1 = int(cfg["x1"])
        y1 = int(cfg["y1"])
        x2 = int(cfg["x2"])
        y2 = int(cfg["y2"])
        hover_delay = int(cfg.get("hover_delay", 1200))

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

        # OCR
        result = ocr.predict(input=np.array(image))
        texts = result[0].json["res"]["rec_texts"]
        scores = result[0].json["res"]["rec_scores"]
        boxes = result[0].json["res"]["rec_boxes"]

        # Split each detected text into individual chars with estimated positions
        all_detected = []
        for text, score, box in zip(texts, scores, boxes):
            char_w = (box[2] - box[0]) / max(len(text), 1)
            for i, ch in enumerate(text):
                cx = box[0] + char_w * (i + 0.5)
                cy = (box[1] + box[3]) / 2.0
                all_detected.append({"char": ch, "cx": cx, "cy": cy, "score": score})

        # Match target chars
        positions = []
        used = set()
        for target in target_chars:
            best = None
            best_score = 0.5
            for idx, det in enumerate(all_detected):
                if idx in used:
                    continue
                if det["char"] == target and det["score"] > best_score:
                    best = (idx, det)
                    best_score = det["score"]
            if best:
                used.add(best[0])
                det = best[1]
                screen_x = int(left + det["cx"] * scale_x)
                screen_y = int(top + det["cy"] * scale_y)
                positions.append({"char": target, "x": screen_x, "y": screen_y, "score": round(det["score"], 3), "image_cx": round(det["cx"], 2), "image_cy": round(det["cy"], 2)})
            else:
                positions.append({"char": target, "x": 0, "y": 0, "score": 0, "error": "not_found"})

        # Hover and click

        # Pure OCR server: return positions only. Mouse actions are handled by caller.
        valid_positions = [pos for pos in positions if "error" not in pos]

        return {
            "status": "ok",
            "image_size": [img_w, img_h],
            "screen_bbox": [x1, y1, x2, y2],
            "scale": [round(scale_x, 4), round(scale_y, 4)],
            "target_chars": target_chars,
            "positions": positions,
            "valid_positions": valid_positions,
            "all_texts": texts,
            "all_scores": [round(s, 2) for s in scores],
        }

    def log_message(self, format, *args):
        print(f"[OCR] {args[0]}")


if __name__ == "__main__":
    server = HTTPServer(("127.0.0.1", 9900), OCRHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[OCR] Server stopped.")
        server.server_close()
