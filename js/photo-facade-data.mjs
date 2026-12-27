// Proporcións estimadas a partir de fotografías; orientación aproximada, non calibrada.
export const PHOTO_FACADES = {
  '8611705NH2581S': {
    source: { src: 'fotos_catastro/8611705NH2581S.jpg', sha256: '9f926847fb50e0fc3dc9d6a999603e56863e08dd86e25427d6c7d2fc3a049252', confidence: 'medium', placement: 'approximate' },
    footprint: [[-152.8,-1031.65],[-156.31,-1023.58],[-158.84,-1019.38],[-159,-1019.05],[-160.87,-1020.37],[-164.05,-1022.47],[-161.53,-1026.67],[-161.12,-1028],[-158.75,-1034.41]],
    facades: [{ edgeIndex: 0, band: [0, 1], openings: [
      { u: .20, bottom: .09, width: .9, height: 1.4, kind: 'window' },
      { u: .64, bottom: 0, width: .95, height: 2.15, kind: 'door' },
      { u: .87, bottom: .10, width: .65, height: 1.1, kind: 'window' },
      { u: .20, bottom: .55, width: .9, height: 1.45, kind: 'window' },
      { u: .58, bottom: .58, width: .8, height: 1.3, kind: 'window' },
      { u: .87, bottom: .60, width: .65, height: 1.2, kind: 'window' },
    ] }],
  },
  '8611702NH2581S': {
    source: { src: 'fotos_catastro/8611702NH2581S.jpg', sha256: '7ae987bf065784504b1bf7a88375035fa5e6fe29bbe55673f9bef43dd364c1fc', confidence: 'medium', placement: 'approximate' },
    footprint: [[-130.21,-1068.68],[-136.82,-1070.89],[-141.22,-1072.44],[-137.71,-1082.72],[-133.15,-1081.17],[-131.44,-1085.92],[-124.99,-1083.71],[-126.3,-1079.73]],
    facades: [{ edgeIndex: 2, band: [.5, 1], openings: [
      { u: .20, bottom: .56, width: .75, height: 1.3, kind: 'window' },
      { u: .50, bottom: .56, width: .75, height: 1.3, kind: 'window' },
      { u: .80, bottom: .56, width: .75, height: 1.3, kind: 'window' },
    ] }],
  },
};
