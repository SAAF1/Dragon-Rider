export const PASS_SCORE = 8.5;

export const DIMENSIONS = {
  photorealism: 'Photorealism & material fidelity',
  anatomy: 'Dragon anatomy & expressive personality',
  motion: 'Flight motion believability',
  world: 'World scale & volumetrics',
  combat: 'Aerial combat readability & VFX',
  hygiene: 'Technical hygiene: artifacts, clipping, aliasing, stray or placeholder text',
};

export const ASSET_DIMENSIONS = {
  form: 'Shape, proportions and anatomy or construction, matched to the plate',
  silhouette: 'Outline read against a plain background, including whether curves look smooth and not polygonal',
  materials: 'Surface colour, roughness variation and believability of each material',
  detail: 'Fine detail: scales, veins, wood grain, rock strata, stitching, wear',
  technical: 'Technical hygiene: clipping, stretched textures, seams, shading errors, holes',
};

export const schemaFor = (dimensions) => ({
  type: 'object',
  additionalProperties: false,
  required: ['scores', 'fatal_flaws', 'actionable_fixes'],
  properties: {
    scores: {
      type: 'object',
      additionalProperties: false,
      required: Object.keys(dimensions),
      properties: Object.fromEntries(Object.keys(dimensions).map((d) => [d, { type: ['number', 'null'] }])),
    },
    fatal_flaws: { type: 'array', items: { type: 'string' } },
    actionable_fixes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['target_file', 'issue', 'fix'],
        properties: { target_file: { type: 'string' }, issue: { type: 'string' }, fix: { type: 'string' } },
      },
    },
  },
});

export const PROMPT = `You are an adversarial VFX supervisor reviewing one frame for a feature film.
Read capture.png (the frame under review), then plate.jpg (the approved look target).
Judge only what you can see. Do not guess at intent and do not give credit for effort.

Score 1 to 10 on each dimension, where 10 is indistinguishable from a finished live-action VFX shot, 8.5 is the
minimum for release, 5 is a competent game prototype and 2 is untextured blockout geometry:
${Object.entries(DIMENSIONS).map(([k, v]) => `- ${k}: ${v}`).join('\n')}
Use null only when the plate itself contains nothing that dimension could apply to. If the plate shows a subject that
the frame lacks, score that dimension 1 and list the missing subject as a fatal flaw.

fatal_flaws: anything that would get the frame rejected outright. Empty if none.
actionable_fixes: the most valuable changes first, at most 6. For target_file name the likely area of src/ or
pipeline/blender/ (for example src/rendering, src/world).`;

export const assetPrompt = (views, notes) => `You are an adversarial VFX asset supervisor reviewing one 3D model for a feature film.
Read plate.jpg (the approved design), then these renders of the model: ${views.join(', ')}.
Judge only what you can see. Do not guess at intent and do not give credit for effort. The studio lighting and plain
background are not part of the asset, so do not score them.${notes ? `\nScope of this asset: ${notes}` : ''}

Score 1 to 10 on each dimension, where 10 would hold up in a film close-up, 8.5 is the minimum for release, 5 is a
competent game prototype and 2 is untextured blockout geometry:
${Object.entries(ASSET_DIMENSIONS).map(([k, v]) => `- ${k}: ${v}`).join('\n')}
Never use null.

fatal_flaws: anything that would get the asset rejected outright. Empty if none.
actionable_fixes: the most valuable changes first, at most 6. In target_file name the part of the model to change.`;

/** The verdict is worked out here from the scores. The critic is never asked whether the frame passes. */
export function judge(result, dimensions = DIMENSIONS) {
  const scores = result?.scores;
  const problems = [];
  if (!scores) return { pass: false, problems: ['no scores returned'] };
  let applied = 0;
  for (const d of Object.keys(dimensions)) {
    const s = scores[d];
    if (s === null) continue;
    if (typeof s !== 'number' || !(s >= 1 && s <= 10)) problems.push(`${d}: invalid score ${s}`);
    else {
      applied++;
      if (s < PASS_SCORE) problems.push(`${d}: ${s} is below ${PASS_SCORE}`);
    }
  }
  if (!applied) problems.push('no dimension was scored');
  if (!Array.isArray(result.fatal_flaws)) problems.push('fatal_flaws missing');
  else problems.push(...result.fatal_flaws.map((f) => `fatal: ${f}`));
  return { pass: problems.length === 0, problems };
}
