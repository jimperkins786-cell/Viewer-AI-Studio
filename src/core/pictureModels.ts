/** "looks" turns a picture into numbers that are close for similar pictures, "tags" rates 5813 tags. */
export type ModelKind = 'looks' | 'tags';

export interface ModelSpec {
  id: string;
  /** The exact version, as the meaning of the numbers must not change. */
  revision: string;
  loader: 'CLIPVisionModelWithProjection' | 'AutoModel';
  dtype: 'fp16' | 'fp32';
  /** Where the file is, when not in the usual place. */
  place?: { subfolder: string; model_file_name: string; config: { model_type: string } };
  input: string;
  output?: string;
  size: number;
  /** The middle square, or the whole picture with white around it. */
  crop: boolean;
  mean: [number, number, number];
  spread: [number, number, number];
}

export const MODELS: Record<ModelKind, ModelSpec> = {
  looks: {
    id: 'Xenova/mobileclip_s2',
    revision: '0c311c620b36a2270b851db7bef9135f3eaae5d7',
    loader: 'CLIPVisionModelWithProjection',
    dtype: 'fp16',
    input: 'pixel_values',
    output: 'image_embeds',
    size: 256,
    crop: true,
    mean: [0, 0, 0],
    spread: [1, 1, 1],
  },
  tags: {
    id: 'fancyfeast/joytag',
    revision: '6b7f16331a6ccf0fdce37d5a9564715f6e772b22',
    loader: 'AutoModel',
    dtype: 'fp32',
    place: { subfolder: '', model_file_name: 'model', config: { model_type: 'custom' } },
    input: 'input',
    size: 448,
    crop: false,
    mean: [0.48145466, 0.4578275, 0.40821073],
    spread: [0.26862954, 0.26130258, 0.27577711],
  },
};
