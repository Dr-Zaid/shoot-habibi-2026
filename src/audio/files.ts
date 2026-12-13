/** The recorded sounds (public/assets/sound/, where LICENCES.txt says what each is made of), in the order they are fetched. */
export interface SoundFile {
  name: string;
  /** A crowd loop: the signal repeats itself exactly every `loop` seconds (tools/sound-build.mjs). */
  loop?: number;
}
export const FILES: readonly SoundFile[] = [
  { name: 'bed-murmur', loop: 23 },
  { name: 'bed-stadium', loop: 17 },
  { name: 'whistle-mid' },
  { name: 'whistle-short' },
  { name: 'whistle-long' },
  { name: 'bed-lively', loop: 13 },
  { name: 'ooh-1' },
  { name: 'roar-1' },
  { name: 'groan-1' },
  { name: 'cheer-away' },
  { name: 'protest-1' },
  { name: 'ooh-2' },
  { name: 'roar-2' },
  { name: 'applause' },
  { name: 'ooh-3' },
  { name: 'roar-3' },
  { name: 'groan-2' },
  { name: 'protest-2' },
];
/** Where a loop starts inside its file (s): past whatever silence a decoder leaves at the start. */
export const LOOP_FROM = 0.2;

export const soundUrl = (name: string, base: string) => `${base}assets/sound/${name}.mp3`;
