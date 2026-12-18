// D9 walkthrough + tour. How to mount it:
//
//   <div className="relative h-full w-full">            // the 3D view's container
//     <Canvas …>
//       …scene…
//       <WalkLayer />                                  // walk camera/controls, tour camera, door leaves
//     </Canvas>
//     <WalkOverlay />                                  // crosshair, hint, joystick, tour bar (DOM; portals
//                                                      //   itself over the nearest [data-design-pane])
//   </div>
//
// Walk mode is store.camera === 'walk' (the toolbar's Walk button). While walking, the 3D scene should not run its
// own camera controls or item dragging. A tour can be started from anywhere with startTour() (the walk overlay has a
// Tour button); it switches the camera to 'walk' while it plays and puts the previous mode back when closed.
// The studio shell mounts the first of WalkControls / WalkOverlay / WalkPanel it finds as the DOM part, so the
// in-Canvas pieces are deliberately not exported under those names.
export { WalkLayer } from './WalkLayer';
export { WalkOverlay } from './WalkOverlay';
export { WalkControls as WalkCamera } from './WalkControls';
export { TourCamera, TourBar } from './Tour';
export { DoorLeaves } from './Doors';
export { startTour, stopTour, exitWalk } from './actions';
export { useWalk, doorAmount, openOf } from './walkStore';
export { buildTour, planRoute } from './tourPath';
export { spawnPose, doorsOf } from './space';
export { canRecord, pickMime } from './recorder';
