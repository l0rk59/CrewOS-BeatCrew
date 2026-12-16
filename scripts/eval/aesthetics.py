# The external judge: scores audio files with Meta's Audiobox Aesthetics
# (https://huggingface.co/facebook/audiobox-aesthetics, CC BY 4.0), trained on
# human ratings: content enjoyment (CE), content usefulness (CU), production
# complexity (PC), production quality (PQ), each about 1..10. Not part of the
# app: an evaluation tool. Audio is decoded with ffmpeg.
#
# setup:  python3 -m venv venv && ./venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
#         ./venv/bin/pip install audiobox_aesthetics requests
# usage:  ./venv/bin/python scripts/eval/aesthetics.py files.jsonl > scores.jsonl
#         (one {"path": "..."} per line)
import json
import subprocess
import sys

import numpy as np
import torch
from audiobox_aesthetics.infer import initialize_predictor


def load(path, sr=48000):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '2', '-ar', str(sr), '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).T.copy()
    return torch.from_numpy(x), sr


predictor = initialize_predictor()
for line in open(sys.argv[1]):
    path = json.loads(line)['path']
    wav, sr = load(path)
    out = predictor.forward([{'path': wav, 'sample_rate': sr}])[0]
    print(json.dumps({'path': path, **{k: round(float(v), 3) for k, v in out.items()}}), flush=True)
