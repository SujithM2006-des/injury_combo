"""
Build the TensorRT engine for the match detector's pose model (once per PC, GPU and TensorRT version):

    cd detector
    python build_engine.py

It compiles yolo11m-pose.pt for this GPU in FP16 with the input shape broadcast video (16:9) gets at
imgsz 1280: 736 x 1280. multi_player_injury.py uses it automatically when it is there and the video
has that shape; otherwise it keeps the normal model. Needs: pip install tensorrt-cu12 onnx onnxslim
Takes a few minutes.
"""

import os
import sys

from ultralytics import YOLO

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.join(HERE, "yolo11m-pose-736x1280-fp16.engine")
SHAPE = (736, 1280)


def main():
    os.chdir(HERE)  # the detector keeps its model files here
    built = YOLO("yolo11m-pose.pt").export(format="engine", imgsz=SHAPE, quantize=16, device=0, simplify=True)
    os.replace(built, ENGINE)
    onnx = os.path.splitext(built)[0] + ".onnx"
    if os.path.isfile(onnx):
        os.remove(onnx)  # only a step on the way to the engine
    print("TensorRT engine ready:", ENGINE)


if __name__ == "__main__":
    sys.exit(main())
