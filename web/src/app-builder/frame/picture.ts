/** A picture is kept inside the design itself, so it has to stay small. */
const MOST_BYTES = 300_000;
export const PICTURE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';

/** Why a file can't be used as a picture; null when it can. */
export function pictureProblem({ type, size }: Pick<File, 'type' | 'size'>): string | null {
  if (!PICTURE_TYPES.split(',').includes(type)) return 'Choose a PNG, JPEG, GIF or WebP picture.';
  return size > MOST_BYTES ? 'The picture can be at most 300 KB. Make it smaller first.' : null;
}

/** The picture as an address that holds the picture itself. */
export function readPicture(file: File): Promise<string> {
  const problem = pictureProblem(file);
  if (problem) return Promise.reject(new Error(problem));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The picture could not be read.'));
    reader.readAsDataURL(file);
  });
}
