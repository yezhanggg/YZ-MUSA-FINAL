// three/ (D3): the 3D view of the design. The shell mounts <Design3D />; the walkthrough (D9) mounts its controls as
// children and reaches the scene with useDesign3D().
export { Design3D, Design3DContext, useDesign3D, type Design3DApi, type Design3DProps } from './Design3D';
export { default } from './Design3D';
export { DEFAULT_CUTAWAY, viewSpec, wallTop, docLevels, calloutTop, drawnTopOf } from './sceneView';
export { wallFootprints, openingItem, endsOf } from './wallMesh';
export { AXON_DIR, TOP_DIR, ORBIT_DIR } from './cameraMath';
export { requestExplicitFrame } from './CameraRig';
