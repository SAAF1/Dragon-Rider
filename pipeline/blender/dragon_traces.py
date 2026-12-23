"""Measurements read off the shared-scale single views in art_bible/turnarounds/ (1280 x 1280 pixels each).

Side view: x runs nose to tail, y runs down. Top view: x is left to right, y runs nose to tail.
Every length is in plate pixels. dragon_shape.py converts them to metres.
"""

VAEL = {
    "name": "vael",
    "length_m": 7.0,
    "side_nose": 362, "side_tail": 918, "side_ground": 757, "side_feet_centre": 547,
    "top_nose": 365, "top_centre": 652,
    # Side-view centre of the body tube, with half height (across the tube) and half width: x, y, half height, half width
    "spine": [
        (404, 570, 17, 15), (418, 573, 19, 17), (434, 580, 21, 18), (448, 591, 23, 20), (463, 612, 29, 23), (480, 634, 40, 29),
        (500, 645, 45, 34), (530, 650, 39, 34), (565, 649, 32, 29), (602, 650, 34, 27), (640, 660, 27, 23), (680, 672, 23, 19),
        (720, 686, 17.5, 16), (760, 696, 13, 13), (800, 699, 10, 11), (840, 701, 7, 9), (880, 703, 4, 6), (912, 705, 1.5, 2.5),
    ],
    # Limb bones, then muscles and bony points with their blend widths in metres: side x, side y, sideways offset, radius
    "foreleg": [(484, 636, 27, 23), (507, 674, 41, 13), (500, 700, 44, 11.5), (484, 738, 46, 8)],
    "foreleg_muscle": [
        (0.060, [(477, 622, 27, 16), (488, 654, 40, 12)]),       # shoulder
        (0.050, [(501, 636, 30, 16), (509, 667, 41, 10)]),       # triceps
        (0.018, [(510, 673, 42, 6.5), (516, 677, 43, 3)]),       # point of the elbow
        (0.028, [(497, 680, 47, 9), (489, 722, 49, 5)]),         # front of the forearm
        (0.028, [(508, 684, 40, 8.5), (494, 726, 44, 5)]),       # back of the forearm
        (0.020, [(486, 735, 47, 8.8), (480, 742, 47, 8.4)]),     # wrist
    ],
    "forefoot": [(473, 748, 47, 8.4), (449, 753, 48.5, 4.5)],
    "hindleg": [(602, 640, 20, 29), (594, 690, 42, 16), (630, 711, 42, 8.5), (621, 742, 43, 7.5)],
    "hindleg_muscle": [
        (0.070, [(594, 640, 30, 21), (585, 688, 43, 13)]),       # front of the thigh
        (0.060, [(620, 646, 26, 20), (607, 700, 42, 10)]),       # back of the thigh
        (0.030, [(597, 698, 44, 12), (622, 709, 43, 6)]),        # calf
        (0.016, [(631, 710, 42, 7), (638, 705, 42, 3.5)]),       # point of the hock
        (0.020, [(626, 718, 44, 6.5), (615, 742, 44, 7)]),       # front of the ankle
        (0.020, [(590, 688, 47, 8), (584, 694, 46, 6)]),         # kneecap
    ],
    "hindfoot": [(610, 748, 43, 8.4), (588, 753, 45, 4.5)],
    # Wing joints in the top view (x, y), and how high each one sits (side-view y)
    "wing_shoulder": (678, 518, 606), "wing_elbow": (757, 536, 598), "wing_wrist": (822, 456, 578),
    "thumb": [(818, 446), (822, 434), (831, 421)],
    "fingers": [
        [(824, 453), (910, 412), (985, 403), (1001, 406)],
        [(826, 455), (935, 441), (1040, 446), (1115, 467), (1141, 477)],
        [(828, 460), (935, 483), (1020, 513), (1095, 553), (1112, 575)],
        [(828, 463), (900, 522), (950, 576), (975, 613), (980, 640)],
        [(826, 467), (845, 530), (852, 590), (850, 625), (846, 648)],
    ],
    "membrane_attach": (500, 606),   # top-view y range where the membrane meets the body
    "tail_fin": (800, 906),          # top-view y range of the tail fin
    "tail_ribs": [[(652, 812), (679, 823)], [(652, 822), (692, 848)], [(652, 842), (690, 874)], [(652, 862), (675, 894)]],
    # Head, measured on the head close-up sheet and mapped to side-view pixels: blend width in metres, then x, y, offset, radius
    "head_width": 0.90,
    "skull": [
        (0.040, [(404, 561, 0, 17), (389, 566, 0, 12.5), (371, 575, 0, 8.6)]),                       # braincase and snout
        (0.014, [(411, 551, 15, 5), (399, 555, 14.5, 4.4), (389, 558, 12, 3.4), (381, 563, 7, 2)]),     # brow ridge
        (0.020, [(414, 568, 16, 6), (402, 569, 15, 4.4), (391, 571, 11.5, 3)]),                       # cheekbone
        (0.016, [(399, 567, 12.5, 3.4), (388, 574, 10, 3.4), (376, 578.5, 8, 3.2), (366, 580, 4.5, 3.4)]),  # upper lip
        (0.012, [(374, 568, 5.5, 2.6), (367, 571, 5.8, 3.8), (364.5, 575, 4, 3.4)]),                   # nostril bump
        (0.016, [(402, 547, 0, 3.5), (388, 556, 0, 2.4), (374, 565.5, 0, 1.8)]),                       # ridge along the snout
    ],
    "jaw": [
        (0.030, [(413, 575, 13.5, 8), (401, 578, 11.5, 7), (386, 584, 7.5, 5), (374, 587, 5, 4.2), (367, 587, 1.5, 4)]),
        (0.030, [(412, 577, 0, 8), (390, 582, 0, 6)]),                                              # throat
        (0.010, [(370, 589, 0, 3.2), (369.5, 594, 0, 0.8)]),                                         # chin spike
    ],
    "mouth": [(362, 583.6), (370, 582.8), (382, 579), (390, 573.5), (399, 571)],
    "eye": (389.5, 563.5, 3.3),
    "nostril": (366, 572.5, 7.4, 1.8),
    # Horns and frill spikes: root and tip as side x, side y, sideways offset, then root radius
    "horns": [
        ((409, 549, 13), (425, 539.5, 21), (445, 523.7, 25), 4.8), ((410, 562, 16), (424, 557, 24), (434, 548, 29), 3.0),
    ],
    "frill": [
        ((411, 565, 16), (429, 564.5, 26), 2.0), ((411, 570, 16), (424, 573, 24), 1.8), ((410, 575, 16), (418, 581, 22), 1.7),
        ((406, 579, 15), (413, 587, 19), 1.5), ((416, 556, 15), (428, 553, 21), 2.0), ((400, 582, 13), (405, 590, 16), 1.3),
        ((414, 572, 17), (424, 580, 22), 1.5), ((408, 584, 11), (413, 592, 13), 1.3), ((394, 584, 10), (398, 591, 12), 1.1),
        ((387, 587, 7), (390, 593, 8), 1.0), ((406, 555, 16), (414, 549, 19), 1.6), ((400, 553, 15), (407, 547, 17), 1.4),
        ((419, 549, 11), (431, 545, 13), 1.8), ((417, 545, 6), (430, 540, 7), 1.8),
    ],
    "webbed": ["horn1", 0, 1, 2],     # skin stretches between these: the second horn, then frill spikes by index
    # Back spines along the body tube: start x, end x, spacing, height at start, middle and end
    "spines": (424, 850, 12.5, (12, 13, 10, 2.5)),
    "webbed_spines": 9,                # the first few carry a sail along the neck
    "elbow_spurs": [((512, 678, 43), (520, 670, 45), 2.4), ((630, 710, 42), (636, 703, 43), 2.0)],
}
