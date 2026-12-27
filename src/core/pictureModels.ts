/**
 * Pinned on-device vision model specifications.
 *
 * - "looks": MobileCLIP S2 (~72 MB, 512-dim embeddings) — kept for Match by looks
 *   because it matched WD ViT v3 on combined content+style, beat it on style (5.8 vs 4.15),
 *   and runs 7.5x faster (61 ms vs 460 ms WebGPU).
 * - "tags": WD ViT Tagger v3 with embeddings (~378.5 MB, Apache-2.0, 10,861 tags + 768-dim
 *   embeddings, NHWC BGR 0..255) — used for drawn/animated/3D tagging, character/theme tags,
 *   text/comic tags, and raw-score underage safety checks.
 * - "gore": OwenElliott/image-safety-classifier-s (~23.7 MB, MIT, NCHW RGB 0..255) —
 *   outputs [NSFL, NSFW, SFW]; used only for NSFL (blocks real content, helps gore tag on
 *   confirmed drawn/3D content).
 *
 * Every model is pinned to an exact Hugging Face revision so saved embeddings never mix
 * across model versions.
 */
export type ModelKind = 'looks' | 'tags' | 'gore';

export interface ModelSpec {
  id: string;
  /** The exact commit SHA, as the meaning of the numbers must not change. */
  revision: string;
  loader: 'CLIPVisionModelWithProjection' | 'AutoModel';
  dtype: 'fp16' | 'fp32';
  /** Approximate download size in MB shown to the user before downloading. */
  downloadMb: number;
  /** Where the file is, when not in the usual place. */
  place?: { subfolder: string; model_file_name: string; config: { model_type: string } };
  input: string;
  output?: string;
  /** Optional second output tensor (e.g. WD ViT v3 768-dim embedding). */
  embeddingOutput?: string;
  size: number;
  /** The middle square, or the whole picture with white around it. */
  crop: boolean;
  /** Tensor layout: NCHW [1, 3, H, W] or NHWC [1, H, W, 3]. */
  layout: 'nchw' | 'nhwc';
  /** Channel order: true for BGR (WD14 taggers), false for RGB. */
  bgr: boolean;
  /** If true, feed raw 0..255 float32 pixel values (no /255 or mean/spread normalization). */
  scale255: boolean;
  /** True if output is already probabilities (0..1); false if raw logits needing sigmoid. */
  outputsAreProbabilities: boolean;
  mean: [number, number, number];
  spread: [number, number, number];
}

export const MODELS: Record<ModelKind, ModelSpec> = {
  looks: {
    id: 'Xenova/mobileclip_s2',
    revision: '0c311c620b36a2270b851db7bef9135f3eaae5d7',
    loader: 'CLIPVisionModelWithProjection',
    dtype: 'fp16',
    downloadMb: 76,
    input: 'pixel_values',
    output: 'image_embeds',
    size: 256,
    crop: true,
    layout: 'nchw',
    bgr: false,
    scale255: false,
    outputsAreProbabilities: false,
    mean: [0, 0, 0],
    spread: [1, 1, 1],
  },
  tags: {
    id: 'deepghs/wd14_tagger_with_embeddings',
    revision: '4ec31f2aeabf66353f3ee3ccd20d2f07e716851b',
    loader: 'AutoModel',
    dtype: 'fp32',
    downloadMb: 379,
    place: {
      subfolder: 'SmilingWolf/wd-vit-tagger-v3',
      model_file_name: 'model',
      config: { model_type: 'custom' },
    },
    input: 'input',
    output: 'output',
    embeddingOutput: '/core_model/ReduceMean_output_0',
    size: 448,
    crop: false,
    layout: 'nhwc',
    bgr: true,
    scale255: true,
    outputsAreProbabilities: true,
    mean: [0, 0, 0],
    spread: [1, 1, 1],
  },
  gore: {
    id: 'OwenElliott/image-safety-classifier-s',
    revision: '68667681a0a99593d9d1abcc70d83b6a400e6406',
    loader: 'AutoModel',
    dtype: 'fp32',
    downloadMb: 24,
    place: {
      subfolder: 'onnx',
      model_file_name: 'image-safety-classifier-s',
      config: { model_type: 'custom' },
    },
    input: 'image',
    output: 'probabilities',
    size: 224,
    crop: false,
    layout: 'nchw',
    bgr: false,
    scale255: true,
    outputsAreProbabilities: true,
    mean: [0, 0, 0],
    spread: [1, 1, 1],
  },
};
