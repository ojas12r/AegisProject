/** Lowers the drawing quality when frames are slow, one level at a time. */
const SLOW = 1 / 48;
const SAMPLE = 45;

export class Pace {
  level: number;
  private start: number;
  private last: number;
  private sum = 0;
  private frames = 0;
  private first = 0;
  private settled = false;

  constructor(start: number, last: number) {
    this.level = this.start = start;
    this.last = last;
  }

  /**
   * Takes the seconds since the last frame, and says if the level changed. A screen rounds every frame up to its next
   * refresh, so one level can look like no help at all. Only the lowest level shows whether drawing is what is slow.
   */
  frame(dt: number): boolean {
    if (this.settled || dt >= 0.1) return false;
    this.sum += dt;
    if (++this.frames < SAMPLE) return false;
    const mean = this.sum / this.frames;
    this.sum = this.frames = 0;
    if (mean <= SLOW) return false;
    this.first ||= mean;
    if (this.level < this.last) {
      this.level++;
      return true;
    }
    this.settled = true;
    if (mean < this.first * 0.92 || this.level === this.start) return false;
    this.level = this.start;
    return true;
  }
}
