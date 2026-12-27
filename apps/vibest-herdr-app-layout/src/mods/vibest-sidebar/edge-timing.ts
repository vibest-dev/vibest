const ZONE = 4
const OPEN_MS = 150
const CLOSE_MS = 300

export type PointerStep = "move" | "drag" | "release"

export interface EdgeLook {
  readonly end: number
  readonly held: boolean
}

const within = (x: number | null, end: number): boolean => x !== null && x >= 0 && x < end

export class EdgeTiming {
  open = false
  private x: number | null = null
  private wanted = false
  private turn = 0

  constructor(
    private readonly after: (ms: number, run: () => void) => void,
    private readonly moved: (open: boolean) => void,
  ) {}

  point(x: number, step: PointerStep): void {
    if (step === "move" || (step === "release" && this.open)) this.x = x
  }

  look({ end, held }: EdgeLook): void {
    const wanted = this.open ? held || within(this.x, end) : within(this.x, ZONE)

    if (wanted === this.wanted) return

    this.wanted = wanted
    const turn = ++this.turn

    if (wanted === this.open) return

    this.after(wanted ? OPEN_MS : CLOSE_MS, () => {
      if (turn === this.turn) this.move(wanted)
    })
  }

  shut(): void {
    this.x = null
    this.turn++
    this.wanted = false

    if (this.open) this.move(false)
  }

  private move(open: boolean): void {
    this.open = open
    this.moved(open)
  }
}
