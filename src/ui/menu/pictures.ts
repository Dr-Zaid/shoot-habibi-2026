/**
 * Pictures that arrive late: the painted posters and the crests. The menus never wait for one: `get` starts the download the first time it
 * is asked and answers null until the picture is ready, so the drawn version shows meanwhile. One that is missing stays drawn for good.
 */
export class Pictures {
  private readonly state = new Map<string, 'loading' | 'missing' | string>();

  constructor(
    private readonly base: string,
    private readonly changed: () => void,
  ) {}

  /** `path` is below public/assets/, e.g. "menu/cup.webp". */
  get(path: string): string | null {
    const have = this.state.get(path);
    if (have === undefined) {
      this.load(path);
      return null;
    }
    return have === 'loading' || have === 'missing' ? null : have;
  }

  private load(path: string): void {
    this.state.set(path, 'loading');
    const url = `${this.base}assets/${path}`;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      this.state.set(path, url);
      this.changed();
    };
    img.onerror = () => this.state.set(path, 'missing');
    img.src = url;
  }
}
