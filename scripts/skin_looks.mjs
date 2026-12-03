export const SKIN_IDS = ['classic', 'qingci', 'jinli', 'shanhai'];

export const SKIN_META = {
  classic: {
    zh: '星月学院',
    en: 'Moonlit Academy',
    accent: '#7DD3FC',
    swatches: ['#2A324E', '#F8F3E8', '#F6C658'],
  },
  qingci: {
    zh: '青瓷雲鶴',
    en: 'Celadon Cranes',
    accent: '#7FA99B',
    swatches: ['#516F66', '#EEF4E8', '#A7C7B7'],
  },
  jinli: {
    zh: '錦鯉燈會',
    en: 'Koi Lantern',
    accent: '#E2A346',
    swatches: ['#9A312D', '#FFF3DF', '#E1A64A'],
  },
  shanhai: {
    zh: '山海星圖',
    en: 'Shanhai Star Atlas',
    accent: '#7FB8C7',
    swatches: ['#274B55', '#D1AE72', '#4A7F8C'],
  },
};

const classic = {
  id: 'classic',
  palette: {
    capeTop: [255, 253, 249, 1],
    capeMid: [248, 243, 232, 1],
    capeShade: [238, 231, 215, 1],
    collarTop: [42, 50, 78, 1],
    collarBot: [26, 32, 52, 1],
    collarTrim: [246, 242, 234, 1],
    bowLight: [255, 240, 164, 1],
    bow: [246, 198, 88, 1],
    bowDark: [208, 118, 18, 1],
    skirtTop: [244, 236, 218, 1],
    skirtMid: [234, 224, 204, 1],
    skirtBot: [214, 202, 176, 1],
    skirtHem: [248, 244, 234, 1],
    skirtDetail: [232, 190, 102, 1],
    sockTop: [255, 255, 255, 1],
    sockBot: [232, 236, 248, 1],
    shoeTop: [58, 68, 98, 1],
    shoeMid: [32, 38, 60, 1],
    shoeBot: [58, 38, 44, 1],
    shoeStrap: [42, 50, 78, 1],
    accent: [125, 211, 252, 1],
    accentSoft: [186, 238, 253, 1],
  },
  pattern: 'none',
  collar: 'sailor',
  sleeves: 'sailor',
  waist: 'none',
  hairAccessory: 'none',
};

const qingci = {
  id: 'qingci',
  palette: {
    capeTop: [253, 252, 247, 1],
    capeMid: [238, 245, 233, 1],
    capeShade: [207, 226, 214, 1],
    collarTop: [81, 111, 102, 1],
    collarBot: [46, 77, 72, 1],
    collarTrim: [226, 242, 229, 1],
    bowLight: [235, 247, 227, 1],
    bow: [167, 199, 177, 1],
    bowDark: [91, 133, 118, 1],
    skirtTop: [235, 246, 231, 1],
    skirtMid: [199, 226, 207, 1],
    skirtBot: [159, 194, 174, 1],
    skirtHem: [234, 198, 112, 1],
    skirtDetail: [127, 169, 155, 1],
    sockTop: [255, 255, 251, 1],
    sockBot: [231, 239, 232, 1],
    shoeTop: [48, 63, 78, 1],
    shoeMid: [24, 34, 50, 1],
    shoeBot: [19, 24, 36, 1],
    shoeStrap: [205, 168, 92, 1],
    accent: [127, 169, 155, 1],
    accentSoft: [215, 237, 229, 1],
  },
  pattern: 'crane_cloud',
  collar: 'cloud',
  sleeves: 'ribbon',
  waist: 'jade',
  hairAccessory: 'jade_flower',
};

const jinli = {
  id: 'jinli',
  palette: {
    capeTop: [198, 64, 58, 1],
    capeMid: [157, 43, 44, 1],
    capeShade: [112, 25, 32, 1],
    collarTop: [151, 51, 45, 1],
    collarBot: [105, 24, 31, 1],
    collarTrim: [255, 216, 137, 1],
    bowLight: [255, 231, 153, 1],
    bow: [224, 157, 55, 1],
    bowDark: [148, 68, 24, 1],
    skirtTop: [176, 55, 56, 1],
    skirtMid: [141, 37, 43, 1],
    skirtBot: [105, 23, 31, 1],
    skirtHem: [234, 185, 90, 1],
    skirtDetail: [244, 204, 112, 1],
    sockTop: [255, 250, 240, 1],
    sockBot: [246, 225, 208, 1],
    shoeTop: [60, 42, 48, 1],
    shoeMid: [30, 24, 30, 1],
    shoeBot: [18, 16, 22, 1],
    shoeStrap: [218, 160, 69, 1],
    accent: [226, 163, 70, 1],
    accentSoft: [255, 226, 154, 1],
  },
  pattern: 'koi_scale',
  collar: 'mandarin',
  sleeves: 'fur',
  waist: 'bell_tassel',
  hairAccessory: 'none',
};

const shanhai = {
  id: 'shanhai',
  palette: {
    capeTop: [52, 70, 78, 1],
    capeMid: [35, 55, 64, 1],
    capeShade: [22, 38, 47, 1],
    collarTop: [39, 75, 85, 1],
    collarBot: [18, 40, 50, 1],
    collarTrim: [216, 177, 105, 1],
    bowLight: [244, 215, 145, 1],
    bow: [190, 148, 78, 1],
    bowDark: [101, 78, 47, 1],
    skirtTop: [242, 214, 148, 1],
    skirtMid: [226, 192, 116, 1],
    skirtBot: [202, 164, 84, 1],
    skirtHem: [224, 170, 80, 1],
    skirtDetail: [74, 127, 140, 1],
    sockTop: [242, 238, 222, 1],
    sockBot: [214, 219, 207, 1],
    shoeTop: [50, 78, 87, 1],
    shoeMid: [18, 36, 46, 1],
    shoeBot: [10, 20, 27, 1],
    shoeStrap: [196, 155, 83, 1],
    accent: [74, 127, 140, 1],
    accentSoft: [173, 222, 226, 1],
  },
  pattern: 'shanhai_wave',
  collar: 'crossed',
  sleeves: 'scholar',
  waist: 'star_vial',
  hairAccessory: 'star_pin',
};

export const SKIN_LOOKS = {
  classic,
  qingci,
  jinli,
  shanhai,
};

export function resolveSkinId(raw) {
  return SKIN_IDS.includes(raw) ? raw : 'classic';
}

export function resolveSkinLook(raw) {
  return SKIN_LOOKS[resolveSkinId(raw)];
}
