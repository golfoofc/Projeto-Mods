import type { BedrockBone, BedrockCube, BedrockGeometryModel } from '../types/addon.ts';

export type GeometryArchetype =
  | 'dolphin'
  | 'dragon'
  | 'canine'
  | 'avian'
  | 'golem'
  | 'aquatic_fish'
  | 'insect'
  | 'humanoid';

export function detectGeometryArchetype(prompt: string): GeometryArchetype {
  const lower = prompt.toLowerCase();
  if (/golfinho|dolphin|bot[oa]|orca/.test(lower)) {
    return 'dolphin';
  }
  if (/drag[aã]o|dragon|wyvern|serpente alada|draco/.test(lower)) {
    return 'dragon';
  }
  if (
    /lobo|wolf|raposa|fox|cachorro|c[aã]o|gato|cat|tigre|tiger|le[aã]o|lion|pantera|urso|bear/.test(
      lower,
    )
  ) {
    return 'canine';
  }
  if (/p[aá]ssaro|ave|bird|[aá]guia|eagle|coruja|owl|f[eê]nix|phoenix|grifo|corvo|papagaio|falc[aã]o/.test(lower)) {
    return 'avian';
  }
  if (/tubar[aã]o|shark|baleia|whale|peixe|fish|polvo|octopus|lula|squid|axolotl|tartaruga/.test(lower)) {
    return 'aquatic_fish';
  }
  if (/aranha|spider|besouro|beetle|escorpi[aã]o|abelha|bee|inseto|insect|borboleta/.test(lower)) {
    return 'insect';
  }
  if (/golem|tit[aã]|cavaleiro|knight|rob[oô]|robot|mecha|armadura|colosso/.test(lower)) {
    return 'golem';
  }
  return 'humanoid';
}

export function createDefaultEntityGeometry(identifier = 'geometry.custom_entity'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 2,
          visible_bounds_height: 2.2,
          visible_bounds_offset: [0, 1.1, 0],
        },
        bones: [
          {
            name: 'root',
            pivot: [0, 0, 0],
          },
          {
            name: 'body',
            parent: 'root',
            pivot: [0, 12, 0],
            cubes: [
              {
                origin: [-4, 8, -2.5],
                size: [8, 10, 5],
                uv: [16, 16],
              },
            ],
          },
          {
            name: 'head',
            parent: 'body',
            pivot: [0, 18, 0],
            cubes: [
              {
                origin: [-4, 18, -4],
                size: [8, 8, 8],
                uv: [0, 0],
              },
            ],
          },
          {
            name: 'right_arm',
            parent: 'body',
            pivot: [-5, 17, 0],
            cubes: [
              {
                origin: [-7, 9, -2],
                size: [3, 9, 4],
                uv: [42, 16],
              },
            ],
          },
          {
            name: 'left_arm',
            parent: 'body',
            pivot: [5, 17, 0],
            cubes: [
              {
                origin: [4, 9, -2],
                size: [3, 9, 4],
                uv: [42, 30],
              },
            ],
          },
          {
            name: 'right_leg',
            parent: 'root',
            pivot: [-2, 8, 0],
            cubes: [
              {
                origin: [-4, 0, -2],
                size: [4, 8, 4],
                uv: [0, 16],
              },
            ],
          },
          {
            name: 'left_leg',
            parent: 'root',
            pivot: [2, 8, 0],
            cubes: [
              {
                origin: [0, 0, -2],
                size: [4, 8, 4],
                uv: [0, 30],
              },
            ],
          },
        ],
      },
    ],
  };
}

