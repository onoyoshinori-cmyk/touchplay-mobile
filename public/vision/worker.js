// Classic worker for the local MediaPipe loader. Resolve against the worker even on subpaths.
let model;
let face;
self.onmessage = async ({ data }) => {
  const { bitmap, at } = data;
  try {
    if (!bitmap) {
      face = data.face;
      importScripts('./vision_bundle.js');
      const files = await Vision.FilesetResolver.forVisionTasks(new URL('wasm', self.location.href).href);
      const file = face ? 'face_landmarker.task' : 'hand_landmarker.task';
      const options = {
        baseOptions: { modelAssetPath: new URL(file, self.location.href).href, delegate: 'CPU' },
        runningMode: 'VIDEO',
      };
      model = face
        ? await Vision.FaceLandmarker.createFromOptions(files, {
            ...options,
            numFaces: 1,
            outputFaceBlendshapes: true,
          })
        : await Vision.HandLandmarker.createFromOptions(files, { ...options, numHands: 2 });
      self.postMessage({ ready: true });
      return;
    }
    const start = performance.now();
    const result = model.detectForVideo(bitmap, at);
    const ms = performance.now() - start;
    if (face) {
      const jaw = result.faceBlendshapes?.[0]?.categories.find((c) => c.categoryName === 'jawOpen')?.score;
      self.postMessage({ at, ms, jaw });
    } else {
      self.postMessage({ at, ms, hands: result.landmarks });
    }
  } catch {
    self.postMessage({ error: true });
  } finally {
    bitmap?.close();
  }
};
