import os
import tempfile
import unittest

import cv2 as cv
import numpy as np
from match import search


class HistoryTests(unittest.TestCase):
    def test_crop_and_overlay(self):
        with tempfile.TemporaryDirectory() as folder:
            def save(name, data):
                path = os.path.join(folder, name + '.jpg')
                self.assertTrue(cv.imwrite(path, data))
                return path

            rng = np.random.default_rng(42)
            def scene():
                im = np.zeros((760, 1024), np.uint8)
                for x, y, size, gray in rng.integers([0, 0, 4, 25], [1024, 760, 42, 255], (400, 4)).tolist():
                    cv.circle(im, (x, y), size, gray, -1)
                return im

            original = scene()
            card = cv.resize(original[:, 200:810], (720, 900))
            card[590:] = 20
            cv.putText(card, 'LAVIKA', (25, 705), cv.FONT_HERSHEY_SIMPLEX, 3, 255, 7)
            archive = [save('card', card)]
            candidates = [save('original', original), save('another', scene())]
            self.assertEqual(search(archive, candidates), [True, False])
            self.assertEqual(search([], candidates + [archive[0]]), [False, False, True])


if __name__ == '__main__':
    unittest.main()