export function createDolphinGeometry(identifier = 'geometry.friendly_dolphin'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 3,
          visible_bounds_height: 1.5,
          visible_bounds_offset: [0, 0.5, 0],
        },
        bones: [
          {
            name: 'body',
            pivot: [0, 4, 0],
            cubes: [
              {
                origin: [-4, 1, -6],
                size: [8, 7, 12],
                uv: [0, 0],
              },
            ],
          },
          {
            name: 'dorsal_fin',
            parent: 'body',
            pivot: [0, 8, -1],
            rotation: [-22, 0, 0],
            cubes: [
              {
                origin: [-1, 8, -2],
                size: [2, 5, 5],
                uv: [42, 0],
              },
            ],
          },
          {
            name: 'head',
            parent: 'body',
            pivot: [0, 4.5, -6],
            cubes: [
              {
                origin: [-4, 1, -12],
                size: [8, 7, 6],
                uv: [0, 20],
              },
              {
                origin: [-1.5, 2, -17],
                size: [3, 2, 5],
                uv: [29, 20],
              },
              {
                origin: [-1, 1, -16],
                size: [2, 1, 4],
                uv: [46, 20],
              },
            ],
          },
          {
            name: 'left_fin',
            parent: 'body',
            pivot: [4, 2, -2],
            rotation: [0, -18, 28],
            cubes: [
              {
                origin: [4, 1.5, -3],
                size: [6, 1, 4],
                uv: [30, 29],
              },
            ],
          },
          {
            name: 'right_fin',
            parent: 'body',
            pivot: [-4, 2, -2],
            rotation: [0, 18, -28],
            cubes: [
              {
                origin: [-10, 1.5, -3],
                size: [6, 1, 4],
                uv: [30, 35],
              },
            ],
          },
          {
            name: 'tail',
            parent: 'body',
            pivot: [0, 4, 6],
            cubes: [
              {
                origin: [-2.5, 2, 6],
                size: [5, 4, 8],
                uv: [0, 35],
              },
            ],
          },
          {
            name: 'tail_fin',
            parent: 'tail',
            pivot: [0, 4, 14],
            cubes: [
              {
                origin: [-5, 3.5, 14],
                size: [10, 1, 5],
                uv: [0, 48],
              },
              {
                origin: [-7, 3.5, 16],
                size: [3, 1, 4],
                uv: [31, 48],
              },
              {
                origin: [4, 3.5, 16],
                size: [3, 1, 4],
                uv: [46, 48],
              },
            ],
          },
        ],
      },
    ],
  };
}

export function createDragonGeometry(identifier = 'geometry.custom_dragon'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 4,
          visible_bounds_height: 2.5,
          visible_bounds_offset: [0, 1, 0],
        },
        bones: [
          {
            name: 'body',
            pivot: [0, 10, 0],
            cubes: [
              { origin: [-4, 7, -6], size: [8, 7, 13], uv: [0, 0] },
              { origin: [-1, 14, -4], size: [2, 2, 9], uv: [42, 0] },
            ],
          },
          {
            name: 'neck',
            parent: 'body',
            pivot: [0, 12, -6],
            rotation: [-18, 0, 0],
            cubes: [
              { origin: [-2.5, 11, -11], size: [5, 5, 6], uv: [0, 20] },
            ],
          },
          {
            name: 'head',
            parent: 'neck',
            pivot: [0, 14, -11],
            cubes: [
              { origin: [-3.5, 12, -17], size: [7, 6, 6], uv: [22, 20] },
              { origin: [-2, 13, -22], size: [4, 3, 5], uv: [45, 11] },
              { origin: [-3, 18, -14], size: [1.5, 4, 2], uv: [48, 20], rotation: [-20, 0, -10], pivot: [-2.2, 18, -13] },
              { origin: [1.5, 18, -14], size: [1.5, 4, 2], uv: [56, 20], rotation: [-20, 0, 10], pivot: [2.2, 18, -13] },
            ],
          },
          {
            name: 'jaw',
            parent: 'head',
            pivot: [0, 12, -17],
            cubes: [{ origin: [-1.8, 11.5, -21.5], size: [3.6, 1.5, 4.5], uv: [30, 32] }],
          },
          {
            name: 'left_wing',
            parent: 'body',
            pivot: [4, 13, -3],
            rotation: [0, 0, -12],
            cubes: [
              { origin: [4, 12.5, -4], size: [12, 1.5, 3], uv: [0, 32] },
              { origin: [4, 12, -1], size: [13, 0.5, 9], uv: [0, 37] },
            ],
          },
          {
            name: 'right_wing',
            parent: 'body',
            pivot: [-4, 13, -3],
            rotation: [0, 0, 12],
            cubes: [
              { origin: [-16, 12.5, -4], size: [12, 1.5, 3], uv: [0, 48] },
              { origin: [-17, 12, -1], size: [13, 0.5, 9], uv: [0, 53] },
            ],
          },
          {
            name: 'front_left_leg',
            parent: 'body',
            pivot: [3, 7, -4],
            cubes: [{ origin: [1.5, 0, -5.5], size: [3, 6, 3], uv: [48, 27] }],
          },
          {
            name: 'front_right_leg',
            parent: 'body',
            pivot: [-3, 7, -4],
            cubes: [{ origin: [-4.5, 0, -5.5], size: [3, 6, 3], uv: [48, 36] }],
          },
          {
            name: 'back_left_leg',
            parent: 'body',
            pivot: [3, 7, 4],
            cubes: [{ origin: [1.5, 0, 2.5], size: [3, 6, 3], uv: [48, 45] }],
          },
          {
            name: 'back_right_leg',
            parent: 'body',
            pivot: [-3, 7, 4],
            cubes: [{ origin: [-4.5, 0, 2.5], size: [3, 6, 3], uv: [48, 45] }],
          },
          {
            name: 'tail',
            parent: 'body',
            pivot: [0, 10, 7],
            cubes: [
              { origin: [-2, 8.5, 7], size: [4, 3, 6], uv: [44, 54] },
              { origin: [-1, 9.5, 13], size: [2, 2, 5], uv: [30, 47] },
            ],
          },
        ],
      },
    ],
  };
}

