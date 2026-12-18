// What the 3D scene mounts inside its <Canvas>: the walk camera + controls when store.camera === 'walk', the tour
// camera while a tour plays, and the door leaves for both. Renders nothing otherwise.
import { useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { create } from 'zustand';
import { useDesign } from '../store';
import { stopTour, walkerMemo } from './actions';
import { DoorLeaves } from './Doors';
import { TourCamera } from './Tour';
import { WalkControls } from './WalkControls';
import { useWalk } from './walkStore';

/** Only one walk layer runs at a time (the 3D view mounts one, a page may mount another): the first one wins. */
const owners: symbol[] = [];
const useOwner = create<{ owner: symbol | null }>(() => ({ owner: null }));
function useIsOwner(): boolean {
  const [me] = useState(() => Symbol('walk-layer'));
  useEffect(() => {
    owners.push(me);
    useOwner.setState({ owner: owners[0] });
    return () => {
      owners.splice(owners.indexOf(me), 1);
      useOwner.setState({ owner: owners[0] ?? null });
    };
  }, [me]);
  return useOwner((s) => s.owner) === me;
}

export function WalkLayer() {
  const camera = useDesign((s) => s.camera);
  const view = useDesign((s) => s.view);
  const tourOn = useWalk((s) => s.tourOn);
  const owner = useIsOwner();

  // leaving walk mode some other way (toolbar, the shell's Esc) ends the tour and forgets where the walker was
  useEffect(() => {
    if (camera !== 'walk') {
      if (useWalk.getState().tourOn) stopTour({ keepCamera: true });
      walkerMemo.docId = null;
    }
  }, [camera]);

  if (view === 'plan' || !owner) return null;
  const walking = camera === 'walk';
  if (!walking && !tourOn) return null;
  return (
    <>
      <KeepRendering />
      <DoorLeaves />
      {tourOn ? <TourCamera /> : <WalkControls />}
    </>
  );
}

/** The 3D view may render on demand only; walking and touring need every frame. */
function KeepRendering() {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [invalidate]);
  useFrame(() => invalidate());
  return null;
}
