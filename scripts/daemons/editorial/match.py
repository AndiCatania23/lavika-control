"""Find the same photograph under crops, grading and editorial overlays."""
import json
import os
import sys
from collections import defaultdict

import cv2 as cv
import numpy as np

cv.setNumThreads(2)
cv.setRNGSeed(42)


def features(path, archived):
    cache = path + '.sift-v1.npz'
    if archived and os.path.exists(cache):
        with np.load(cache, allow_pickle=False) as data:
            return data['xy'], data['desc']
    image = cv.imread(path, cv.IMREAD_GRAYSCALE)
    if image is None:
        raise ValueError('Slide illeggibile')
    h, w = image.shape
    scale = min(1.0, 1300 / max(h, w))
    if scale < 1:
        image = cv.resize(image, None, fx=scale, fy=scale, interpolation=cv.INTER_AREA)
    # Ignore agency logos and vertical credits common to an entire gallery.
    rows, cols = image.shape
    mask = np.zeros_like(image)
    mask[int(rows*.04):int(rows*.94), int(cols*.125):int(cols*.93)] = 255
    if archived:
        # Keep the photographic area, excluding the masthead and fixed footer.
        mask.fill(0)
        mask[int(rows*.08):int(rows*.91)] = 255
    points, desc = cv.SIFT_create(nfeatures=750 if archived else 2200).detectAndCompute(image, mask)
    xy = np.float32([p.pt for p in points]).reshape(-1, 2)
    if desc is None:
        desc = np.zeros((0, 128), np.uint8)
    desc = desc.astype(np.uint8)
    if archived:
        temp = cache + '.' + str(os.getpid()) + '.npz'
        np.savez(temp, xy=xy, desc=desc)
        os.replace(temp, cache)
    return xy, desc


def same(a, b):
    if len(a) < 10:
        return False
    matrix, mask = cv.estimateAffinePartial2D(a, b, ransacReprojThreshold=4)
    if matrix is None or mask.sum() < 10:
        return False
    # A shared shirt badge, watermark or corner logo alone is insufficient.
    region = b[mask.ravel().astype(bool)]
    return (len(np.unique(region.round(), axis=0)) >= 9 and
            cv.contourArea(cv.convexHull(region)) > 4800 and
            np.ptp(region[:, 0]) > 75 and np.ptp(region[:, 1]) > 75)


def search(paths, candidates):
    refs = [features(path, True) for path in paths]
    matcher = cv.FlannBasedMatcher(dict(algorithm=1, trees=4), dict(checks=96))
    refs = [(xy, d) for xy, d in refs if len(d) >= 10]
    if refs:
        matcher.add([np.float32(d) for _, d in refs])
        matcher.train()
    accepted = []
    results = []
    for path in candidates:
        xy, desc = features(path, False)
        groups = defaultdict(list)
        if refs and len(desc):
            for matches in matcher.knnMatch(np.float32(desc), k=6):
                # Multiple existing cards may contain this identical photograph.
                for m in matches[:-1]:
                    if m.distance < .75 * matches[-1].distance and m.distance < 230:
                        groups[m.imgIdx].append((m.queryIdx, m.trainIdx))
        duplicate = False
        for idx, pairs in groups.items():
            if len(pairs) < 10:
                continue
            left, right = np.array(pairs).T
            if same(xy[left], refs[idx][0][right]):
                duplicate = True
                break
        if not duplicate and len(desc) >= 10:
            for other, d in accepted:
                pairs = [(m.queryIdx, m.trainIdx) for m, n in
                         cv.BFMatcher().knnMatch(desc, d, k=2) if m.distance < .72*n.distance]
                if len(pairs) >= 10:
                    left, right = np.array(pairs).T
                    if same(xy[left], other[right]):
                        duplicate = True
                        break
            if not duplicate:
                accepted.append((xy, desc))
        results.append(bool(duplicate))
    return results


if __name__ == '__main__':
    with open(sys.argv[1]) as f:
        print(json.dumps(search(**json.load(f))))