export function createCanineGeometry(identifier = 'geometry.custom_canine'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 2.5,
          visible_bounds_height: 1.5,
          visible_bounds_offset: [0, 0.75, 0],
        },
        bones: [
          {
            name: 'body',
            pivot: [0, 9, 0],
            cubes: [
              { origin: [-3.5, 6, -5], size: [7, 6, 11], uv: [0, 0] },
              { origin: [-4, 6, -6], size: [8, 7, 4], uv: [36, 0] },
            ],
          },
          {
            name: 'head',
            parent: 'body',
            pivot: [0, 11, -6],
            cubes: [
              { origin: [-3.5, 8.5, -12], size: [7, 6, 6], uv: [0, 18] },
              { origin: [-2, 8.5, -15], size: [4, 3, 3], uv: [26, 18] },
              { origin: [-3.5, 14.5, -9], size: [2, 3, 1.5], uv: [40, 18] },
              { origin: [1.5, 14.5, -9], size: [2, 3, 1.5], uv: [48, 18] },
            ],
          },
          {
            name: 'front_left_leg',
            parent: 'body',
            pivot: [2, 6, -4],
            cubes: [{ origin: [1, 0, -5], size: [2.5, 6, 2.5], uv: [0, 32] }],
          },
          {
            name: 'front_right_leg',
            parent: 'body',
            pivot: [-2, 6, -4],
            cubes: [{ origin: [-3.5, 0, -5], size: [2.5, 6, 2.5], uv: [12, 32] }],
          },
          {
            name: 'back_left_leg',
            parent: 'body',
            pivot: [2, 6, 4],
            cubes: [{ origin: [1, 0, 3], size: [2.5, 6, 2.5], uv: [24, 32] }],
          },
          {
            name: 'back_right_leg',
            parent: 'body',
            pivot: [-2, 6, 4],
            cubes: [{ origin: [-3.5, 0, 3], size: [2.5, 6, 2.5], uv: [36, 32] }],
          },
          {
            name: 'tail',
            parent: 'body',
            pivot: [0, 10, 6],
            rotation: [35, 0, 0],
            cubes: [{ origin: [-1.5, 8.5, 6], size: [3, 3, 8], uv: [0, 42] }],
          },
        ],
      },
    ],
  };
}

export function createAvianGeometry(identifier = 'geometry.custom_avian'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 2.5,
          visible_bounds_height: 1.8,
          visible_bounds_offset: [0, 0.9, 0],
        },
        bones: [
          {
            name: 'body',
            pivot: [0, 8, 0],
            rotation: [15, 0, 0],
            cubes: [{ origin: [-3, 5, -4], size: [6, 7, 8], uv: [0, 0] }],
          },
          {
            name: 'head',
            parent: 'body',
            pivot: [0, 12, -3],
            cubes: [
              { origin: [-2.5, 12, -6], size: [5, 5, 5], uv: [0, 16] },
              { origin: [-1, 13, -9], size: [2, 2, 3], uv: [22, 16] },
              { origin: [-0.5, 17, -4.5], size: [1, 2.5, 3], uv: [34, 16] },
            ],
          },
          {
            name: 'left_wing',
            parent: 'body',
            pivot: [3, 11, -1],
            rotation: [0, 0, -25],
            cubes: [{ origin: [3, 9.5, -3], size: [9, 1.5, 6], uv: [28, 0] }],
          },
          {
            name: 'right_wing',
            parent: 'body',
            pivot: [-3, 11, -1],
            rotation: [0, 0, 25],
            cubes: [{ origin: [-12, 9.5, -3], size: [9, 1.5, 6], uv: [28, 8] }],
          },
          {
            name: 'left_leg',
            parent: 'body',
            pivot: [1.5, 5, 0],
            cubes: [{ origin: [1, 0, -1], size: [1.5, 5, 2], uv: [0, 28] }],
          },
          {
            name: 'right_leg',
            parent: 'body',
            pivot: [-1.5, 5, 0],
            cubes: [{ origin: [-2.5, 0, -1], size: [1.5, 5, 2], uv: [10, 28] }],
          },
          {
            name: 'tail_fin',
            parent: 'body',
            pivot: [0, 6, 4],
            rotation: [-15, 0, 0],
            cubes: [{ origin: [-3.5, 5.5, 4], size: [7, 1, 6], uv: [22, 28] }],
          },
        ],
      },
    ],
  };
}

