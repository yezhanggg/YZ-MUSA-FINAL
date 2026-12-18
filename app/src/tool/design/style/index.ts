// Design Studio style system (lane D4): how the 3D view looks.
//
// For the 3D scene (three/) and the catalog (catalog/):
//   const ctx = useMemo(() => makeBuildCtx(style, doc.finishes, 1), [style, doc.finishes]);
//   useEffect(() => () => ctx.dispose(), [ctx]);          // after the scene was rebuilt with the new ctx
//   catalogItem.build(item, ctx.forItem(item));            // item.accent -> solid ink in blueprint
//   wallMesh.material = ctx.tag({ kind: 'wall', id, exterior }, wall.finish?.left);
//   <Canvas ...> ... <DesignStyle mode={style} /> </Canvas>   // background, lights, effects, the final render
// Tag every mesh (userData.tag = MeshTag, or tag the item's root group only). Put gizmos that should stay clean of
// the blueprint lines on OVERLAY_LAYER. userData.inkGroup on an object merges its meshes into one outlined solid.
//
// Plan hatches are finishes/' (HatchDefs, hatchFill per finish); the 3D floor hatch reads the same finish sizes.
// For pictures: exportPNG(gl, scene, camera, { scale: 2 | 4, transparent }) and thumbnail(object).
export { makeBuildCtx, styleForTag, inkFillMaterial, hatchOfFinish, hatchSize, cacheStats, type StyleCtx, type Lod, type Hatch } from './materials';
export { DesignStyle, SKY_ENV_URL, sunDir, type DesignStyleProps } from './DesignStyle';
export { BlueprintPipeline, lineTaps, type BlueprintFrame } from './blueprint';
export { Callouts } from './Callouts';
export { layoutCallouts, calloutText, buildingTop, autoLiftPicks } from './calloutLayout';
export { exportPNG, exportCanvas, downloadBlob, thumbnail, axonCamera, contentBox, frameFor, type ExportOpts } from './export';
export { BLUEPRINT_LOOK, PART_PBR, SHELL_PBR, PHOTO_LIGHT, type BlueprintLook } from './palette';
export { OVERLAY_LAYER, FLAG, tagOf, ownTag } from './tags';
export { patternTexture, patternCanvas } from './patterns';
