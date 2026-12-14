// The image shapes offered, and the one a prompt asks for when it names a size such as 1920x1080.
// Models draw at about one megapixel in that shape: the exact pixels may differ.

/** The ratios every image model offered here accepts (Recraft's five being the fewest). */
export const IMAGE_ASPECT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;
export type ImageAspectRatio = (typeof IMAGE_ASPECT_RATIOS)[number];

const valueOf = (ratio: ImageAspectRatio): number => {
  const [width = 1, height = 1] = ratio.split(":").map(Number);
  return width / height;
};

const closest = (value: number): ImageAspectRatio =>
  IMAGE_ASPECT_RATIOS.reduce((best, ratio) =>
    Math.abs(Math.log(valueOf(ratio) / value)) < Math.abs(Math.log(valueOf(best) / value))
      ? ratio
      : best,
  );

const SIZE = /(\d{2,5})\s*[x×*]\s*(\d{2,5})/i;
const RATIO = /\b(\d{1,2})\s*:\s*(\d{1,2})\b/;

/** The closest offered shape to a size or ratio the prompt names; undefined when it names none. */
export function ratioFromPrompt(prompt: string): ImageAspectRatio | undefined {
  const match = SIZE.exec(prompt) ?? RATIO.exec(prompt);
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!(width > 0 && height > 0)) return undefined;
  return closest(width / height);
}