export function createGolemGeometry(identifier = 'geometry.custom_golem'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 2.5,
          visible_bounds_height: 2.8,
          visible_bounds_offset: [0, 1.4, 0],
        },
        bones: [
          {
            name: 'body',
            pivot: [0, 16, 0],
            cubes: [
              { origin: [-7, 16, -4], size: [14, 10, 8], uv: [0, 0] },
              { origin: [-4.5, 11, -3], size: [9, 5, 6], uv: [0, 18] },
            ],
          },
          {
            name: 'head',
            parent: 'body',
            pivot: [0, 26, -1],
            cubes: [
              { origin: [-4, 26, -5], size: [8, 8, 8], uv: [32, 18] },
              { origin: [-1.5, 26, -6], size: [3, 3, 1.5], uv: [46, 0] },
            ],
          },
          {
            name: 'left_arm',
            parent: 'body',
            pivot: [8, 24, 0],
            cubes: [{ origin: [7, 8, -2.5], size: [4, 18, 5], uv: [0, 30] }],
          },
          {
            name: 'right_arm',
            parent: 'body',
            pivot: [-8, 24, 0],
            cubes: [{ origin: [-11, 8, -2.5], size: [4, 18, 5], uv: [19, 30] }],
          },
          {
            name: 'left_leg',
            parent: 'body',
            pivot: [3.5, 11, 0],
            cubes: [{ origin: [1.5, 0, -2.5], size: [4, 11, 5], uv: [38, 30] }],
          },
          {
            name: 'right_leg',
            parent: 'body',
            pivot: [-3.5, 11, 0],
            cubes: [{ origin: [-5.5, 0, -2.5], size: [4, 11, 5], uv: [38, 47] }],
          },
        ],
      },
    ],
  };
}

export function createAquaticFishGeometry(identifier = 'geometry.custom_aquatic'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 3,
          visible_bounds_height: 1.8,
          visible_bounds_offset: [0, 0.6, 0],
        },
        bones: [
          {
            name: 'body',
            pivot: [0, 5, 0],
            cubes: [{ origin: [-3.5, 2, -5], size: [7, 6, 11], uv: [0, 0] }],
          },
          {
            name: 'dorsal_fin',
            parent: 'body',
            pivot: [0, 8, 0],
            rotation: [-18, 0, 0],
            cubes: [{ origin: [-0.5, 8, -1], size: [1, 5, 5], uv: [40, 0] }],
          },
          {
            name: 'head',
            parent: 'body',
            pivot: [0, 5, -5],
            cubes: [
              { origin: [-3.5, 2, -10], size: [7, 6, 5], uv: [0, 18] },
              { origin: [-2.5, 3, -13], size: [5, 3, 3], uv: [26, 18] },
            ],
          },
          {
            name: 'left_fin',
            parent: 'body',
            pivot: [3.5, 3, -2],
            rotation: [0, -25, 22],
            cubes: [{ origin: [3.5, 2.5, -3], size: [5, 1, 4], uv: [36, 12] }],
          },
          {
            name: 'right_fin',
            parent: 'body',
            pivot: [-3.5, 3, -2],
            rotation: [0, 25, -22],
            cubes: [{ origin: [-8.5, 2.5, -3], size: [5, 1, 4], uv: [36, 18] }],
          },
          {
            name: 'tail',
            parent: 'body',
            pivot: [0, 5, 6],
            cubes: [{ origin: [-2, 3, 6], size: [4, 4, 6], uv: [0, 32] }],
          },
          {
            name: 'tail_fin',
            parent: 'tail',
            pivot: [0, 5, 12],
            cubes: [{ origin: [-0.5, 1, 12], size: [1, 8, 5], uv: [24, 32] }],
          },
        ],
      },
    ],
  };
}

export function createInsectGeometry(identifier = 'geometry.custom_insect'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 2,
          visible_bounds_height: 1.2,
          visible_bounds_offset: [0, 0.5, 0],
        },
        bones: [
          {
            name: 'body',
            pivot: [0, 5, 0],
            cubes: [
              { origin: [-3, 3, -3], size: [6, 5, 6], uv: [0, 0] },
              { origin: [-4, 2.5, 3], size: [8, 6, 8], uv: [0, 14] },
            ],
          },
          {
            name: 'head',
            parent: 'body',
            pivot: [0, 5, -3],
            cubes: [
              { origin: [-3, 3, -8], size: [6, 5, 5], uv: [26, 0] },
              { origin: [-2, 7, -11], size: [1, 3, 3], uv: [50, 0] },
              { origin: [1, 7, -11], size: [1, 3, 3], uv: [50, 7] },
            ],
          },
          {
            name: 'left_leg_1',
            parent: 'body',
            pivot: [3, 4, -2],
            rotation: [0, 20, 25],
            cubes: [{ origin: [3, 3, -3], size: [6, 1.5, 1.5], uv: [34, 14] }],
          },
          {
            name: 'right_leg_1',
            parent: 'body',
            pivot: [-3, 4, -2],
            rotation: [0, -20, -25],
            cubes: [{ origin: [-9, 3, -3], size: [6, 1.5, 1.5], uv: [34, 18] }],
          },
          {
            name: 'left_leg_2',
            parent: 'body',
            pivot: [3, 4, 2],
            rotation: [0, -15, 25],
            cubes: [{ origin: [3, 3, 1], size: [6, 1.5, 1.5], uv: [34, 22] }],
          },
          {
            name: 'right_leg_2',
            parent: 'body',
            pivot: [-3, 4, 2],
            rotation: [0, 15, -25],
            cubes: [{ origin: [-9, 3, 1], size: [6, 1.5, 1.5], uv: [34, 26] }],
          },
        ],
      },
    ],
  };
}

export function createSpawnEggGeometry(identifier = 'geometry.spawn_egg'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 16,
          texture_height: 16,
          visible_bounds_width: 1.5,
          visible_bounds_height: 1.6,
          visible_bounds_offset: [0, 0.6, 0],
        },
        bones: [
          {
            name: 'egg_body',
            pivot: [0, 6, 0],
            cubes: [
              { origin: [-2.5, 1, -2.5], size: [5, 2, 5], uv: [0, 0] },
              { origin: [-3.5, 3, -3.5], size: [7, 3, 7], uv: [0, 0] },
              { origin: [-4, 6, -4], size: [8, 4, 8], uv: [0, 0] },
              { origin: [-3.5, 10, -3.5], size: [7, 3, 7], uv: [0, 0] },
              { origin: [-2, 13, -2], size: [4, 2, 4], uv: [0, 0] },
            ],
          },
        ],
      },
    ],
  };
}

export function createBlockGeometry(identifier = 'geometry.full_block'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 16,
          texture_height: 16,
          visible_bounds_width: 2,
          visible_bounds_height: 2,
          visible_bounds_offset: [0, 0.5, 0],
        },
        bones: [
          {
            name: 'block',
            pivot: [0, 8, 0],
            cubes: [
              {
                origin: [-8, 0, -8],
                size: [16, 16, 16],
                uv: [0, 0],
              },
            ],
          },
        ],
      },
    ],
  };
}

export function createItemSpriteGeometry(identifier = 'geometry.item_sprite'): BedrockGeometryModel {
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: 16,
          texture_height: 16,
          visible_bounds_width: 1.5,
          visible_bounds_height: 1.5,
          visible_bounds_offset: [0, 0.5, 0],
        },
        bones: [
          {
            name: 'item',
            pivot: [0, 8, 0],
            cubes: [
              {
                origin: [-8, 0, -0.5],
                size: [16, 16, 1],
                uv: [0, 0],
              },
            ],
          },
        ],
      },
    ],
  };
}

export function createGeometryForPrompt(
  prompt: string,
  identifier = 'geometry.custom_entity',
): BedrockGeometryModel {
  const archetype = detectGeometryArchetype(prompt);
  switch (archetype) {
    case 'dolphin':
      return createDolphinGeometry(identifier);
    case 'dragon':
      return createDragonGeometry(identifier);
    case 'canine':
      return createCanineGeometry(identifier);
    case 'avian':
      return createAvianGeometry(identifier);
    case 'golem':
      return createGolemGeometry(identifier);
    case 'aquatic_fish':
      return createAquaticFishGeometry(identifier);
    case 'insect':
      return createInsectGeometry(identifier);
    default:
      return createDefaultEntityGeometry(identifier);
  }
}

export function parseBedrockGeometry(rawJson: string): { model: BedrockGeometryModel | null; error?: string } {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const geoArray = parsed['minecraft:geometry'];
    if (!Array.isArray(geoArray) || geoArray.length === 0) {
      return { model: null, error: 'O JSON não possui o array "minecraft:geometry".' };
    }
    const first = geoArray[0] as Record<string, unknown>;
    if (!first || typeof first !== 'object' || !Array.isArray(first.bones)) {
      return { model: null, error: 'A geometria precisa conter "description" e "bones".' };
    }
    return { model: parsed as unknown as BedrockGeometryModel };
  } catch (err) {
    return { model: null, error: err instanceof Error ? err.message : 'JSON inválido.' };
  }
}

export interface ComputedUvRect {
  boneName: string;
  cubeIndex: number;
  face: 'N' | 'S' | 'E' | 'W' | 'U' | 'D';
  x: number;
  y: number;
  w: number;
  h: number;
}

export function computeCubeBoxUvRects(
  boneName: string,
  cubeIndex: number,
  cube: BedrockCube,
): ComputedUvRect[] {
  const [w, h, d] = cube.size;
  if (Array.isArray(cube.uv)) {
    const [u, v] = cube.uv;
    return [
      { boneName, cubeIndex, face: 'U', x: u + d, y: v, w, h: d },
      { boneName, cubeIndex, face: 'D', x: u + d + w, y: v, w, h: d },
      { boneName, cubeIndex, face: 'W', x: u, y: v + d, w: d, h },
      { boneName, cubeIndex, face: 'N', x: u + d, y: v + d, w, h },
      { boneName, cubeIndex, face: 'E', x: u + d + w, y: v + d, w: d, h },
      { boneName, cubeIndex, face: 'S', x: u + d + w + d, y: v + d, w, h },
    ];
  }
  if (cube.uv && typeof cube.uv === 'object') {
    const uvObj = cube.uv as Record<string, { uv?: number[]; uv_size?: number[] }>;
    const faceMap: Array<[string, ComputedUvRect['face'], number, number]> = [
      ['up', 'U', w, d],
      ['down', 'D', w, d],
      ['west', 'W', d, h],
      ['north', 'N', w, h],
      ['east', 'E', d, h],
      ['south', 'S', w, h],
    ];
    const rects: ComputedUvRect[] = [];
    for (const [key, face, defW, defH] of faceMap) {
      const f = uvObj[key];
      if (!f || !Array.isArray(f.uv)) continue;
      const fx = Number(f.uv[0]) || 0;
      const fy = Number(f.uv[1]) || 0;
      const fw = Math.abs(Number(f.uv_size?.[0]) || defW);
      const fh = Math.abs(Number(f.uv_size?.[1]) || defH);
      rects.push({ boneName, cubeIndex, face, x: fx, y: fy, w: fw, h: fh });
    }
    return rects;
  }
  return [];
}

export function collectAllUvRects(bones: BedrockBone[]): ComputedUvRect[] {
  const rects: ComputedUvRect[] = [];
  for (const bone of bones) {
    (bone.cubes ?? []).forEach((cube, idx) => {
      rects.push(...computeCubeBoxUvRects(bone.name, idx, cube));
    });
  }
  return rects;
}

export type TextureCategory = 'spawn_egg' | 'block' | 'item' | 'entity' | 'pack_icon' | 'unknown';

export function detectTextureCategory(path: string): TextureCategory {
  const lower = path.toLowerCase();
  if (/spawn_egg|spawn|ovo/.test(lower)) return 'spawn_egg';
  if (/textures\/blocks\/|block|bloco|terreno|tijolo|brick/.test(lower)) return 'block';
  if (/textures\/items\/|item|sword|espada|pickaxe|axe|machado|ferramenta|tool/.test(lower)) return 'item';
  if (/textures\/entity\/|entity|entidade|golfinho|dolphin|mob|skin/.test(lower)) return 'entity';
  if (/pack_icon/.test(lower)) return 'pack_icon';
  return 'unknown';
}

